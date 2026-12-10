import type { MirrorIndex } from '../mirror/mirror-index';
import type { SelectiveSyncState } from './selective-sync-state';
import { untrackPaths } from '../mirror/reindex';
import { toNfc } from '../util/nfc';

/** Beyond this, a deletion is only propagated to the other side after confirmation:
 *  protects against an unintended mass deletion (or a plugin bug). */
export const MASS_DELETE_THRESHOLD = 10;

/** Paths of `paths` that are not under any other: handling a folder is enough for its content. */
export function topLevel(paths: string[]): string[] {
  const unique = [...new Set(paths)];
  return unique.filter((p) => !unique.some((o) => o !== p && p.startsWith(o + '/')));
}

/** Local deletions made by the plugin itself (unsyncing, working folder change,
 *  deletion coming from Drive). Obsidian emits the same `delete` event for them as for
 *  a user deletion: they must never go out to Drive. A mark covers the path and its
 *  whole subtree, and expires after `ttlMs`. */
export class RecentRemovals {
  private marks = new Map<string, number>();

  constructor(private now: () => number = Date.now, private ttlMs = 60_000) {}

  mark(path: string): void {
    this.marks.set(toNfc(path), this.now());
  }

  covers(path: string): boolean {
    const np = toNfc(path);
    const t = this.now();
    let hit = false;
    for (const [p, at] of this.marks) {
      if (t - at > this.ttlMs) this.marks.delete(p);
      else if (np === p || np.startsWith(p + '/')) hit = true;
    }
    return hit;
  }
}

export interface LocalDeleteRelayOptions {
  index: MirrorIndex;
  state: SelectiveSyncState;
  drive: { trashFile(fileId: string): Promise<void> };
  outbox?: { all(): string[]; remove(path: string): Promise<void> };
  isPluginRemoval: (path: string) => boolean;
  /** More than MASS_DELETE_THRESHOLD items: true if the user confirms. */
  confirmMass: (count: number) => Promise<boolean>;
  delayMs?: number;
  onError?: (path: string, err: unknown) => void;
  onDone?: () => void;
}

/** Propagates to Drive a deletion made by the user in the vault: the tracked item
 *  goes to the Drive trash (recoverable for 30 days), never a permanent deletion.
 *  Events are batched (`delayMs`): deleting a folder emits one per file, and the
 *  confirmation threshold applies to the whole batch. */
export class LocalDeleteRelay {
  private pending = new Set<string>();
  private timer?: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(private opts: LocalDeleteRelayOptions) {}

  onDelete(path: string): void {
    const np = toNfc(path);
    // checked right away, at emission: the mark of a plugin deletion expires
    if (this.opts.isPluginRemoval(np) || !this.isTracked(np)) return;
    this.pending.add(np);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), this.opts.delayMs ?? 1000);
  }

  flush(): Promise<void> {
    window.clearTimeout(this.timer);
    const paths = [...this.pending];
    this.pending.clear();
    const run = this.queue.then(() => this.apply(paths));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private isTracked(path: string): boolean {
    return this.opts.index.has(path) || this.opts.index.paths().some((p) => p.startsWith(path + '/'));
  }

  /** Tracked items to trash: the path itself if tracked, otherwise its topmost tracked
   *  descendants (local folder never indexed, tracked content). */
  private targets(paths: string[]): string[] {
    const all = this.opts.index.paths();
    return topLevel(paths.flatMap((p) => (this.opts.index.has(p) ? [p] : all.filter((q) => q.startsWith(p + '/')))));
  }

  private async apply(paths: string[]): Promise<void> {
    const targets = this.targets(paths);
    if (targets.length === 0) return;
    const propagate = targets.length <= MASS_DELETE_THRESHOLD || (await this.opts.confirmMass(targets.length));
    for (const p of targets) {
      const entry = this.opts.index.get(p);
      if (propagate && entry) {
        try {
          await this.opts.drive.trashFile(entry.driveId);
        } catch (e) {
          this.opts.onError?.(p, e); // the file stays on Drive: nothing is lost
        }
      }
      for (const q of this.opts.outbox?.all() ?? []) {
        if (q === p || q.startsWith(p + '/')) await this.opts.outbox?.remove(q);
      }
      await untrackPaths(this.opts.index, this.opts.state, p);
    }
    this.opts.onDone?.();
  }
}
