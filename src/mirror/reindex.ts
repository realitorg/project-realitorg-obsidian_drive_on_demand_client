import type { MirrorIndex } from './mirror-index';
import type { SelectiveSyncState } from '../panel/selective-sync-state';

/** Moves the index AND sync-state keys of `oldPath` (and its whole
 *  subtree) to `newPath`. Used when a synced file/folder is renamed
 *  or moved (in either direction: local→Drive and Drive→local). */
export async function reindexPaths(
  index: MirrorIndex,
  state: SelectiveSyncState,
  oldPath: string,
  newPath: string,
): Promise<void> {
  if (oldPath === newPath) return;
  const affected = index.paths().filter((p) => p === oldPath || p.startsWith(oldPath + '/'));
  for (const p of affected) {
    const entry = index.get(p);
    if (!entry) continue;
    const np = newPath + p.slice(oldPath.length);
    const wasSynced = state.isSynced(p);
    await index.delete(p);
    await index.set(np, entry);
    if (wasSynced) {
      await state.setFileSynced(p, false);
      await state.setFileSynced(np, true);
    }
  }
}

/** Stops tracking `path` and its whole subtree (index and state), without touching
 *  files or demoting parent folders: the item disappeared on one side. */
export async function untrackPaths(index: MirrorIndex, state: SelectiveSyncState, path: string): Promise<void> {
  for (const p of index.paths()) {
    if (p === path || p.startsWith(path + '/')) await index.delete(p);
  }
  await state.forget(path);
}
