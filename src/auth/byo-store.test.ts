import { describe, it, expect } from 'vitest';
import { ByoCredentialsStore } from './byo-store';
import type { PersistAdapter } from './token-store';

function ad() {
  const raw: Record<string, unknown> = {};
  const a: PersistAdapter = { async load() { return raw; }, async save(d) { Object.keys(raw).forEach((k) => delete raw[k]); Object.assign(raw, d); } };
  return { a, raw };
}

describe('ByoCredentialsStore', () => {
  it('get() returns null when nothing is configured', async () => {
    const store = new ByoCredentialsStore(ad().a);
    expect(await store.get()).toBeNull();
  });

  it('set() then get() restores the credentials (secret de-obfuscated)', async () => {
    const { a, raw } = ad();
    const store = new ByoCredentialsStore(a);
    await store.set({ clientId: '  cid  ', clientSecret: '  sec  ' });
    expect(await store.get()).toEqual({ clientId: 'cid', clientSecret: 'sec' });
    // the secret is not in plain text in the persisted blob
    expect(raw.clientSecret).not.toBe('sec');
  });

  it('clear() removes the credentials → back to the built-in client', async () => {
    const store = new ByoCredentialsStore(ad().a);
    await store.set({ clientId: 'cid', clientSecret: 'sec' });
    await store.clear();
    expect(await store.get()).toBeNull();
  });

  it('get() returns null if client_id is present but the secret is empty (incomplete config)', async () => {
    const { a } = ad();
    const store = new ByoCredentialsStore(a);
    await store.set({ clientId: 'cid', clientSecret: '' });
    expect(await store.get()).toBeNull();
  });
});
