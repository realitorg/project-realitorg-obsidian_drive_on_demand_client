import type { MirrorIndex } from '../mirror/mirror-index';
import type { SelectiveSyncState } from './selective-sync-state';
import { reindexPaths, untrackPaths } from '../mirror/reindex';
import { MASS_DELETE_THRESHOLD, topLevel } from './delete-relay';
import { isIgnored } from '../mirror/tree-mirror';
import { toNfc } from '../util/nfc';
import { isNetworkError } from '../util/network-error';
import { localName } from '../drive/drive-client';
import type { PersistAdapter } from '../auth/token-store';

interface RemoteDrive {
  getStartPageToken(): Promise<string>;
  getRootFolderId(): Promise<string>;
  fileStatus(fileId: string): Promise<{ gone: true } | { gone: false; parents: string[]; name?: string }>;
  listChanges(pageToken: string): Promise<{
    changes: { fileId: string; removed: boolean; name?: string; parents?: string[]; mimeType?: string }[];
    newStartPageToken?: string;
    nextPageToken?: string;
  }>;
}
interface RemotePull {
  refreshFile(path: string): Promise<unknown>;
}
interface RemoteVault {
  rename(oldPath: string, newPath: string): Promise<void>;
  /** To the vault's `.trash`, never a permanent deletion. */
  trashToVault(path: string): Promise<void>;
}

export interface RepairResult {
  renamed: number;
  removed: number;
  untracked: number;
  failed: number;
}

export interface RemoteChangeSyncOptions {
  drive: RemoteDrive;
  index: MirrorIndex;
  state: SelectiveSyncState;
  vault: RemoteVault;
  pull: RemotePull;
  /** Drive id of the working root ("root" or the id of a working folder). */
  rootId: () => string;
  adapter: PersistAdapter; // persists the changes page token
  onRename?: (oldPath: string, newPath: string) => void;
  /** A NEW file appeared on Drive in a fully synced folder: re-syncs that folder
   *  (materializes the new items, idempotent). */
  resyncFullFolder?: (folderPath: string) => Promise<void>;
  /** Drive reported changes (tracked or not): the panel must re-read the tree,
   *  its persistent cache never expires on its own. */
  onRemoteChanges?: () => void;
  /** True if `path` (or its content) has local changes not yet pushed. */
  hasPendingPush?: (path: string) => boolean;
  /** More than MASS_DELETE_THRESHOLD items deleted on Drive: true if the user
   *  confirms. Absent: nothing is deleted locally. */
  confirmMassDelete?: (count: number) => Promise<boolean>;
}

/** Periodic full sweep: asks Drive "what changed?" (Changes API)
 *  and applies it LOCALLY, for files/folders already synced:
 *   - renamed / moved on Drive → renamed / moved locally (+ reindexing);
 *   - content modified → pulled;
 *   - deleted, trashed or no longer accessible → vault `.trash`, unless
 *     local changes were not pushed yet (the file is then only forgotten).
 *  Only downloads new Drive files under a fully synced folder.
 *  Complements the 5 s refresh of open notes. */
export class RemoteChangeSync {
  private token: string | null = null;
  private rootMappingId?: string;

  constructor(private opts: RemoteChangeSyncOptions) {}

  async load(): Promise<void> {
    const d = await this.opts.adapter.load();
    this.token = typeof d.changesToken === 'string' ? d.changesToken : null;
  }

  private async saveToken(tok: string): Promise<void> {
    this.token = tok;
    const d = await this.opts.adapter.load();
    d.changesToken = tok;
    await this.opts.adapter.save({ ...d });
  }

  /** The "root" alias does not match the API's `parents`: the real id is resolved once. */
  private async rootMapping(): Promise<string> {
    if (this.rootMappingId === undefined) {
      const rid = this.opts.rootId();
      this.rootMappingId = rid === 'root' ? await this.opts.drive.getRootFolderId() : rid;
    }
    return this.rootMappingId;
  }

  async scan(): Promise<void> {
    if (!this.token) {
      // first pass: reference point "now" (no history to replay)
      await this.saveToken(await this.opts.drive.getStartPageToken());
      return;
    }
    const rootMappingId = await this.rootMapping();

    // Page by page, token saved after each page: a change that fails is
    // logged and skipped, it no longer blocks all following sweeps.
    let pageToken: string | undefined = this.token;
    let any = false;
    while (pageToken) {
      const r = await this.opts.drive.listChanges(pageToken);
      if (r.changes.length > 0) any = true;
      await this.applyChanges(r.changes, rootMappingId);
      const next = r.nextPageToken ?? r.newStartPageToken;
      if (next && next !== this.token) await this.saveToken(next);
      pageToken = r.nextPageToken;
    }
    if (any) this.opts.onRemoteChanges?.();
  }

  private async applyChanges(
    changes: { fileId: string; removed: boolean; name?: string; parents?: string[] }[],
    rootMappingId: string,
  ): Promise<void> {
    const byId = new Map<string, string>(); // driveId → local path (files AND folders)
    for (const p of this.opts.index.paths()) {
      const e = this.opts.index.get(p);
      if (e) byId.set(e.driveId, p);
    }

    const resyncFolders = new Set<string>(); // full-sync folders that received a new file
    const removed: string[] = [];
    for (const c of changes) {
      try {
        await this.applyChange(c, rootMappingId, byId, resyncFolders, removed);
      } catch (e) {
        // connection lost: page redone on the next sweep (token not advanced)
        if (isNetworkError(e) && !String(e).includes('timed out')) throw e;
        console.error('[gdrive-fod] remote change ignored', c.fileId, e);
      }
    }

    try {
      await this.applyRemovals(topLevel(removed));
    } catch (e) {
      console.error('[gdrive-fod] remote deletions', e);
    }

    // Materializes the new files of the touched full-sync folders (idempotent).
    for (const folderPath of resyncFolders) await this.opts.resyncFullFolder?.(folderPath);
  }

  private async applyChange(
    c: { fileId: string; removed: boolean; name?: string; parents?: string[] },
    rootMappingId: string,
    byId: Map<string, string>,
    resyncFolders: Set<string>,
    removed: string[],
  ): Promise<void> {
    const curPath = byId.get(c.fileId);
    if (!curPath) {
      // New / untracked file. It is materialized ONLY if its parent folder is
      // fully synced (full) — otherwise sync stays selective (ignored, as before).
      if (!c.removed) {
        const parentPath = this.resolveParentPath(c, rootMappingId, byId);
        if (parentPath !== undefined && this.opts.state.isUnderFullFolder(parentPath)) {
          resyncFolders.add(parentPath);
        }
      }
      return;
    }
    if (c.removed) {
      removed.push(curPath);
      return;
    }
    const entry = this.opts.index.get(curPath);
    if (!entry) return;

    const newPath = this.computeNewPath(curPath, c, entry.mimeType, rootMappingId, byId);
    if (newPath !== curPath && !isIgnored(newPath)) {
      await this.opts.vault.rename(curPath, newPath); // renamed/moved on Drive → locally
      await reindexPaths(this.opts.index, this.opts.state, curPath, newPath);
      this.opts.onRename?.(curPath, newPath);
      if (!entry.isFolder) await this.opts.pull.refreshFile(newPath);
    } else if (!entry.isFolder) {
      await this.opts.pull.refreshFile(curPath); // content possibly modified
    }
  }

  /** Items still tracked but absent from their folder on the drive (deleted when the
   *  plugin did not yet propagate deletions, or while it was stopped:
   *  no change will report them anymore). Checked one by one: gone → same rules
   *  as a remote deletion; moved elsewhere → no longer tracked, local copy kept. */
  async reconcileOrphans(paths: string[]): Promise<void> {
    const rootMappingId = await this.rootMapping();
    const gone: string[] = [];
    let changed = false;
    for (const p of topLevel(paths)) {
      const entry = this.opts.index.get(p);
      if (!entry) continue;
      const st = await this.opts.drive.fileStatus(entry.driveId);
      if (st.gone) {
        gone.push(p);
        continue;
      }
      const parentPath = p.split('/').slice(0, -1).join('/');
      const expected = parentPath ? this.opts.index.get(parentPath)?.driveId : rootMappingId;
      if (expected && st.parents.includes(expected)) continue; // still there: list not up to date yet
      await untrackPaths(this.opts.index, this.opts.state, p);
      changed = true;
    }
    await this.applyRemovals(gone);
    if (changed || gone.length > 0) this.opts.onRemoteChanges?.();
  }

  /** Repair: checks EVERY tracked item against the drive, in one pass, without relying on the
   *  changes feed. Deleted on the drive → vault `.trash` (same rules as a remote
   *  deletion); renamed or moved → put back at the right path; moved out of the tracked
   *  zone → no longer tracked, local copy kept. A failing item is counted and skipped. */
  async repair(onProgress?: (done: number, total: number) => void): Promise<RepairResult> {
    const rootMappingId = await this.rootMapping();
    const result: RepairResult = { renamed: 0, removed: 0, untracked: 0, failed: 0 };
    const depth = (p: string) => p.split('/').length;
    // folders before their content: a folder put back in place takes its children along
    const ids = this.opts.index.paths().sort((a, b) => depth(a) - depth(b))
      .map((p) => this.opts.index.get(p)?.driveId)
      .filter((id): id is string => Boolean(id));
    const gone: string[] = [];
    let done = 0;
    for (const id of ids) {
      onProgress?.(done++, ids.length);
      const byId = new Map<string, string>();
      for (const p of this.opts.index.paths()) {
        const e = this.opts.index.get(p);
        if (e) byId.set(e.driveId, p);
      }
      const path = byId.get(id);
      if (!path || gone.some((g) => path === g || path.startsWith(`${g}/`))) continue;
      try {
        const st = await this.opts.drive.fileStatus(id);
        if (st.gone) { gone.push(path); continue; }
        const slash = path.lastIndexOf('/');
        const localParent = slash < 0 ? '' : path.slice(0, slash);
        const localParentId = localParent ? this.opts.index.get(localParent)?.driveId : rootMappingId;
        const parentId = st.parents.find((pid) => pid === rootMappingId || byId.has(pid));
        let newParent: string;
        if (parentId !== undefined) newParent = parentId === rootMappingId ? '' : (byId.get(parentId) as string);
        else if (localParentId && !st.parents.includes(localParentId)) {
          await untrackPaths(this.opts.index, this.opts.state, path); // moved out of the tracked zone
          result.untracked++;
          continue;
        } else newParent = localParent; // untracked local parent: only the name matters
        const mimeType = this.opts.index.get(path)?.mimeType ?? '';
        const name = st.name ? localName(toNfc(st.name), mimeType) : path.slice(slash + 1);
        const newPath = newParent ? `${newParent}/${name}` : name;
        if (newPath !== path && !isIgnored(newPath)) {
          await this.opts.vault.rename(path, newPath);
          await reindexPaths(this.opts.index, this.opts.state, path, newPath);
          this.opts.onRename?.(path, newPath);
          result.renamed++;
        }
      } catch (e) {
        if (isNetworkError(e) && !String(e).includes('timed out')) throw e;
        console.error('[gdrive-fod] repair: item skipped', path, e);
        result.failed++;
      }
    }
    onProgress?.(ids.length, ids.length);
    const top = topLevel(gone);
    await this.applyRemovals(top);
    result.removed = top.length;
    if (result.renamed + result.removed + result.untracked > 0) this.opts.onRemoteChanges?.();
    return result;
  }

  private async applyRemovals(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    const propagate =
      paths.length <= MASS_DELETE_THRESHOLD || ((await this.opts.confirmMassDelete?.(paths.length)) ?? false);
    for (const p of paths) {
      if (propagate && !this.opts.hasPendingPush?.(p)) await this.opts.vault.trashToVault(p);
      await untrackPaths(this.opts.index, this.opts.state, p);
    }
  }

  /** Local path of the parent folder of a changed file (root → '', tracked folder → its path). */
  private resolveParentPath(
    c: { parents?: string[] },
    rootMappingId: string,
    byId: Map<string, string>,
  ): string | undefined {
    const parentId = c.parents?.[0];
    if (!parentId) return undefined;
    if (parentId === rootMappingId) return '';
    return byId.get(parentId);
  }

  /** Expected local path based on the current Drive name + parent of the changed file. */
  private computeNewPath(
    curPath: string,
    c: { name?: string; parents?: string[] },
    mimeType: string,
    rootMappingId: string,
    byId: Map<string, string>,
  ): string {
    const newName = c.name ? localName(toNfc(c.name), mimeType) : undefined;
    if (!newName) return curPath;
    const parentId = c.parents?.[0];
    let parentPath: string | undefined;
    if (parentId === rootMappingId) parentPath = '';
    else if (parentId) parentPath = byId.get(parentId); // tracked folder
    if (parentPath === undefined) {
      // unknown Drive parent (moved out of the tracked zone): only apply the name, same folder
      const dir = curPath.split('/').slice(0, -1).join('/');
      return dir ? `${dir}/${newName}` : newName;
    }
    return parentPath ? `${parentPath}/${newName}` : newName;
  }
}
