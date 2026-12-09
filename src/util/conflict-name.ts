/** Insère « (conflit label) » avant l'extension. `dir/note.md` → `dir/note (conflit label).md`. */
export function conflictName(path: string, label: string): string {
  const slash = path.lastIndexOf('/');
  const dir = slash < 0 ? '' : path.slice(0, slash + 1);
  const name = slash < 0 ? path : path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const base = dot <= 0 ? name : name.slice(0, dot);
  const ext = dot <= 0 ? '' : name.slice(dot);
  return `${dir}${base} (conflit ${label})${ext}`;
}

/** Libellé de conflit horodaté, filesafe (pas de « : »), résolution seconde. */
export function defaultConflictLabel(d: Date = new Date()): string {
  return d.toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
}

const COPY_RE = /^(.*) \(conflit ([^()]+)\)(\.[^./]+)?$/;

/** Copie de conflit (`dir/note (conflit label).md`) → chemin de la note d'origine. */
export function parseConflictCopy(path: string): { original: string; label: string } | null {
  const slash = path.lastIndexOf('/');
  const dir = slash < 0 ? '' : path.slice(0, slash + 1);
  const m = COPY_RE.exec(slash < 0 ? path : path.slice(slash + 1));
  if (!m || !m[1]) return null;
  return { original: `${dir}${m[1]}${m[3] ?? ''}`, label: m[2] };
}
