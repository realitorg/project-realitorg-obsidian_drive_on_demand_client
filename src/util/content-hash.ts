/** Lightweight deterministic hash (djb2 XOR) + length — enough to detect
 *  a content change, not cryptographic. */
export function hashContent(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i);
  return (h >>> 0).toString(36) + ':' + s.length;
}
