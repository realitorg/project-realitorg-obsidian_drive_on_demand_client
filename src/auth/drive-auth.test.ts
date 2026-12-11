import { describe, it, expect, vi } from 'vitest';
import { ObsidianDriveAuth } from './drive-auth';
import { TokenStore, type PersistAdapter } from './token-store';
import type { HttpFn, HttpResponse } from '../http';

function memoryStore(refresh?: string): TokenStore {
  const raw: Record<string, unknown> = {};
  const adapter: PersistAdapter = {
    async load() { return raw; },
    async save(d) { Object.assign(raw, d); },
  };
  const store = new TokenStore(adapter);
  if (refresh) void store.setRefresh(refresh);
  return store;
}

function jsonResponse(status: number, body: unknown): HttpResponse {
  const text = JSON.stringify(body);
  return { status, text, json: <T>() => JSON.parse(text) as T };
}

describe('ObsidianDriveAuth', () => {
  it('throws NEED_INTERACTIVE_AUTH without a refresh token', async () => {
    const auth = new ObsidianDriveAuth({
      http: vi.fn<HttpFn>(),
      store: memoryStore(),
      brokerBase: 'https://broker',
    });
    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
  });

  it('exchanges the refresh token for an access token via the broker', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, brokerBase: 'https://broker' });

    const token = await auth.getAccessToken();
    expect(token).toBe('AT');
    expect(http).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://broker/refresh',
      method: 'POST',
      body: JSON.stringify({ refresh_token: '1//rt' }),
    }));
  });

  it('caches the access token and does not call the broker again before expiry', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, brokerBase: 'https://broker' });

    await auth.getAccessToken();
    await auth.getAccessToken();
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('revoked access (invalid_grant): forgets the refresh and asks to reconnect', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(400, { error: 'invalid_grant' })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, brokerBase: 'https://broker' });

    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
    expect(await store.getRefresh()).toBeNull();
    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
  });

  it('transient server failure (500, 502…): keeps the refresh, retries later', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn()
      .mockImplementationOnce(async () => jsonResponse(500, { error: 'internal_failure' }))
      .mockImplementationOnce(async () => ({ status: 502, text: 'Bad Gateway', json: () => { throw new Error('html'); } }))
      .mockImplementation(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, brokerBase: 'https://broker' });

    await expect(auth.getAccessToken()).rejects.toThrow('Drive refresh 500');
    await expect(auth.getAccessToken()).rejects.toThrow('Drive refresh 502');
    expect(await store.getRefresh()).toBe('1//rt');
    expect(await auth.getAccessToken()).toBe('AT');
  });

  it('setRefreshFromClaim persists the token', async () => {
    const store = memoryStore();
    const auth = new ObsidianDriveAuth({ http: vi.fn<HttpFn>(), store, brokerBase: 'https://broker' });
    await auth.setRefreshFromClaim('1//claimed');
    expect(await store.getRefresh()).toBe('1//claimed');
  });

  it('BYO mode: refreshes DIRECTLY with Google (not the broker) using the user credentials', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'BYO_AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({
      http, store, brokerBase: 'https://broker',
      byoCredentials: () => ({ clientId: 'ucid', clientSecret: 'usecret' }),
    });

    const token = await auth.getAccessToken();
    expect(token).toBe('BYO_AT');
    // direct Google call, not the broker
    const call = vi.mocked(http).mock.calls[0][0];
    expect(call.url).toBe('https://oauth2.googleapis.com/token');
    expect(call.url).not.toContain('broker');
    const params = new URLSearchParams(call.body as string);
    expect(params.get('grant_type')).toBe('refresh_token');
    expect(params.get('client_id')).toBe('ucid');
    expect(params.get('client_secret')).toBe('usecret');
  });

  it('refreshes a device-issued token directly with Google, never via the broker', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT-DEV', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({
      http, store, brokerBase: 'https://broker',
      deviceCredentials: { clientId: 'dev-id', clientSecret: 'dev-secret' },
    });

    expect(await auth.getAccessToken()).toBe('AT-DEV');
    const call = (http as unknown as { mock: { calls: Array<[{ url: string; body: string }]> } }).mock.calls[0][0];
    expect(call.url).toBe('https://oauth2.googleapis.com/token');
    const params = new URLSearchParams(call.body);
    expect(params.get('client_id')).toBe('dev-id');
    expect(params.get('refresh_token')).toBe('1//dev');
  });

  it('keeps refreshing a legacy token (no issuer) through the broker', async () => {
    const store = memoryStore();
    await store.setRefresh('1//legacy');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({
      http, store, brokerBase: 'https://broker',
      deviceCredentials: { clientId: 'dev-id', clientSecret: 'dev-secret' },
    });

    await auth.getAccessToken();
    expect(http).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://broker/refresh' }));
  });

  it('forgets the issuer when the account is disconnected', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    await store.clear();
    expect(await store.getIssuer()).toBeNull();
  });
});
