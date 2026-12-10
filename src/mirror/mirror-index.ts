import type { PersistAdapter } from '../auth/token-store';
import { toNfc } from '../util/nfc';

export interface MirrorEntry {
  driveId: string;
  mimeType: string;
  isFolder: boolean;
  hydrated: boolean;
  pinned: boolean;
  headRevisionId?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  syncedHash?: string;
}

export class MirrorIndex {
  private entries: Record<string, MirrorEntry> = {};

  constructor(private adapter: PersistAdapter) {}

  async load(): Promise<void> {
    const data = await this.adapter.load();
    const e = data.entries;
    // NFC-normalize the keys on load (migrates legacy NFD paths coming from
    // Drive/macOS), so they match Obsidian's NFC paths. See util/nfc.
    this.entries = {};
    if (e && typeof e === 'object') {
      for (const [k, v] of Object.entries(e as Record<string, MirrorEntry>)) {
        this.entries[toNfc(k)] = v;
      }
    }
  }

  private async persist(): Promise<void> {
    await this.adapter.save({ entries: this.entries });
  }

  get(path: string): MirrorEntry | undefined {
    return this.entries[toNfc(path)];
  }
  has(path: string): boolean {
    return toNfc(path) in this.entries;
  }
  paths(): string[] {
    return Object.keys(this.entries);
  }

  async set(path: string, entry: MirrorEntry): Promise<void> {
    this.entries[toNfc(path)] = entry;
    await this.persist();
  }

  async delete(path: string): Promise<void> {
    const np = toNfc(path);
    if (np in this.entries) {
      delete this.entries[np];
      await this.persist();
    }
  }

  /** Fully clears the index (e.g. working folder change: the paths
   *  were relative to the old root, they no longer make sense). */
  async clear(): Promise<void> {
    this.entries = {};
    await this.persist();
  }

  async markHydrated(path: string): Promise<void> {
    const e = this.entries[toNfc(path)];
    if (!e) return;
    e.hydrated = true;
    await this.persist();
  }

  async setSyncedHash(path: string, hash: string): Promise<void> {
    const e = this.entries[toNfc(path)];
    if (!e) return;
    e.syncedHash = hash;
    await this.persist();
  }

  async setMd5(path: string, md5: string): Promise<void> {
    const e = this.entries[toNfc(path)];
    if (!e) return;
    e.md5Checksum = md5;
    await this.persist();
  }

  async setRevision(path: string, rev: string): Promise<void> {
    const e = this.entries[toNfc(path)];
    if (!e) return;
    e.headRevisionId = rev;
    await this.persist();
  }
}
