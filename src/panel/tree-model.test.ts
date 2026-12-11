import { describe, it, expect, vi, type Mock } from 'vitest';
import { DriveTreeModel } from './tree-model';
import { DriveClient } from '../drive/drive-client';
import type { HttpFn, HttpResponse } from '../http';
import type { PersistAdapter } from '../auth/token-store';
import { setConfigDir } from '../mirror/tree-mirror';

// In Obsidian, the plugin reads this folder from Vault#configDir at load time.
setConfigDir('.obsidian');

function memAdapter() {
  const raw: Record<string, unknown> = {};
  const a: PersistAdapter = {
    async load() { return raw; },
    async save(d) { Object.keys(raw).forEach((k) => delete raw[k]); Object.assign(raw, d); },
  };
  return { a, raw };
}
/** Drive whose http throws (simulates offline / unreachable). */
function driveOffline(kind: 'network' | 'auth' = 'network'): DriveClient {
  const http = vi.fn<HttpFn>(async () => {
    throw new Error(kind === 'auth' ? 'NEED_INTERACTIVE_AUTH' : 'net::ERR_INTERNET_DISCONNECTED');
  });
  return new DriveClient(http, async () => 'AT');
}

function res(status: number, body: unknown): HttpResponse {
  const text = JSON.stringify(body);
  return { status, text, json: <T>() => JSON.parse(text) as T };
}
function driveWith(byFolder: Record<string, unknown[]>): { drive: DriveClient; http: Mock<HttpFn> } {
  const http = vi.fn<HttpFn>(async (req) => {
    const m = /%27([^%]+)%27%20in%20parents/.exec(req.url);
    const fid = m ? m[1] : 'root';
    return res(200, { files: byFolder[fid] ?? [] });
  });
  return { drive: new DriveClient(http, async () => 'AT'), http };
}
const folder = (id: string, name: string) => ({ id, name, mimeType: 'application/vnd.google-apps.folder', modifiedTime: 't' });
const file = (id: string, name: string) => ({ id, name, mimeType: 'text/markdown', modifiedTime: 't' });

describe('DriveTreeModel', () => {
  it('clear (sign-out): cache emptied, persisted too, and nothing shown when not connected', async () => {
    const { drive } = driveWith({ root: [file('f1', 'a.md')] });
    const { a, raw } = memAdapter();
    const m = new DriveTreeModel(drive, a);
    await m.loadChildren('root', '');
    await m.clear();
    expect(m.cachedChildren('root', '')).toBeUndefined();
    expect(raw.folders).toEqual({});
    const signedOut = new DriveTreeModel(driveOffline('auth'), a);
    await signedOut.load();
    await expect(signedOut.loadChildren('root', '')).rejects.toThrow('NEED_INTERACTIVE_AUTH');
  });

  it('cachedChildren: children from the cache without a Drive call, undefined if never listed', async () => {
    const { drive, http } = driveWith({ root: [folder('A', 'Docs'), file('f1', 'a.md')] });
    const m = new DriveTreeModel(drive);
    expect(m.cachedChildren('root', '')).toBeUndefined();
    await m.loadChildren('root', '');
    const calls = http.mock.calls.length;
    expect(m.cachedChildren('root', '')?.map((n) => n.path)).toEqual(['Docs', 'a.md']);
    expect(http.mock.calls.length).toBe(calls);
  });

  it('loads the root children, folders before files, sorted alphabetically', async () => {
    const { drive } = driveWith({ root: [file('f1', 'zeta.md'), folder('d1', 'Beta'), file('f2', 'alpha.md')] });
    const model = new DriveTreeModel(drive);
    const nodes = await model.loadChildren('root', '');
    expect(nodes.map((n) => n.name)).toEqual(['Beta', 'alpha.md', 'zeta.md']);
    expect(nodes[0].isFolder).toBe(true);
    expect(nodes[0].path).toBe('Beta');
  });

  it('computes relative paths from the parent', async () => {
    const { drive } = driveWith({ d1: [file('f1', 'note.md')] });
    const model = new DriveTreeModel(drive);
    const nodes = await model.loadChildren('d1', 'cycles');
    expect(nodes[0].path).toBe('cycles/note.md');
  });

  it('caches: 2nd loadChildren does not refetch', async () => {
    const { drive, http } = driveWith({ root: [file('f1', 'a.md')] });
    const model = new DriveTreeModel(drive);
    await model.loadChildren('root', '');
    await model.loadChildren('root', '');
    expect(http).toHaveBeenCalledTimes(1);
    model.invalidate('root');
    await model.loadChildren('root', '');
    expect(http).toHaveBeenCalledTimes(2);
  });

  it('invalidateAll also refetches SUBFOLDERS (rename done on Drive)', async () => {
    const byFolder: Record<string, unknown[]> = { root: [folder('d1', 'Dossier')], d1: [file('f1', 'ancien.md')] };
    const { drive, http } = driveWith(byFolder);
    const model = new DriveTreeModel(drive);
    await model.loadChildren('root', '');
    expect((await model.loadChildren('d1', 'Dossier'))[0].name).toBe('ancien.md');

    byFolder.d1 = [file('f1', 'nouveau.md')]; // renamed on the Drive side
    model.invalidate('root'); // the old behavior: root only → subfolder frozen
    await model.loadChildren('root', '');
    expect((await model.loadChildren('d1', 'Dossier'))[0].name).toBe('ancien.md');

    model.invalidateAll();
    await model.loadChildren('root', '');
    expect((await model.loadChildren('d1', 'Dossier'))[0].name).toBe('nouveau.md');
    expect(http).toHaveBeenCalled();
  });

  it('toggle / isExpanded follow the expanded state', () => {
    const { drive } = driveWith({});
    const model = new DriveTreeModel(drive);
    expect(model.isExpanded('cycles')).toBe(false);
    model.toggle('cycles');
    expect(model.isExpanded('cycles')).toBe(true);
    model.toggle('cycles');
    expect(model.isExpanded('cycles')).toBe(false);
  });

  it('.obsidian is completely hidden from the navigable tree', async () => {
    const { drive } = driveWith({
      root: [folder('obs-id', '.obsidian'), file('f1', 'note.md')],
    });
    const model = new DriveTreeModel(drive);
    const nodes = await model.loadChildren('root', '');
    expect(nodes.map((n) => n.name)).toEqual(['note.md']);
  });

  it('a nested .obsidian inside a subfolder is also hidden', async () => {
    const { drive } = driveWith({
      sub: [folder('obs-id', '.obsidian'), file('f1', 'note.md')],
    });
    const model = new DriveTreeModel(drive);
    const nodes = await model.loadChildren('sub', 'sous-dossier');
    expect(nodes.map((n) => n.name)).toEqual(['note.md']);
  });

  it('a malicious Drive name (path traversal) is hidden from the tree — security', async () => {
    const { drive } = driveWith({
      root: [file('evil', '../../../etc/passwd'), folder('d1', '..'), file('f1', 'note.md')],
    });
    const model = new DriveTreeModel(drive);
    const nodes = await model.loadChildren('root', '');
    expect(nodes.map((n) => n.name)).toEqual(['note.md']);
  });

  it('persists the cache and reads it back on restart (survives a new instance)', async () => {
    const { a } = memAdapter();
    const { drive, http } = driveWith({ root: [file('f1', 'a.md')] });
    const m1 = new DriveTreeModel(drive, a);
    await m1.load();
    await m1.loadChildren('root', '');
    expect(http).toHaveBeenCalledTimes(1);

    // new instance whose Drive is unreachable: the persisted cache must suffice to
    // display the tree WITHOUT any network attempt (so not marked offline — we did not
    // try to go online; the indicator only appears on a refetch that fails).
    const offlineHttp = vi.fn<HttpFn>(async () => { throw new Error('net::ERR'); });
    const m2 = new DriveTreeModel(new DriveClient(offlineHttp, async () => 'AT'), a);
    await m2.load();
    const nodes = await m2.loadChildren('root', '');
    expect(nodes.map((n) => n.name)).toEqual(['a.md']);
    expect(offlineHttp).not.toHaveBeenCalled(); // served from the cache, zero network
    expect(m2.isOffline()).toBe(false);
  });

  it('offline without cache: rethrows the error (nothing to display)', async () => {
    const model = new DriveTreeModel(driveOffline());
    await expect(model.loadChildren('root', '')).rejects.toThrow();
    expect(model.isOffline()).toBe(true);
  });

  it('an auth problem (NEED_INTERACTIVE_AUTH) is NOT treated as offline', async () => {
    const model = new DriveTreeModel(driveOffline('auth'));
    await expect(model.loadChildren('root', '')).rejects.toThrow('NEED_INTERACTIVE_AUTH');
    expect(model.isOffline()).toBe(false);
  });

  it('invalidate + offline refetch: keeps the cache instead of losing it', async () => {
    const { a } = memAdapter();
    const { drive } = driveWith({ root: [file('f1', 'a.md')] });
    const model = new DriveTreeModel(drive, a);
    await model.load();
    await model.loadChildren('root', ''); // caches
    // simulates switching offline: replace the drive with an unreachable one
    (model as unknown as { drive: DriveClient }).drive = driveOffline();
    model.invalidate('root'); // force refetch → will fail
    const nodes = await model.loadChildren('root', '');
    expect(nodes.map((n) => n.name)).toEqual(['a.md']); // cache preserved
    expect(model.isOffline()).toBe(true);
  });

  it('merges LOCAL files missing from Drive into "local-only" nodes (greyed out)', async () => {
    const { drive } = driveWith({ root: [file('f1', 'sur-drive.md')] });
    const listLocal = (p: string) =>
      p === '' ? [{ name: 'sur-drive.md', isFolder: false }, { name: 'local-seul.md', isFolder: false }, { name: '.obsidian', isFolder: true }] : [];
    const model = new DriveTreeModel(drive, undefined, undefined, listLocal);
    const nodes = await model.loadChildren('root', '');
    const names = nodes.map((n) => n.name);
    expect(names).toContain('sur-drive.md');
    expect(names).toContain('local-seul.md'); // present locally, not on Drive → local-only
    expect(names).not.toContain('.obsidian'); // ignored
    const local = nodes.find((n) => n.name === 'local-seul.md');
    expect(local?.localOnly).toBe(true);
    expect(local?.id.startsWith('local:')).toBe(true);
    expect(nodes.find((n) => n.name === 'sur-drive.md')?.localOnly).toBeUndefined(); // on Drive
  });

  it('NFC: a folder on Drive in NFD + locally in NFC is NOT seen as local-only (anti-duplicate)', async () => {
    const base = 'datées';
    const { drive } = driveWith({ root: [folder('d1', base.normalize('NFD'))] });
    const listLocal = (p: string) => (p === '' ? [{ name: base.normalize('NFC'), isFolder: true }] : []);
    const model = new DriveTreeModel(drive, undefined, undefined, listLocal);
    const nodes = await model.loadChildren('root', '');
    expect(nodes.length).toBe(1); // a single node, no greyed-out duplicate
    expect(nodes[0].localOnly).toBeUndefined(); // recognized as present on Drive
  });

  it('a local-only folder (id local:) expands from LOCAL, without a Drive call', async () => {
    const { drive, http } = driveWith({});
    const listLocal = (p: string) => (p === 'dossierlocal' ? [{ name: 'x.md', isFolder: false }] : []);
    const model = new DriveTreeModel(drive, undefined, undefined, listLocal);
    const nodes = await model.loadChildren('local:dossierlocal', 'dossierlocal');
    expect(http).not.toHaveBeenCalled();
    expect(nodes.map((n) => n.name)).toEqual(['x.md']);
    expect(nodes[0].localOnly).toBe(true);
  });

  it('notifies onStatus when switching online/offline', async () => {
    const { drive } = driveWith({ root: [file('f1', 'a.md')] });
    const statuses: boolean[] = [];
    const model = new DriveTreeModel(drive, undefined, (o) => statuses.push(o));
    await model.loadChildren('root', ''); // online → no change (already false), no notification
    (model as unknown as { drive: DriveClient }).drive = driveOffline();
    model.invalidate('root');
    await model.loadChildren('root', '').catch(() => undefined);
    expect(statuses).toContain(true); // offline switch notified
  });
});
