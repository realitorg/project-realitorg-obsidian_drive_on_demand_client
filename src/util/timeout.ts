/** Rejects if `p` has not settled within `ms`. A request cut off by iOS suspension
 *  may never complete: without a timeout, it would block synchronisation until the
 *  app restarts. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(`${what}: timed out (${ms / 1000} s)`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => window.clearTimeout(timer));
}
