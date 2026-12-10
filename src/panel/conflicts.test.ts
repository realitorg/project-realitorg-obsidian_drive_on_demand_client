import { describe, it, expect, vi } from 'vitest';
import { findConflicts, ConflictResolver, resolveAll, type ConflictPair } from './conflicts';

function fakeVault(files: Record<string, string>) {
  const trashed: string[] = [];
  const pushed: string[] = [];
  const resolver = new ConflictResolver({
    readText: async (p) => files[p],
    readBinary: async (p) => new TextEncoder().encode(files[p]).buffer,
    writeBinary: async (p, d) => { files[p] = `bin:${new TextDecoder().decode(d)}`; },
    writeText: async (p, d) => { files[p] = d; },
    exists: async (p) => p in files,
    rename: async (o, n) => { files[n] = files[o]; delete files[o]; },
    trash: async (p) => { trashed.push(p); delete files[p]; },
    push: vi.fn(async (p: string) => { pushed.push(p); }),
  });
  return { resolver, files, trashed, pushed };
}
const C: ConflictPair = { original: 'n.md', copy: 'n (conflit L).md', label: 'L' };

describe('findConflicts', () => {
  it('only copies whose note exists, most recent first', () => {
    expect(findConflicts([
      'n.md', 'n (conflit 2026-01-01_00-00-00).md', 'n (conflit 2026-02-01_00-00-00).md',
      'orpheline (conflit 2026-01-01_00-00-00).md', 'autre.md',
    ]).map((c) => c.copy)).toEqual(['n (conflit 2026-02-01_00-00-00).md', 'n (conflit 2026-01-01_00-00-00).md']);
  });
});

describe('ConflictResolver', () => {
  it('keep this device: copy trashed, note sent', async () => {
    const v = fakeVault({ 'n.md': 'local', [C.copy]: 'drive' });
    await v.resolver.keepLocal(C);
    expect(v.files).toEqual({ 'n.md': 'local' });
    expect(v.trashed).toEqual([C.copy]);
    expect(v.pushed).toEqual(['n.md']);
  });

  it('keep the drive: the note takes the drive version', async () => {
    const v = fakeVault({ 'n.md': 'local', [C.copy]: 'drive' });
    await v.resolver.keepRemote(C);
    expect(v.files).toEqual({ 'n.md': 'drive' });
    expect(v.pushed).toEqual(['n.md']);
  });

  it('keep both: the copy is renamed, refused if the name is taken', async () => {
    const v = fakeVault({ 'n.md': 'local', [C.copy]: 'drive' });
    await expect(v.resolver.keepBoth(C, 'n.md')).rejects.toThrow('existe déjà');
    await v.resolver.keepBoth(C, 'n drive.md');
    expect(v.files).toEqual({ 'n.md': 'local', 'n drive.md': 'drive' });
    expect(v.trashed).toEqual([]);
  });

  it('merge: drive version appended under the note', async () => {
    const v = fakeVault({ 'n.md': 'local\n', [C.copy]: 'drive' });
    await v.resolver.merge(C, '--- drive ---');
    expect(v.files).toEqual({ 'n.md': 'local\n\n--- drive ---\n\ndrive' });
    expect(v.trashed).toEqual([C.copy]);
  });
});

describe('resolveAll', () => {
  const old: ConflictPair = { original: 'n.md', copy: 'n (conflit 2026-01-01_00-00-00).md', label: '2026-01-01_00-00-00' };
  const recent: ConflictPair = { original: 'n.md', copy: 'n (conflit 2026-02-01_00-00-00).md', label: '2026-02-01_00-00-00' };

  it('keep the drive: the most recent copy wins, the others are deleted', async () => {
    const v = fakeVault({ 'n.md': 'local', [old.copy]: 'old', [recent.copy]: 'recent' });
    expect(await resolveAll(v.resolver, [old, recent], 'remote')).toEqual({ resolved: 2, failed: 0 });
    expect(v.files).toEqual({ 'n.md': 'recent' });
  });

  it('keep this device: all copies deleted, note untouched', async () => {
    const v = fakeVault({ 'n.md': 'local', [old.copy]: 'old', [recent.copy]: 'recent' });
    await resolveAll(v.resolver, [old, recent], 'local');
    expect(v.files).toEqual({ 'n.md': 'local' });
  });

describe('ConflictResolver, binaries', () => {
  it('keep the drive for a PDF: byte-for-byte copy', async () => {
    const pdf: ConflictPair = { original: 'd.pdf', copy: 'd (conflit L).pdf', label: 'L' };
    const v = fakeVault({ 'd.pdf': 'local', [pdf.copy]: 'drive' });
    await v.resolver.keepRemote(pdf);
    expect(v.files).toEqual({ 'd.pdf': 'bin:drive' });
    expect(v.pushed).toEqual(['d.pdf']);
  });
});
});
