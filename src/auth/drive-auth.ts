import type { HttpFn } from '../http';
import type { TokenStore, TokenIssuer } from './token-store';
import { refreshAccessToken, type AppCredentials } from './google-oauth';

export interface DriveAuthOptions {
  http: HttpFn;
  store: TokenStore;
  /** BYO mode: the user's own Google client, used when configured. */
  byoCredentials?: () => AppCredentials | null;
  /** Built-in "Desktop app" client, for tokens issued by the on-device sign-in. */
  deviceCredentials: AppCredentials;
}

/** Provides a valid Google access token, refreshed directly with Google on the device. */
export class ObsidianDriveAuth {
  private cached: { value: string; exp: number } | null = null;

  constructor(private opts: DriveAuthOptions) {}

  async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cached && this.cached.exp - 60_000 > now) return this.cached.value;

    const refresh = await this.opts.store.getRefresh();
    if (!refresh) throw new Error('NEED_INTERACTIVE_AUTH');

    const byo = this.opts.byoCredentials?.() ?? null;
    const issuer = await this.opts.store.getIssuer();
    const creds = byo ?? (issuer === 'device' ? this.opts.deviceCredentials : null);
    // Token issued by the former sign-in server (shut down): it can no longer be refreshed.
    if (!creds) return this.forceReconnect();

    try {
      const r = await refreshAccessToken(this.opts.http, refresh, creds);
      this.cached = { value: r.accessToken, exp: Date.now() + r.expiresIn * 1000 };
      return r.accessToken;
    } catch (e) {
      // Only access revoked or expired at Google forces a reconnection; a transient
      // outage keeps the access and is retried on the next tick.
      if (!String(e).includes('invalid_grant')) throw e;
      return this.forceReconnect();
    }
  }

  private async forceReconnect(): Promise<never> {
    await this.opts.store.clear();
    this.cached = null;
    throw new Error('NEED_INTERACTIVE_AUTH');
  }

  async setRefresh(refreshToken: string, issuer: TokenIssuer): Promise<void> {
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
