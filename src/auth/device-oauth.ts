import type { PersistAdapter } from './token-store';
import { genId } from './state';

/** Loopback redirect of the "Desktop app" OAuth client. Nothing listens there:
 *  the browser shows an error page whose address carries the code, and the user
 *  pastes that address back into the plugin. No server is involved. */
export const DEVICE_REDIRECT = 'http://127.0.0.1:47823';

/** A pending connection is forgotten after this delay. */
export const PENDING_AUTH_TTL_MS = 30 * 60_000;

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCE pair (RFC 7636, S256). The verifier never leaves the device. */
export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = genId(48);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

export type RedirectResult = { code: string; state: string } | { error: string; state: string };

function param(text: string, name: string): string | null {
  const m = new RegExp(`[?&]${name}=([^&\\s#]+)`).exec(text);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Reads `code` (or `error`) and `state` from the address the browser landed on.
 *  Tolerant: the browser may show `iss` and `scope` unencoded, and the user may
 *  paste extra text around the link. */
export function parseRedirectLink(text: string): RedirectResult | null {
  const state = param(text, 'state') ?? '';
  const error = param(text, 'error');
  if (error) return { error, state };
  const code = param(text, 'code');
  return code ? { code, state } : null;
}

export interface PendingAuth {
  state: string;
  verifier: string;
}

/** Persists the pending connection: iOS may kill Obsidian while the user is in the browser. */
export class PendingAuthStore {
  constructor(private adapter: PersistAdapter) {}

  async get(now = Date.now()): Promise<PendingAuth | null> {
    const d = await this.adapter.load();
    const { state, verifier, at } = d as { state?: unknown; verifier?: unknown; at?: unknown };
    if (typeof state !== 'string' || typeof verifier !== 'string' || typeof at !== 'number') return null;
    if (now - at > PENDING_AUTH_TTL_MS) return null;
    return { state, verifier };
  }

  async set(p: PendingAuth, now = Date.now()): Promise<void> {
    await this.adapter.save({ state: p.state, verifier: p.verifier, at: now });
  }

  async clear(): Promise<void> {
    await this.adapter.save({});
  }
}
