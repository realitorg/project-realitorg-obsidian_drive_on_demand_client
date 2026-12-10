import { describe, it, expect, vi } from 'vitest';
import { statusLine, SyncStatusStore, type SyncStatusSnapshot } from './sync-status';

const base: SyncStatusSnapshot = { online: true, busy: false, pending: 0, authNeeded: false, conflicts: 0 };

describe('statusLine', () => {
  it('ce qui bloque passe avant le reste', () => {
    expect(statusLine({ ...base, authNeeded: true, online: false, error: 'x' }, 0)).toMatchObject({ tone: 'error', action: 'reconnect' });
    expect(statusLine({ ...base, online: false, pending: 2 }, 0).tone).toBe('warn');
    expect(statusLine({ ...base, error: 'Drive 500', busy: true }, 0)).toMatchObject({ tone: 'error', action: 'retry' });
  });

  it('en attente, puis à jour avec l\'ancienneté', () => {
    expect(statusLine({ ...base, pending: 3 }, 0).tone).toBe('busy');
    const l = statusLine({ ...base, lastSyncAt: 0 }, 5 * 60_000);
    expect(l.tone).toBe('ok');
    expect(l.text).toContain('5');
  });
});

describe('SyncStatusStore', () => {
  it('prévient les abonnés à chaque changement', () => {
    const s = new SyncStatusStore();
    const cb = vi.fn();
    const off = s.subscribe(cb);
    s.update({ pending: 1 });
    off();
    s.update({ pending: 2 });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(s.get().pending).toBe(2);
  });
});
