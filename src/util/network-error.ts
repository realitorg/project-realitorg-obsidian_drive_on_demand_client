/** True if the error comes from the connection (offline, network cut, timed out) and not
 *  from a drive response or a connection that must be redone. Drive client errors
 *  always carry their HTTP code ("Drive <operation> <code>"); a request that never completed
 *  has none. */
export function isNetworkError(e: unknown): boolean {
  const s = String(e);
  if (s.includes('NEED_INTERACTIVE_AUTH')) return false;
  return !/Drive [\w()]+(?: [\w()]+)* \d{3}/.test(s);
}
