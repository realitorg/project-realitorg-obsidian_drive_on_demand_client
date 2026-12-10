import type { PersistAdapter } from '../auth/token-store';

/** Persistent outbox of files whose local → Drive push has not (yet) succeeded
 *  (typically: modified offline). Survives a restart. The scheduler drains it
 *  when back online / on every tick. Guarantees no local change is lost. */
export class OutboxStore {
  private pending = new Set<string>();

  constructor(private adapter: PersistAdapter) {}

  async load(): Promise<void> {
    const d = await this.adapter.load();
    const p = d.pending;
    this.pending = new Set(Array.isArray(p) ? (p as string[]) : []);
  }

  private async persist(): Promise<void> {
    const d = await this.adapter.load();
    d.pending = [...this.pending];
    await this.adapter.save({ ...d });
  }

  all(): string[] {
    return [...this.pending];
  }
  has(path: string): boolean {
    return this.pending.has(path);
  }

  async add(path: string): Promise<void> {
    if (!this.pending.has(path)) {
      this.pending.add(path);
      await this.persist();
    }
  }
  async remove(path: string): Promise<void> {
    if (this.pending.has(path)) {
      this.pending.delete(path);
      await this.persist();
    }
  }
}
