import { utf8ToBase64, base64ToUtf8 } from '../util/base64';
import type { PersistAdapter } from './token-store';
import type { AppCredentials } from './google-oauth';

/** Reversible obfuscation of the secret (base64 UTF-8) — same logic as the refresh token:
 *  avoids the client_secret being readable at a glance in data.json. This is not encryption. */
function obfuscate(s: string): string {
  return utf8ToBase64(s);
}
function deobfuscate(s: string): string {
  return base64ToUtf8(s);
}

/** OAuth "BYO" (Bring Your Own) credentials: the user's own Google Cloud project.
 *  When present => the plugin authenticates directly with Google, with the user's own client
 *  (no 100-user cap, no CASA audit, no 7-day expiry). */
export class ByoCredentialsStore {
  constructor(private adapter: PersistAdapter) {}

  async get(): Promise<AppCredentials | null> {
    const d = await this.adapter.load();
    const id = d.clientId;
    const secret = d.clientSecret;
    if (typeof id === 'string' && id.length > 0 && typeof secret === 'string' && secret.length > 0) {
      return { clientId: id, clientSecret: deobfuscate(secret) };
    }
    return null;
  }

  async set(creds: AppCredentials): Promise<void> {
    const d = await this.adapter.load();
    await this.adapter.save({ ...d, clientId: creds.clientId.trim(), clientSecret: obfuscate(creds.clientSecret.trim()) });
  }

  async clear(): Promise<void> {
    const d = await this.adapter.load();
    const next = { ...d };
    delete next.clientId;
    delete next.clientSecret;
    await this.adapter.save(next);
  }
}
