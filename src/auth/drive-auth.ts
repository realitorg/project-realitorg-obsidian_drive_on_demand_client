import type { HttpFn } from '../http';
import type { TokenStore, TokenIssuer } from './token-store';
import { refreshAccessToken, type AppCredentials } from './google-oauth';

interface RefreshResponse { access_token: string; expires_in: number }

export interface DriveAuthOptions {
  http: HttpFn;
  store: TokenStore;
  brokerBase: string;
  /** BYO mode: if the user's Google credentials are configured, the refresh
   *  happens DIRECTLY with Google (never via the broker). null/absent => Real-IT broker. */
  byoCredentials?: () => AppCredentials | null;
  /** Credentials of the built-in "Desktop app" client: tokens it issued are refreshed
   *  directly with Google, never through the broker. */
  deviceCredentials?: AppCredentials;
}

/** Provides a valid Google access token. The refresh (and therefore the client_secret)
 *  is delegated to the srv0 broker: the plugin never exchanges directly with Google. */
function refreshErrorCode(res: { json<T>(): T }): string | undefined {
  try {
    return res.json<{ error?: string }>().error;
  } catch {
    return undefined; // HTML error page from a proxy: not a revocation
  }
}

export class ObsidianDriveAuth {
  private cached: { value: string; exp: number } | null = null;

  constructor(private opts: DriveAuthOptions) {}

  async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cached && this.cached.exp - 60_000 > now) return this.cached.value;

    const refresh = await this.opts.store.getRefresh();
    if (!refresh) throw new Error('NEED_INTERACTIVE_AUTH');

    const byo = this.opts.byoCredentials?.() ?? null;
    const device = (await this.opts.store.getIssuer()) === 'device' ? this.opts.deviceCredentials ?? null : null;
    const direct = byo ?? device;

    // BYO or device client: direct call to Google, no server involved.
    if (direct) {
      try {
        const r = await refreshAccessToken(this.opts.http, refresh, direct);
        this.cached = { value: r.accessToken, exp: Date.now() + r.expiresIn * 1000 };
        return r.accessToken;
      } catch (e) {
        if (!String(e).includes('invalid_grant')) throw e; // transient outage: keep the access
        await this.opts.store.clear();
        this.cached = null;
        throw new Error('NEED_INTERACTIVE_AUTH');
      }
    }

    // Managed mode: the Real-IT broker holds the client_secret and does the refresh.
    const res = await this.opts.http({
      url: `${this.opts.brokerBase}/refresh`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (res.status !== 200) {
      // Only access revoked or expired at Google (invalid_grant) forces a reconnection.
      // A transient outage (500, 502 during a restart…) must never disconnect:
      // the call is retried on the next tick.
      if (refreshErrorCode(res) === 'invalid_grant') {
        await this.opts.store.clear();
        this.cached = null;
        throw new Error('NEED_INTERACTIVE_AUTH');
      }
      throw new Error(`Drive refresh ${res.status}: ${res.text.slice(0, 200)}`);
    }
    const j = res.json<RefreshResponse>();
    this.cached = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  async setRefreshFromClaim(refreshToken: string, issuer?: TokenIssuer): Promise<void> {
    await this.opts.store.setRefresh(refreshToken, issuer);
    this.cached = null;
  }

  /** Is an account connected (refresh token present)? Used by the settings tab. */
  async isConnected(): Promise<boolean> {
    return (await this.opts.store.getRefresh()) !== null;
  }

  /** Disconnects the account: forgets the refresh token and the access token cache. */
  async disconnect(): Promise<void> {
    await this.opts.store.clear();
    this.cached = null;
  }
}
