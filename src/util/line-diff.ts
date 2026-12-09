export type DiffLine = { kind: 'same' | 'local' | 'remote'; text: string };

/** Au-delà, pas de calcul ligne à ligne (mémoire sur mobile) : tout local puis tout distant. */
const MAX_CELLS = 4_000_000;

/** Différences ligne par ligne entre la version locale et la version distante (LCS). */
export function diffLines(local: string, remote: string): DiffLine[] {
  const a = local.split('\n');
  const b = remote.split('\n');
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS) {
    return [...a.map((text) => ({ kind: 'local' as const, text })), ...b.map((text) => ({ kind: 'remote' as const, text }))];
  }
  const w = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i++; j++; }
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) out.push({ kind: 'local', text: a[i++] });
    else out.push({ kind: 'remote', text: b[j++] });
  }
  while (i < a.length) out.push({ kind: 'local', text: a[i++] });
  while (j < b.length) out.push({ kind: 'remote', text: b[j++] });
  return out;
}

export function changedLineCount(diff: DiffLine[]): number {
  return diff.filter((d) => d.kind !== 'same').length;
}
