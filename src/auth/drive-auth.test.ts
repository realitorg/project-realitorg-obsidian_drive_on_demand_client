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
  it('throw NEED_INTERACTIVE_AUTH sans refresh token', async () => {
    const auth = new ObsidianDriveAuth({
      http: vi.fn<HttpFn>(),
      store: memoryStore(),
      brokerBase: 'https://broker',
    });
    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
  });

  it('échange le refresh token contre un access token via le broker', async () => {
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

  it('met en cache l access token et ne rappelle pas le broker avant expiration', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, brokerBase: 'https://broker' });

    await auth.getAccessToken();
    await auth.getAccessToken();
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('accès révoqué (invalid_grant) : oublie le refresh et demande de se reconnecter', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(400, { error: 'invalid_grant' })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({ http, store, brokerBase: 'https://broker' });

    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
    expect(await store.getRefresh()).toBeNull();
    await expect(auth.getAccessToken()).rejects.toThrow('NEED_INTERACTIVE_AUTH');
  });

  it('panne passagère du serveur (500, 502…) : garde le refresh, réessaie plus tard', async () => {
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

  it('setRefreshFromClaim persiste le token', async () => {
    const store = memoryStore();
    const auth = new ObsidianDriveAuth({ http: vi.fn<HttpFn>(), store, brokerBase: 'https://broker' });
    await auth.setRefreshFromClaim('1//claimed');
    expect(await store.getRefresh()).toBe('1//claimed');
  });

  it('mode BYO : rafraîchit DIRECTEMENT chez Google (pas le broker) avec les identifiants de l utilisateur', async () => {
    const store = memoryStore();
    await store.setRefresh('1//rt');
    const http = vi.fn(async () => jsonResponse(200, { access_token: 'BYO_AT', expires_in: 3599 })) as unknown as HttpFn;
    const auth = new ObsidianDriveAuth({
      http, store, brokerBase: 'https://broker',
      byoCredentials: () => ({ clientId: 'ucid', clientSecret: 'usecret' }),
    });

    const token = await auth.getAccessToken();
    expect(token).toBe('BYO_AT');
    // appel Google direct, pas le broker
    const call = vi.mocked(http).mock.calls[0][0];
    expect(call.url).toBe('https://oauth2.googleapis.com/token');
    expect(call.url).not.toContain('broker');
    const params = new URLSearchParams(call.body as string);
    expect(params.get('grant_type')).toBe('refresh_token');
    expect(params.get('client_id')).toBe('ucid');
    expect(params.get('client_secret')).toBe('usecret');
  });
});
