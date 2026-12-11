import { describe, it, expect } from 'vitest';
import { createPkce, parseRedirectLink, PendingAuthStore, PENDING_AUTH_TTL_MS } from './device-oauth';
import type { PersistAdapter } from './token-store';

function memAdapter(): PersistAdapter {
  let d: Record<string, unknown> = {};
  return { load: async () => ({ ...d }), save: async (x) => { d = { ...x }; } };
}

describe('createPkce', () => {
  it('derives the S256 challenge from the verifier', async () => {
    const { verifier, challenge } = await createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    let s = '';
    for (const b of new Uint8Array(digest)) s += String.fromCharCode(b);
    const expected = btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(challenge).toBe(expected);
  });

  it('returns a different verifier each time', async () => {
    expect((await createPkce()).verifier).not.toBe((await createPkce()).verifier);
  });
});

describe('parseRedirectLink', () => {
  it('reads code and state from the link as the browser shows it (unencoded iss and scope)', () => {
    const link = 'http://127.0.0.1:47823/?state=abc123&iss=https://accounts.google.com&code=4/0Abc_d-E&scope=https://www.googleapis.com/auth/drive';
    expect(parseRedirectLink(link)).toEqual({ code: '4/0Abc_d-E', state: 'abc123' });
  });

  it('decodes a percent-encoded code', () => {
    const link = 'http://127.0.0.1:47823/?state=s1&code=4%2F0Abc&scope=x';
    expect(parseRedirectLink(link)).toEqual({ code: '4/0Abc', state: 's1' });
  });

  it('accepts surrounding text and whitespace', () => {
    expect(parseRedirectLink('  see http://127.0.0.1:47823/?code=4/0X&state=s2 \n')).toEqual({ code: '4/0X', state: 's2' });
  });

  it('returns the Google error when the user refused', () => {
    expect(parseRedirectLink('http://127.0.0.1:47823/?error=access_denied&state=s3')).toEqual({ error: 'access_denied', state: 's3' });
  });

  it('returns null for text that is not a redirect link', () => {
    expect(parseRedirectLink('hello')).toBeNull();
    expect(parseRedirectLink('http://127.0.0.1:47823/?state=s4')).toBeNull();
  });
});

describe('PendingAuthStore', () => {
  it('keeps state and verifier until cleared', async () => {
    const store = new PendingAuthStore(memAdapter());
    await store.set({ state: 's', verifier: 'v' }, 1000);
    expect(await store.get(1000 + 60_000)).toEqual({ state: 's', verifier: 'v' });
    await store.clear();
    expect(await store.get(1000)).toBeNull();
  });

  it('forgets a pending connection older than the TTL', async () => {
    const store = new PendingAuthStore(memAdapter());
    await store.set({ state: 's', verifier: 'v' }, 0);
    expect(await store.get(PENDING_AUTH_TTL_MS + 1)).toBeNull();
  });
});
