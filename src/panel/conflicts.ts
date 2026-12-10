import { parseConflictCopy } from '../util/conflict-name';
import { isText } from '../mirror/hydrator';

/** Note ou fichier texte (comparable ligne à ligne), sinon binaire (PDF, image…). */
export function isTextPath(path: string): boolean {
  return isText('', path);
}

/** Une note et la copie de la version du drive laissée par un conflit. */
export interface ConflictPair {
  /** Note gardée sur cet appareil (envoyée sur le drive). */
  original: string;
  /** Version du drive mise de côté. */
  copy: string;
  label: string;
}

/** Conflits en cours : copies dont la note d'origine existe encore, plus récentes d'abord. */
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
  /** Supprime la copie selon la préférence de suppression d'Obsidian (corbeille par défaut). */
  trash(path: string): Promise<void>;
  /** Envoie la note sur le drive. */
  push(path: string): Promise<void>;
}

/** Résout un conflit ; la copie est supprimée comme tout fichier (corbeille par défaut). */
export class ConflictResolver {
  constructor(private opts: ConflictResolverOptions) {}

  /** Garde la version de cet appareil. */
  async keepLocal(c: ConflictPair): Promise<void> {
    await this.opts.trash(c.copy);
    await this.opts.push(c.original);
  }

  /** Garde la version du drive. */
  async keepRemote(c: ConflictPair): Promise<void> {
    if (isTextPath(c.original)) await this.opts.writeText(c.original, await this.opts.readText(c.copy));
    else await this.opts.writeBinary(c.original, await this.opts.readBinary(c.copy));
    await this.opts.trash(c.copy);
    await this.opts.push(c.original);
  }

  /** Garde les deux : la copie devient une note ordinaire sous `newPath`. */
  async keepBoth(c: ConflictPair, newPath: string): Promise<void> {
    if (await this.opts.exists(newPath)) throw new Error(`« ${newPath} » existe déjà`);
    await this.opts.rename(c.copy, newPath);
  }

  /** Fusion à la main : la version du drive est ajoutée sous la note, à trier dans l'éditeur. */
  async merge(c: ConflictPair, separator: string): Promise<void> {
    const local = await this.opts.readText(c.original);
    const remote = await this.opts.readText(c.copy);
    await this.opts.writeText(c.original, `${local.replace(/\n*$/, '')}\n\n${separator}\n\n${remote}`);
    await this.opts.trash(c.copy);
    await this.opts.push(c.original);
  }
}

/** Tout résoudre d'un coup : par note, la copie la plus récente décide ; les plus
 *  anciennes sont supprimées. Un conflit en échec est compté et sauté. */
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
    copies.sort((a, b) => b.label.localeCompare(a.label)); // plus récente d'abord
    for (const [i, c] of copies.entries()) {
      try {
        if (keep === 'remote' && i === 0) await resolver.keepRemote(c);
        else await resolver.keepLocal(c);
        resolved++;
      } catch (e) {
        console.error('[gdrive-fod] conflit non résolu', c.copy, e);
        failed++;
      }
    }
  }
  return { resolved, failed };
}
