import { getConfigDir, isIgnored, setSyncVaultSettings } from './tree-mirror';
import { toNfc } from '../util/nfc';
import type { CancelToken } from '../util/cancel-token';


const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

/** List of ENABLED community plugins. Overwriting it as is disables any plugin
 *  missing from the remote version — including those the recovery depends on. */
const enabledPluginsFile = () => `${getConfigDir()}/community-plugins.json`;

/** Never disabled by a pull: without them, the user can neither pull again
 *  their settings (us) nor update the plugin (BRAT) — a dead end. */
const NEVER_DISABLE = ['drive-on-demand', 'google-drive-fod', 'obsidian42-brat'];

export interface VsVault {
  listDir(path: string): Promise<{ name: string; isFolder: boolean }[]>;
  exists(path: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  writeText(path: string, data: string): Promise<void>;
  createFolder(path: string): Promise<void>;
}

/** Progress of a transfer: `done` out of `total` files. */
export type VsProgress = (done: number, total: number) => void;

export interface VsDrive {
  children(folderId: string): Promise<{ id: string; name: string; mimeType: string }[]>;
  createDriveFolder(parentId: string, name: string): Promise<{ id: string }>;
  createFile(parentId: string, name: string, content: string): Promise<{ id: string }>;
  updateText(fileId: string, content: string): Promise<unknown>;
  readText(fileId: string): Promise<string>;
}

/** ONE-OFF transfer of the `.obsidian` folder (vault settings), in either direction.
 *
 *  Deliberately separate from continuous sync:
 *   - Obsidian only reads its configuration at STARTUP; a continuous sync would thus bring
 *     nothing more than an explicit transfer, while risking loops and a
 *     fight with Obsidian, which rewrites its config on quit.
 *   - unlike `createUnder` (which skips a file already on Drive) and `applyFolderSync`
 *     (which never touches an existing local file), here we OVERWRITE:
 *     that is the point of an explicit "upload" / "pull".
 *
 *  The exclusions (`.obsidian/plugins/drive-on-demand`, `workspace*.json`, traversals)
 *  are those of `isIgnored`, enabled only for the duration of the operation. */
export class VaultSettingsSync {
  constructor(private vault: VsVault, private drive: VsDrive) {}

  /** Enables the `.obsidian` exclusions for the duration of `fn`, then restores the previous state
   *  (the flag is global: do not leave it on after the operation). */
  private async withSettingsIncluded<T>(fn: () => Promise<T>): Promise<T> {
    setSyncVaultSettings(true);
    try {
      return await fn();
    } finally {
      setSyncVaultSettings(false);
    }
  }

  private async childByName(parentId: string, name: string) {
    const target = toNfc(name);
    const kids = await this.drive.children(parentId);
    return kids.find((k) => toNfc(k.name) === target);
  }

  private async ensureDriveFolder(parentId: string, name: string): Promise<string> {
    const existing = await this.childByName(parentId, name);
    if (existing && existing.mimeType === DRIVE_FOLDER_MIME) return existing.id;
    return (await this.drive.createDriveFolder(parentId, name)).id;
  }

  /** Local → Drive. Creates what is missing, UPDATES what exists.
   *  Two phases: we enumerate first to know the total, so as to be able to
   *  report real progress (the transfer may be long). */
  async push(rootDriveId: string, onProgress?: VsProgress, token?: CancelToken): Promise<{ created: number; updated: number }> {
    return this.withSettingsIncluded(async () => {
      const files: string[] = [];
      await this.enumerateLocal(getConfigDir(), files);
      const total = files.length;
      onProgress?.(0, total);

      const stats = { created: 0, updated: 0 };
      const dirIds = new Map<string, string>([[getConfigDir(), await this.ensureDriveFolder(rootDriveId, getConfigDir())]]);
      let done = 0;
      for (const filePath of files) {
        token?.throwIfCancelled();
        const dir = filePath.slice(0, filePath.lastIndexOf('/'));
        const driveId = await this.ensureDirChain(dir, dirIds);
        const name = filePath.slice(filePath.lastIndexOf('/') + 1);
        const content = await this.vault.readText(filePath);
        const existing = await this.childByName(driveId, name);
        if (existing && existing.mimeType !== DRIVE_FOLDER_MIME) {
          await this.drive.updateText(existing.id, content);
          stats.updated++;
        } else {
          await this.drive.createFile(driveId, name, content);
          stats.created++;
        }
        done++;
        onProgress?.(done, total);
      }
      return stats;
    });
  }

  /** Paths of the files to upload (exclusions applied), excluded folders. */
  private async enumerateLocal(dir: string, acc: string[]): Promise<void> {
    for (const child of await this.vault.listDir(dir)) {
      const childPath = `${dir}/${child.name}`;
      if (isIgnored(childPath)) continue;
      if (child.isFolder) await this.enumerateLocal(childPath, acc);
      else acc.push(childPath);
    }
  }

  /** Drive id of folder `dir`, creating/reusing the whole missing chain. */
  private async ensureDirChain(dir: string, cache: Map<string, string>): Promise<string> {
    const known = cache.get(dir);
    if (known) return known;
    const parent = dir.slice(0, dir.lastIndexOf('/'));
    const parentId = await this.ensureDirChain(parent, cache);
    const name = dir.slice(dir.lastIndexOf('/') + 1);
    const id = await this.ensureDriveFolder(parentId, name);
    cache.set(dir, id);
    return id;
  }

  /** Drive → local. OVERWRITES local files. `'absent'` if there is no `.obsidian` on Drive.
   *  Enumerates first (same calls as the walk, just made upfront) to know
   *  the total and report progress. */
  async pull(rootDriveId: string, onProgress?: VsProgress, token?: CancelToken): Promise<{ pulled: number } | 'absent'> {
    return this.withSettingsIncluded(async () => {
      const dir = await this.childByName(rootDriveId, getConfigDir());
      if (!dir || dir.mimeType !== DRIVE_FOLDER_MIME) return 'absent' as const;

      await this.vault.createFolder(getConfigDir());
      const files: { id: string; path: string }[] = [];
      await this.enumerateRemote(dir.id, getConfigDir(), files);
      const total = files.length;
      onProgress?.(0, total);

      let done = 0;
      for (const f of files) {
        token?.throwIfCancelled();
        const remote = await this.drive.readText(f.id);
        const content = f.path === enabledPluginsFile()
          ? await this.mergeEnabledPlugins(remote, f.path)
          : remote;
        await this.vault.writeText(f.path, content);
        done++;
        onProgress?.(done, total);
      }
      return { pulled: done };
    });
  }

  /** Remote files to pull (exclusions applied); creates local folders along the way. */
  private async enumerateRemote(driveId: string, localPath: string, acc: { id: string; path: string }[]): Promise<void> {
    for (const child of await this.drive.children(driveId)) {
      const childPath = `${localPath}/${toNfc(child.name)}`;
      if (isIgnored(childPath)) continue; // never overwrite OUR local settings
      if (child.mimeType === DRIVE_FOLDER_MIME) {
        await this.vault.createFolder(childPath);
        await this.enumerateRemote(child.id, childPath, acc);
      } else {
        acc.push({ id: child.id, path: childPath });
      }
    }
  }

  /** Merges the remote list of enabled plugins with the local essentials.
   *  The remote version is authoritative (additions/removals), EXCEPT for NEVER_DISABLE:
   *  disabling them would saw off the branch the user is sitting on.
   *  Unreadable remote JSON → keep the local one as is (never break anything). */
  private async mergeEnabledPlugins(remote: string, localPath: string): Promise<string> {
    const local = (await this.vault.exists(localPath)) ? await this.vault.readText(localPath) : '[]';
    const parse = (raw: string): string[] | null => {
      try {
        const v: unknown = JSON.parse(raw);
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
      } catch {
        return null;
      }
    };
    const remoteIds = parse(remote);
    if (!remoteIds) return local; // remote corrupted → touch nothing
    const localIds = parse(local) ?? [];
    const rescued = localIds.filter((id) => NEVER_DISABLE.includes(id) && !remoteIds.includes(id));
    return JSON.stringify([...remoteIds, ...rescued], null, 2);
  }

}
