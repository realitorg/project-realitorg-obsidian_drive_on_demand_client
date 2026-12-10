import { errorText } from '../util/error-text';
import { App, ButtonComponent, Modal, Notice, Setting, TextComponent } from 'obsidian';
import { isTextPath, resolveAll, type ConflictPair, type ConflictResolver } from './conflicts';
import { confirmModal } from './confirm-modal';
import { changedLineCount, diffLines } from '../util/line-diff';
import { t } from '../i18n';

export interface ConflictsController {
  list(): ConflictPair[];
  readText(path: string): Promise<string>;
  resolver: ConflictResolver;
  /** Réparation complète ; renvoie le résumé à afficher. */
  repair(onProgress?: (done: number, total: number) => void): Promise<string>;
  openNote(path: string): void;
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Nom proposé pour la copie gardée : `note (version drive label).md`. */
export function keepBothName(c: ConflictPair): string {
  const dot = c.original.lastIndexOf('.');
  const slash = c.original.lastIndexOf('/');
  const hasExt = dot > slash + 1;
  const base = hasExt ? c.original.slice(0, dot) : c.original;
  const ext = hasExt ? c.original.slice(dot) : '';
  return `${base} (${t('conflicts.driveVersion')} ${c.label})${ext}`;
}

/** Liste des conflits en cours, avec la réparation de la synchronisation en tête. */
export class ConflictsModal extends Modal {
  constructor(app: App, private ctl: ConflictsController) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('gdrive-fod-conflicts-modal');
    this.setTitle(t('conflicts.title'));
    void this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private repairStatus = '';
  private repairing = false;

  private async render(): Promise<void> {
    const el = this.contentEl;
    el.empty();
    const pairs = this.ctl.list();

    if (pairs.length === 0) {
      el.createEl('p', { cls: 'gdrive-fod-conflicts-empty', text: t('conflicts.empty') });
    } else {
      const bulk = el.createDiv({ cls: 'gdrive-fod-conflict-actions' });
      new ButtonComponent(bulk).setButtonText(t('conflicts.allLocal')).onClick(() => void this.runAll(pairs, 'local'));
      new ButtonComponent(bulk).setButtonText(t('conflicts.allRemote')).onClick(() => void this.runAll(pairs, 'remote'));
      const list = el.createDiv({ cls: 'gdrive-fod-conflicts-list' });
      for (const c of pairs) {
        const row = list.createDiv({ cls: 'gdrive-fod-conflict-row' });
        row.setAttr('role', 'button');
        row.createDiv({ cls: 'gdrive-fod-conflict-name', text: fileName(c.original) });
        const meta = row.createDiv({ cls: 'gdrive-fod-conflict-meta', text: c.label.replace('_', ' ') });
        row.onclick = () => new ConflictCompareModal(this.app, this.ctl, c, () => void this.render()).open();
        if (!isTextPath(c.original)) continue; // binaire : pas de comptage de lignes
        void Promise.all([this.ctl.readText(c.original), this.ctl.readText(c.copy)])
          .then(([a, b]) => meta.setText(`${c.label.replace('_', ' ')} · ${t('conflicts.lines', { count: changedLineCount(diffLines(a, b)) })}`))
          .catch(() => undefined);
      }
    }

    // Réparation : distincte des conflits (elle ne les tranche pas), résultat affiché ici.
    const repair = el.createDiv({ cls: 'gdrive-fod-repair' });
    new Setting(repair)
      .setName(t('settings.syncNowName'))
      .setDesc(t('conflicts.repairDesc'))
      .addButton((b) => b.setButtonText(this.repairing ? t('conflicts.repairing') : t('settings.syncNow'))
        .setDisabled(this.repairing)
        .onClick(() => void this.runRepair()));
    if (this.repairStatus) repair.createEl('p', { cls: 'gdrive-fod-repair-status', text: this.repairStatus });
  }

  private async runAll(pairs: ConflictPair[], keep: 'local' | 'remote'): Promise<void> {
    const msg = t(keep === 'local' ? 'conflicts.allLocalConfirm' : 'conflicts.allRemoteConfirm', { count: pairs.length });
    if (!(await confirmModal(this.app, msg, t(keep === 'local' ? 'conflicts.allLocal' : 'conflicts.allRemote')))) return;
    const r = await resolveAll(this.ctl.resolver, pairs, keep);
    if (r.failed > 0) new Notice(t('conflicts.allFailed', { count: r.failed }));
    await this.render();
  }

  private async runRepair(): Promise<void> {
    this.repairing = true;
    this.repairStatus = t('conflicts.repairing');
    await this.render();
    const statusEl = this.contentEl.querySelector('.gdrive-fod-repair-status');
    try {
      this.repairStatus = await this.ctl.repair((done, total) => {
        statusEl?.setText(`${t('conflicts.repairing')} ${done} / ${total}`);
      });
    } catch (e) {
      this.repairStatus = t('conflicts.error', { error: errorText(e) });
    } finally {
      this.repairing = false;
      await this.render();
    }
  }
}

/** Les deux versions d'une note, différences surlignées, et les quatre façons de trancher. */
export class ConflictCompareModal extends Modal {
  constructor(app: App, private ctl: ConflictsController, private c: ConflictPair, private onDone: () => void) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('gdrive-fod-conflict-compare');
    this.setTitle(fileName(this.c.original));
    void this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async render(): Promise<void> {
    const el = this.contentEl;
    el.empty();
    const text = isTextPath(this.c.original);
    const [local, remote] = text
      ? await Promise.all([this.ctl.readText(this.c.original), this.ctl.readText(this.c.copy)])
      : ['', ''];
    const legend = el.createDiv({ cls: 'gdrive-fod-diff-legend' });
    legend.createSpan({ cls: 'gdrive-fod-diff-local', text: t('conflicts.legendLocal') });
    legend.createSpan({ cls: 'gdrive-fod-diff-remote', text: t('conflicts.legendRemote', { label: this.c.label.replace('_', ' ') }) });

    if (text) {
      const diff = el.createDiv({ cls: 'gdrive-fod-diff' });
      for (const d of diffLines(local, remote)) {
        diff.createDiv({ cls: `gdrive-fod-diff-line is-${d.kind}`, text: d.text === '' ? ' ' : d.text });
      }
    } else {
      el.createEl('p', { cls: 'gdrive-fod-conflicts-empty', text: t('conflicts.binary', { copy: fileName(this.c.copy) }) });
    }

    const actions = el.createDiv({ cls: 'gdrive-fod-conflict-actions' });
    const act = (label: string, fn: () => Promise<void>, cta = false) => {
      const b = new ButtonComponent(actions).setButtonText(label).onClick(() => void this.run(fn));
      if (cta) b.setCta();
    };
    act(t('conflicts.keepLocal'), () => this.ctl.resolver.keepLocal(this.c), true);
    act(t('conflicts.keepRemote'), () => this.ctl.resolver.keepRemote(this.c));
    new ButtonComponent(actions).setButtonText(t('conflicts.keepBoth')).onClick(() => this.askName());
    if (text) act(t('conflicts.merge'), async () => {
      await this.ctl.resolver.merge(this.c, t('conflicts.mergeSeparator', { label: this.c.label.replace('_', ' ') }));
      this.ctl.openNote(this.c.original);
    });
  }

  private askName(): void {
    const el = this.contentEl;
    el.querySelector('.gdrive-fod-conflict-rename')?.remove();
    const box = el.createDiv({ cls: 'gdrive-fod-conflict-rename' });
    let input!: TextComponent;
    new Setting(box)
      .setName(t('conflicts.newName'))
      .addText((txt) => { input = txt; txt.setValue(keepBothName(this.c)); })
      .addButton((b) => b.setButtonText(t('conflicts.keepBoth')).setCta()
        .onClick(() => void this.run(() => this.ctl.resolver.keepBoth(this.c, input.getValue().trim()))));
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      this.close();
      this.onDone();
    } catch (e) {
      new Notice(t('conflicts.error', { error: errorText(e) }));
    }
  }
}
