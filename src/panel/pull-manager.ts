import type { VaultOps } from '../mirror/tree-mirror';
import type { DriveClient } from '../drive/drive-client';
import type { MirrorIndex } from '../mirror/mirror-index';
import type { SelectiveSyncState } from './selective-sync-state';
import { hashContent } from '../util/content-hash';
import { md5 } from '../util/md5';
import { conflictName, defaultConflictLabel } from '../util/conflict-name';
import { isText } from '../mirror/hydrator';
import { isGoogleNative } from '../drive/drive-client';
import type { PathLocks } from '../util/path-locks';

export type RefreshResult = 'up-to-date' | 'pulled' | 'conflict' | 'not-synced';

export interface PullManagerOptions {
  vault: VaultOps;
  drive: DriveClient;
  index: MirrorIndex;
  state: SelectiveSyncState;
  onConflict?: (path: string, conflictPath: string) => void;
  onStatus?: (kind: 'busy' | 'ok' | 'error') => void;
  now?: () => string;
  /** Partagé avec PushManager : envoi et rafraîchissement d'un même fichier sérialisés. */
  locks?: PathLocks;
  /** Modifications locales en attente d'envoi : ne pas rafraîchir, l'envoi s'en charge
   *  (et vérifie lui-même un éventuel conflit). */
  hasLocalPending?: (path: string) => boolean;
}

export class PullManager {
  constructor(private opts: PullManagerOptions) {}

  private label(): string {
    return (this.opts.now ?? (() => defaultConflictLabel()))();
  }

  refreshFile(path: string): Promise<RefreshResult> {
    return this.opts.locks ? this.opts.locks.run(path, () => this.refreshNow(path)) : this.refreshNow(path);
  }

  private async refreshNow(path: string): Promise<RefreshResult> {
    const entry = this.opts.index.get(path);
    if (!entry || !this.opts.state.isSynced(path)) return 'not-synced';
    if (isGoogleNative(entry.mimeType)) return 'up-to-date'; // lien statique, rien à retélécharger/comparer
    if (this.opts.hasLocalPending?.(path)) return 'up-to-date';
    const remote = await this.opts.drive.getRevision(entry.driveId);
    if (!remote.headRevisionId || remote.headRevisionId === entry.headRevisionId) return 'up-to-date';

    this.opts.onStatus?.('busy');
    try {
      if (!isText(entry.mimeType, path)) {
        // binaire : comparé par MD5 (celui que donne le drive), jamais ligne à ligne
        const base = entry.md5Checksum;
        if (remote.md5Checksum && remote.md5Checksum === base) {
          await this.opts.index.setRevision(path, remote.headRevisionId); // seules les métadonnées ont bougé
          return 'up-to-date';
        }
        const local = await this.opts.vault.readBinary(path);
        const lm = md5(local);
        if (remote.md5Checksum && lm === remote.md5Checksum) {
          await this.opts.index.setRevision(path, remote.headRevisionId);
          await this.opts.index.setMd5(path, lm);
          return 'up-to-date';
        }
        const buffer = await this.opts.drive.readBinary(entry.driveId);
        if (!base || lm === base) {
          // pas de modification ici → prend la version du drive
          await this.opts.vault.writeBinary(path, buffer);
          await this.opts.index.setMd5(path, md5(buffer));
          await this.opts.index.setRevision(path, remote.headRevisionId);
          return 'pulled';
        }
        // modifié des deux côtés → copie de la version du drive, on garde et envoie la locale
        const cp = conflictName(path, this.label());
        await this.opts.vault.writeBinary(cp, buffer);
        this.opts.onConflict?.(path, cp);
        const up = await this.opts.drive.updateBinary(entry.driveId, local, entry.mimeType);
        if (up.headRevisionId) await this.opts.index.setRevision(path, up.headRevisionId);
        await this.opts.index.setMd5(path, up.md5Checksum ?? lm);
        return 'conflict';
      }

      const local = await this.opts.vault.readText(path);
      const lh = hashContent(local);
      const rc = await this.opts.drive.readText(entry.driveId);
      const rh = hashContent(rc);
      if (rh === lh || rh === entry.syncedHash) {
        // Même contenu des deux côtés, ou distant inchangé (seule la révision a bougé) :
        // on note la révision sans réécrire le fichier ouvert. Une édition locale éventuelle
        // partira par l'envoi normal.
        await this.opts.index.setRevision(path, remote.headRevisionId);
        if (rh === lh) await this.opts.index.setSyncedHash(path, lh);
        return 'up-to-date';
      }
      if (lh === entry.syncedHash) {
        // pas d'édition locale → prend le distant
        await this.opts.vault.writeText(path, rc);
        await this.opts.index.setSyncedHash(path, rh);
        await this.opts.index.setRevision(path, remote.headRevisionId);
        return 'pulled';
      }
      // les deux ont vraiment changé → copie conflit du distant, on garde le local ET on le pousse
      const cp = conflictName(path, this.label());
      await this.opts.vault.writeText(cp, rc);
      this.opts.onConflict?.(path, cp);
      const newRev = await this.opts.drive.updateText(entry.driveId, local);
      if (newRev) await this.opts.index.setRevision(path, newRev);
      await this.opts.index.setSyncedHash(path, hashContent(local));
      return 'conflict';
    } finally {
      this.opts.onStatus?.('ok'); // jamais de spinner bloqué après une erreur
    }
  }

  async refreshAllSynced(): Promise<{ pulled: number; conflicts: number; failed: number }> {
    let pulled = 0;
    let conflicts = 0;
    let failed = 0;
    for (const p of this.opts.state.allSynced()) {
      try {
        const r = await this.refreshFile(p);
        if (r === 'pulled') pulled++;
        else if (r === 'conflict') conflicts++;
      } catch (e) {
        console.error('[gdrive-fod] rafraîchissement sauté', p, e); // un fichier en échec n'arrête pas les autres
        failed++;
      }
    }
    return { pulled, conflicts, failed };
  }
}
