import { describe, it, expect, vi } from 'vitest';
import { SyncScheduler, type SyncSchedulerOptions } from './sync-scheduler';

function make(over: Partial<SyncSchedulerOptions> = {}) {
  const pull = { refreshFile: vi.fn(async () => 'pulled') };
  const push = { flushPending: vi.fn(async () => {}) };
  const opts: SyncSchedulerOptions = {
    pull, push,
    getOpenPaths: () => [],
    isSynced: () => true,
    isOnline: () => true,
    ...over,
  };
  return { scheduler: new SyncScheduler(opts), pull, push };
}

describe('SyncScheduler', () => {
  it('tick(true) : balayage complet tout de suite, hors de son tour', async () => {
    const fullScan = vi.fn(async () => {});
    const { scheduler } = make({ fullScan, fullScanEvery: 12 });
    await scheduler.tick(); // 1er tick : balayage de référence
    await scheduler.tick(); // 2e : pas son tour
    expect(fullScan).toHaveBeenCalledTimes(1);
    await scheduler.tick(true);
    expect(fullScan).toHaveBeenCalledTimes(2);
  });

  it('hors-ligne : ne fait rien', async () => {
    const { scheduler, pull, push } = make({ isOnline: () => false, getOpenPaths: () => ['a.md'] });
    await scheduler.tick();
    expect(push.flushPending).not.toHaveBeenCalled();
    expect(pull.refreshFile).not.toHaveBeenCalled();
  });

  it('chaque tick renvoie le livret (local → Drive)', async () => {
    const { scheduler, push } = make();
    await scheduler.tick();
    expect(push.flushPending).toHaveBeenCalledTimes(1);
  });

  it('ne rafraîchit QUE les notes ouvertes ET synchronisées', async () => {
    const synced = new Set(['ouverte-sync.md', 'fermee-sync.md']);
    const { scheduler, pull } = make({
      getOpenPaths: () => ['ouverte-sync.md', 'ouverte-nonsync.md'], // 2 ouvertes
      isSynced: (p) => synced.has(p),
    });
    await scheduler.tick();
    expect(pull.refreshFile).toHaveBeenCalledTimes(1); // seule ouverte-sync.md
    expect(pull.refreshFile).toHaveBeenCalledWith('ouverte-sync.md');
    // 'ouverte-nonsync.md' (ouverte mais pas synchronisée) et 'fermee-sync.md' (sync mais fermée) ignorées
  });

  it('deux ticks concurrents : le second est ignoré (pas de chevauchement)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { scheduler, push } = make();
    (push.flushPending as ReturnType<typeof vi.fn>).mockImplementation(async () => { await gate; });
    const t1 = scheduler.tick();
    const t2 = scheduler.tick();
    await t2;
    expect(push.flushPending).toHaveBeenCalledTimes(1);
    release();
    await t1;
  });

  it('une erreur en plein tick est capturée (onError), ne casse pas la minuterie', async () => {
    const errors: unknown[] = [];
    const { scheduler, push } = make({ onError: (e) => errors.push(e) });
    (push.flushPending as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('offline mid-tick'));
    await expect(scheduler.tick()).resolves.toBeUndefined();
    expect(errors.length).toBe(1);
  });

  it('tick forcé demandé pendant un tick en cours : fait juste après, pas perdu', async () => {
    let release!: () => void;
    const flushPending = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((r) => { release = r; }))
      .mockImplementation(async () => {});
    const pushDirty = vi.fn(async () => {});
    const fullScan = vi.fn(async () => {});
    const scheduler = new SyncScheduler({
      pull: { refreshFile: vi.fn() }, push: { flushPending, pushDirty },
      getOpenPaths: () => [], isSynced: () => true, isOnline: () => true, fullScan, fullScanEvery: 12,
    });
    const first = scheduler.tick();
    await Promise.resolve();
    await scheduler.tick(true); // ignoré : un tick tourne
    release();
    await first;
    expect(fullScan).toHaveBeenCalledTimes(1);
    await scheduler.tick(); // tick ordinaire suivant : porte le forçage en attente
    expect(fullScan).toHaveBeenCalledTimes(2);
    expect(pushDirty).toHaveBeenCalledTimes(2);
  });

  it('une note ouverte en échec ne bloque ni les autres ni le balayage', async () => {
    const fullScan = vi.fn(async () => {});
    const refreshFile = vi.fn()
      .mockImplementationOnce(async () => { throw new Error('Drive getRevision 404'); })
      .mockImplementation(async () => 'pulled');
    const scheduler = new SyncScheduler({
      pull: { refreshFile }, push: { flushPending: vi.fn(async () => {}) },
      getOpenPaths: () => ['mort.md', 'vivant.md'], isSynced: () => true, isOnline: () => true, fullScan,
    });
    await scheduler.tick();
    expect(refreshFile).toHaveBeenCalledWith('vivant.md');
    expect(fullScan).toHaveBeenCalledTimes(1);
  });
});
