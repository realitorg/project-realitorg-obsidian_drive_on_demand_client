// Interfaces étroites (testabilité) — satisfaites structurellement par PullManager/PushManager.
interface SchedulerPull {
  refreshFile(path: string): Promise<unknown>;
}
interface SchedulerPush {
  flushPending(): Promise<void>;
  /** Envoie les modifications locales qu'aucun événement n'a signalées. */
  pushDirty?(): Promise<void>;
}

export interface SyncSchedulerOptions {
  pull: SchedulerPull;
  push: SchedulerPush;
  /** Chemins des notes actuellement OUVERTES dans l'espace de travail (déjà normalisés NFC). */
  getOpenPaths: () => string[];
  /** Vrai si le chemin est une note synchronisée (sinon rien à tirer). */
  isSynced: (path: string) => boolean;
  isOnline: () => boolean;
  intervalMs?: number;
  /** Balayage complet (renommages/déplacements/contenu de TOUS les fichiers synchronisés),
   *  exécuté périodiquement — toutes les `fullScanEvery` itérations. */
  fullScan?: () => Promise<void>;
  fullScanEvery?: number;
  onError?: (err: unknown) => void;
  /** Fin d'un tick : réussi (`err` absent) ou en échec. */
  onTick?: (err?: unknown) => void;
}

/** Synchronisation périodique CIBLÉE :
 *  - local → Drive : renvoie les modifs locales en attente (livret, résilience hors-ligne).
 *  - Drive → local : rafraîchit UNIQUEMENT les notes actuellement ouvertes (et synchronisées),
 *    pour qu'une note affichée reflète une édition faite ailleurs — sans scanner tout le reste.
 *  Les autres notes sont rafraîchies à leur ouverture (pull-on-open). Pausé hors-ligne. */
export class SyncScheduler {
  private running = false;
  private ticks = 0;
  private timer?: number;
  /** Tick forcé demandé pendant qu'un autre tournait ou hors ligne : fait au suivant. */
  private forcePending = false;

  constructor(private opts: SyncSchedulerOptions) {}

  /** `forceFullScan` : balayage complet tout de suite (retour dans l'app), sans attendre
   *  son tour. */
  async tick(forceFullScan = false): Promise<void> {
    if (forceFullScan) this.forcePending = true;
    if (this.running || !this.opts.isOnline()) return;
    this.running = true;
    const force = this.forcePending;
    this.forcePending = false;
    let failure: unknown;
    try {
      this.ticks++;
      await this.opts.push.flushPending(); // local → Drive (rattrapage hors-ligne)
      for (const path of this.opts.getOpenPaths()) {
        if (!this.opts.isSynced(path)) continue;
        try {
          await this.opts.pull.refreshFile(path);
        } catch (e) {
          failure = e;
          this.opts.onError?.(e); // une note en échec ne bloque ni les autres ni le balayage
        }
      }
      // départ et retour dans l'app : rattrape les modifs locales sans événement
      if (force || this.ticks === 1) await this.opts.push.pushDirty?.();
      // balayage complet : dès le 1er tick (établit le point de référence), puis périodiquement
      const every = this.opts.fullScanEvery ?? 12;
      if (this.opts.fullScan && (force || this.ticks === 1 || this.ticks % every === 0)) {
        await this.opts.fullScan();
      }
    } catch (e) {
      failure = e;
      this.opts.onError?.(e); // ex. bascule hors-ligne en plein tick — le tick suivant réessaie
    } finally {
      this.running = false;
      this.opts.onTick?.(failure);
    }
  }

  /** Démarre la minuterie (+ un tick immédiat). */
  start(): void {
    void this.tick();
    this.timer = window.setInterval(() => void this.tick(), this.opts.intervalMs ?? 5000);
  }

  dispose(): void {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = undefined;
  }
}
