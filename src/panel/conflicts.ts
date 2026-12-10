import { parseConflictCopy } from '../util/conflict-name';
import { isText } from '../mirror/hydrator';

/** Note or text file (line-by-line comparable), otherwise binary (PDF, image…). */
export function isTextPath(path: string): boolean {
  return isText('', path);
}

/** A note and the copy of the drive version left behind by a conflict. */
export interface ConflictPair {
  /** Note kept on this device (sent to the drive). */
  original: string;
  /** Drive version set aside. */
  copy: string;
  label: string;
}

/** Ongoing conflicts: copies whose original note still exists, most recent first. */
export function findConflicts(paths: string[]): ConflictPair[] {
  const all = new Set(paths);
  const out: ConflictPair[] = [];
  for (const p of paths) {
    const c = parseConflictCopy(p);
    if (c && all.has(c.original)) out.push({ original: c.original, copy: p, label: c.label });
  }
  return out.sort((x, y) => y.label.localeCompare(x.label));
}

export function isConflictCopy(path: string): boolean {
  return parseConflictCopy(path) !== null;
}

export interface ConflictResolverOptions {
  readText(path: string): Promise<string>;
  writeText(path: string, data: string): Promise<void>;
  readBinary(path: string): Promise<ArrayBuffer>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  exists(path: string): Promise<boolean>;
  rename(oldPath: string, newPath: string): Promise<void>;
  /** Deletes the copy according to Obsidian's deletion preference (trash by default). */
  trash(path: string): Promise<void>;
  /** Sends the note to the drive. */
  push(path: string): Promise<void>;
}

/** Resolves a conflict; the copy is deleted like any file (trash by default). */
export class ConflictResolver {
  constructor(private opts: ConflictResolverOptions) {}

  /** Keeps this device's version. */
  async keepLocal(c: ConflictPair): Promise<void> {
    await this.opts.trash(c.copy);
    await this.opts.push(c.original);
  }

  /** Keeps the drive version. */
  async keepRemote(c: ConflictPair): Promise<void> {
    if (isTextPath(c.original)) await this.opts.writeText(c.original, await this.opts.readText(c.copy));
    else await this.opts.writeBinary(c.original, await this.opts.readBinary(c.copy));
    await this.opts.trash(c.copy);
    await this.opts.push(c.original);
  }

  /** Keeps both: the copy becomes a regular note under `newPath`. */
  async keepBoth(c: ConflictPair, newPath: string): Promise<void> {
    if (await this.opts.exists(newPath)) throw new Error(`« ${newPath} » existe déjà`);
    await this.opts.rename(c.copy, newPath);
  }

  /** Manual merge: the drive version is appended under the note, to be sorted out in the editor. */
  async merge(c: ConflictPair, separator: string): Promise<void> {
    const local = await this.opts.readText(c.original);
    const remote = await this.opts.readText(c.copy);
    await this.opts.writeText(c.original, `${local.replace(/\n*$/, '')}\n\n${separator}\n\n${remote}`);
    await this.opts.trash(c.copy);
    await this.opts.push(c.original);
  }
}

/** Resolve everything at once: per note, the most recent copy decides; the older
 *  ones are deleted. A failed conflict is counted and skipped. */
export async function resolveAll(
  resolver: ConflictResolver,
  pairs: ConflictPair[],
  keep: 'local' | 'remote',
): Promise<{ resolved: number; failed: number }> {
  const byNote = new Map<string, ConflictPair[]>();
  for (const c of pairs) byNote.set(c.original, [...(byNote.get(c.original) ?? []), c]);
  let resolved = 0;
  let failed = 0;
  for (const copies of byNote.values()) {
    copies.sort((a, b) => b.label.localeCompare(a.label)); // most recent first
    for (const [i, c] of copies.entries()) {
      try {
        if (keep === 'remote' && i === 0) await resolver.keepRemote(c);
        else await resolver.keepLocal(c);
        resolved++;
      } catch (e) {
        console.error('[gdrive-fod] unresolved conflict', c.copy, e);
        failed++;
      }
    }
  }
  return { resolved, failed };
}
