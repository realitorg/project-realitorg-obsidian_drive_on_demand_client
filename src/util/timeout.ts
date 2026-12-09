/** Rejette si `p` ne s'est pas réglée en `ms`. Une requête coupée par la suspension d'iOS
 *  peut ne jamais aboutir : sans délai, elle bloquerait la synchronisation jusqu'au
 *  redémarrage de l'app. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(`${what} : délai dépassé (${ms / 1000} s)`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => window.clearTimeout(timer));
}
