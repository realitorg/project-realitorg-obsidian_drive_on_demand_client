import { describe, it, expect } from 'vitest';
import { WorkingRootStore } from './working-root';
import type { PersistAdapter } from '../auth/token-store';

function ad() {
  const raw: Record<string, unknown> = {};
  const a: PersistAdapter = {
    async load() { return raw; },
    async save(d) { Object.keys(raw).forEach((k) => delete raw[k]); Object.assign(raw, d); },
  };
  return { a, raw };
}

describe('WorkingRootStore', () => {
  it('by default: Drive root (id "root", no working folder)', async () => {
    const { a } = ad();
    const s = new WorkingRootStore(a);
    await s.load();
    expect(s.get()).toBeNull();
    expect(s.rootId()).toBe('root');
    expect(s.isCustom()).toBe(false);
  });

  it('set persists the working folder (id + name) and makes it active', async () => {
    const { a, raw } = ad();
    const s = new WorkingRootStore(a);
    await s.load();
    await s.set('FOLDER_ID', 'Projets');
    expect(s.get()).toEqual({ id: 'FOLDER_ID', name: 'Projets' });
    expect(s.rootId()).toBe('FOLDER_ID');
    expect(s.isCustom()).toBe(true);
    // persisted under the workingRoot key
    expect(raw.workingRoot).toEqual({ id: 'FOLDER_ID', name: 'Projets' });
  });

  it('reload reloads the persisted working folder', async () => {
    const { a } = ad();
    const s1 = new WorkingRootStore(a);
    await s1.load();
    await s1.set('F2', 'Docs');
    const s2 = new WorkingRootStore(a);
    await s2.load();
    expect(s2.get()).toEqual({ id: 'F2', name: 'Docs' });
    expect(s2.rootId()).toBe('F2');
  });

  it('reset goes back to the Drive root', async () => {
    const { a, raw } = ad();
    const s = new WorkingRootStore(a);
    await s.load();
    await s.set('F3', 'Truc');
    await s.reset();
    expect(s.get()).toBeNull();
    expect(s.rootId()).toBe('root');
    expect(raw.workingRoot ?? null).toBeNull();
  });

  it('ignores a malformed persisted value (falls back to root)', async () => {
    const { a, raw } = ad();
    raw.workingRoot = { id: 42 }; // malformed (non-string id, no name)
    const s = new WorkingRootStore(a);
    await s.load();
    expect(s.get()).toBeNull();
    expect(s.rootId()).toBe('root');
  });
});
