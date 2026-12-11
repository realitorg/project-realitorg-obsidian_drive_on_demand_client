import { DriveClient, isFolder, type DriveMeta } from '../drive/drive-client';
import { isIgnored } from '../mirror/tree-mirror';
import { toNfc } from '../util/nfc';
import type { PersistAdapter } from '../auth/token-store';

export interface TreeNode {
  id: string;
  name: string;
  path: string;
  isFolder: boolean;
  /** Present only for nodes coming from Drive; absent for "local-only" nodes. */
  meta?: DriveMeta;
  /** True if the file/folder exists LOCALLY but not (yet) on Drive — displayed greyed out,
   *  checkbox = "upload". These nodes have a synthetic id `local:<path>` and no meta. */
  localOnly?: boolean;
}

const LOCAL_ID_PREFIX = 'local:';
export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL_ID_PREFIX);
}

/** Drive tree model with a PERSISTENT cache (survives restarts) and an offline
 *  fallback. The cache stores the raw metadata (DriveMeta) by folder
 *  id — independent of the path, hence valid whatever the working folder;
 *  paths are recomputed on every `loadChildren` from `parentPath`. */
export class DriveTreeModel {
  private cache = new Map<string, DriveMeta[]>();
  private stale = new Set<string>(); // folders to refetch (invalidated) without losing the offline cache
  private expanded = new Set<string>();
  private offline = false;

  constructor(
    private drive: DriveClient,
    private adapter?: PersistAdapter,
    private onStatus?: (offline: boolean) => void,
    /** Lists the LOCAL children of a vault folder — to show the files
     *  present locally but missing from Drive ("local-only", greyed out). */
    private listLocal?: (path: string) => { name: string; isFolder: boolean }[],
  ) {}

  /** Reloads the persisted cache (at startup). Without an adapter: no-op. */
  async load(): Promise<void> {
    if (!this.adapter) return;
    const d = await this.adapter.load();
    const folders = d.folders;
    if (folders && typeof folders === 'object' && !Array.isArray(folders)) {
      for (const [id, metas] of Object.entries(folders as Record<string, unknown>)) {
        if (Array.isArray(metas)) this.cache.set(id, metas as DriveMeta[]);
      }
    }
  }

  private async persist(): Promise<void> {
    if (!this.adapter) return;
    const folders: Record<string, DriveMeta[]> = {};
    for (const [id, metas] of this.cache) folders[id] = metas;
    const d = await this.adapter.load();
    d.folders = folders;
    await this.adapter.save({ ...d });
  }

  /** Forgets every listed folder (sign-out): nothing of the account stays on screen. */
  async clear(): Promise<void> {
    this.cache.clear();
    this.stale.clear();
    this.expanded.clear();
    await this.persist();
  }

  isOffline(): boolean {
    return this.offline;
  }

  private setOffline(v: boolean): void {
    if (this.offline !== v) {
      this.offline = v;
      this.onStatus?.(v);
    }
  }

  async loadChildren(folderId: string, parentPath: string): Promise<TreeNode[]> {
    // "Local-only" folder (not on Drive): no Drive call, only the local content.
    if (isLocalId(folderId)) {
      return this.sortNodes(this.localOnlyNodes(parentPath, new Set()));
    }
    let metas: DriveMeta[];
    const cached = this.cache.get(folderId);
    const needFetch = !cached || this.stale.has(folderId);
    if (needFetch) {
      try {
        metas = await this.drive.children(folderId);
        this.cache.set(folderId, metas);
        this.stale.delete(folderId);
        this.setOffline(false);
        await this.persist();
      } catch (e) {
        // An AUTH problem (not connected) is NOT offline: let it propagate.
        if (String(e).includes('NEED_INTERACTIVE_AUTH')) throw e;
        // Network/Drive unreachable: fall back to the cache if we have one, otherwise rethrow the error.
        this.setOffline(true);
        if (!cached) throw e;
        metas = cached;
      }
    } else {
      metas = cached;
    }
    return this.mergeWithLocal(metas, parentPath);
  }

  /** Merges the Drive nodes with the LOCAL files missing from Drive (greyed out). */
  private mergeWithLocal(metas: DriveMeta[], parentPath: string): TreeNode[] {
    const driveNodes: TreeNode[] = metas
      .map((m) => ({
        id: m.id,
        name: m.name,
        path: parentPath ? `${parentPath}/${m.name}` : m.name,
        isFolder: isFolder(m.mimeType),
        meta: m,
      }))
      .filter((n) => !isIgnored(n.path));
    // NFC comparison on both sides: Drive often returns NFD (macOS upload via Drive
    // Desktop), Obsidian NFC → without this, a file present on both sides would wrongly appear
    // as "local-only" and uploading it would create a DUPLICATE on Drive.
    const driveNames = new Set(driveNodes.map((n) => toNfc(n.name)));
    return this.sortNodes([...driveNodes, ...this.localOnlyNodes(parentPath, driveNames)]);
  }

  private localOnlyNodes(parentPath: string, exclude: Set<string>): TreeNode[] {
    if (!this.listLocal) return [];
    return this.listLocal(parentPath)
      .filter((c) => !exclude.has(toNfc(c.name)))
      .map((c) => {
        const path = parentPath ? `${parentPath}/${c.name}` : c.name;
        return { id: `${LOCAL_ID_PREFIX}${path}`, name: c.name, path, isFolder: c.isFolder, localOnly: true };
      })
      .filter((n) => !isIgnored(n.path));
  }

  private sortNodes(nodes: TreeNode[]): TreeNode[] {
    return nodes.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }

  /** Children from the cache alone, without a Drive call; undefined if the folder was
   *  never listed. */
  cachedChildren(folderId: string, parentPath: string): TreeNode[] | undefined {
    const cached = this.cache.get(folderId);
    return cached && this.mergeWithLocal(cached, parentPath);
  }

  /** True if the folder cache was just re-read from Drive (neither absent nor invalidated). */
  isFresh(folderId: string): boolean {
    return this.cache.has(folderId) && !this.stale.has(folderId);
  }

  isExpanded(path: string): boolean {
    return this.expanded.has(path);
  }
  toggle(path: string): void {
    if (this.expanded.has(path)) this.expanded.delete(path);
    else this.expanded.add(path);
  }

  /** Forces a refetch on the next loadChildren WITHOUT discarding the cache (kept for the
   *  offline fallback if the refetch fails). */
  invalidate(folderId: string): void {
    this.stale.add(folderId);
  }

  /** Like `invalidate`, but for ALL folders already in the cache: without it, a
   *  rename/move done on Drive in a SUBFOLDER never shows up
   *  in the panel (a subfolder's cache is persistent and never expires). */
  invalidateAll(): void {
    for (const id of this.cache.keys()) this.stale.add(id);
  }
}
