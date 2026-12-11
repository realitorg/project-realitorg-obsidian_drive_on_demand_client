import { describe, it, expect, vi } from 'vitest';
import { ObsidianDriveAuth } from './drive-auth';
import { TokenStore, type PersistAdapter } from './token-store';
import type { HttpFn, HttpResponse } from '../http';

function memoryStore(): TokenStore {
  const raw: Record<string, unknown> = {};
  const adapter: PersistAdapter = {
    async load() { return raw; },
    async save(d) { Object.assign(raw, d); },
  };
  return new TokenStore(adapter);
}

function jsonResponse(status: number, body: unknown): HttpResponse {
  const text = JSON.stringify(body);
  return { status, text, json: <T>() => JSON.parse(text) as T };
}

const DEVICE = { clientId: 'dev-id', clientSecret: 'dev-secret' };

function sentParams(http: HttpFn): URLSearchParams {
  const call = (http as unknown as { mock: { calls: Array<[{ url: string; body: string }]> } }).mock.calls[0][0];
  expect(call.url).toBe('https://oauth2.googleapis.com/token');
  return new URLSearchParams(call.body);
}

describe('ObsidianDriveAuth', () => {
  it('throws NEED_INTERACTIVE_AUTH without a refresh token', async () => {
    const auth = new ObsidianDriveAuth({ http: vi.fn<HttpFn>(), store: memoryStore(), deviceCredentials: DEVICE });
    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
  });

  it('refreshes a device-issued token directly with Google', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, deviceCredentials: DEVICE });

    expect(await auth.getAccessToken()).toBe('AT');
    const params = sentParams(http);
    expect(params.get('client_id')).toBe('dev-id');
    expect(params.get('refresh_token')).toBe('1//dev');
  });

  it('caches the access token until it nearly expires', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, deviceCredentials: DEVICE });
    await auth.getAccessToken();
    await auth.getAccessToken();
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('uses the BYO credentials when configured, whatever issued the token', async () => {
    const store = memoryStore();
    await store.setRefresh('1//byo');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({
      http, store, deviceCredentials: DEVICE, byoCredentials: () => ({ clientId: 'mine', clientSecret: 's' }),
    });
    await auth.getAccessToken();
    expect(sentParams(http).get('client_id')).toBe('mine');
  });

  it('asks to reconnect a token issued by the former sign-in server, without calling anyone', async () => {
    const store = memoryStore();
    await store.setRefresh('1//legacy');
    const http = vi.fn<HttpFn>();
    const auth = new ObsidianDriveAuth({ http, store, deviceCredentials: DEVICE });

    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
    expect(http).not.toHaveBeenCalled();
    expect(await store.getRefresh()).toBeNull();
  });

  it('forgets the token when Google answers invalid_grant', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    const http = vi.fn(async () => jsonResponse(400, { error: 'invalid_grant' })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, deviceCredentials: DEVICE });

    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
    expect(await store.getRefresh()).toBeNull();
  });

  it('keeps the token on a transient outage', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    const http = vi.fn(async () => jsonResponse(502, 'bad gateway')) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, deviceCredentials: DEVICE });

    await expect(auth.getAccessToken()).rejects.toThrow(/502/);
    expect(await store.getRefresh()).toBe('1//dev');
  });

  it('forgets the issuer when the account is disconnected', async () => {
    const store = memoryStore();
    await store.setRefresh('1//dev', 'device');
    await store.clear();
    expect(await store.getIssuer()).toBeNull();
  });
});
