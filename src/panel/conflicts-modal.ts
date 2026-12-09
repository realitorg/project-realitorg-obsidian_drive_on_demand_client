import { errorText } from '../util/error-text';
import { App, ButtonComponent, Modal, Notice, Setting, TextComponent } from 'obsidian';
import type { ConflictPair, ConflictResolver } from './conflicts';
import { changedLineCount, diffLines } from '../util/line-diff';
import { t } from '../i18n';

export interface ConflictsController {
  list(): ConflictPair[];
  readText(path: string): Promise<string>;
  resolver: ConflictResolver;
  /** Réparation complète ; renvoie le résumé à afficher. */
  repair(): Promise<string>;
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

  private async render(): Promise<void> {
    const el = this.contentEl;
    el.empty();
    new Setting(el)
      .setName(t('settings.syncNowName'))
      .setDesc(t('settings.syncNowDesc'))
      .addButton((b) => b.setButtonText(t('settings.syncNow')).onClick(() => void this.runRepair(b)));

    const pairs = this.ctl.list();
    if (pairs.length === 0) {
      el.createEl('p', { cls: 'gdrive-fod-conflicts-empty', text: t('conflicts.empty') });
      return;
    }
    const list = el.createDiv({ cls: 'gdrive-fod-conflicts-list' });
    for (const c of pairs) {
      const row = list.createDiv({ cls: 'gdrive-fod-conflict-row' });
      row.setAttr('role', 'button');
      row.createDiv({ cls: 'gdrive-fod-conflict-name', text: fileName(c.original) });
      const meta = row.createDiv({ cls: 'gdrive-fod-conflict-meta', text: c.label.replace('_', ' ') });
      row.onclick = () => new ConflictCompareModal(this.app, this.ctl, c, () => void this.render()).open();
      void Promise.all([this.ctl.readText(c.original), this.ctl.readText(c.copy)])
        .then(([a, b]) => meta.setText(`${c.label.replace('_', ' ')} · ${t('conflicts.lines', { count: changedLineCount(diffLines(a, b)) })}`))
        .catch(() => undefined);
    }
  }

  private async runRepair(b: ButtonComponent): Promise<void> {
    b.setDisabled(true).setButtonText(t('conflicts.repairing'));
    try {
      new Notice(await this.ctl.repair(), 10000);
    } catch (e) {
      new Notice(t('conflicts.error', { error: errorText(e) }));
    } finally {
      b.setDisabled(false).setButtonText(t('settings.syncNow'));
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
    const [local, remote] = await Promise.all([this.ctl.readText(this.c.original), this.ctl.readText(this.c.copy)]);
    const legend = el.createDiv({ cls: 'gdrive-fod-diff-legend' });
    legend.createSpan({ cls: 'gdrive-fod-diff-local', text: t('conflicts.legendLocal') });
    legend.createSpan({ cls: 'gdrive-fod-diff-remote', text: t('conflicts.legendRemote', { label: this.c.label.replace('_', ' ') }) });

    const diff = el.createDiv({ cls: 'gdrive-fod-diff' });
    for (const d of diffLines(local, remote)) {
      diff.createDiv({ cls: `gdrive-fod-diff-line is-${d.kind}`, text: d.text === '' ? ' ' : d.text });
    }

    const actions = el.createDiv({ cls: 'gdrive-fod-conflict-actions' });
    const act = (label: string, fn: () => Promise<void>, cta = false) => {
      const b = new ButtonComponent(actions).setButtonText(label).onClick(() => void this.run(fn));
      if (cta) b.setCta();
    };
    act(t('conflicts.keepLocal'), () => this.ctl.resolver.keepLocal(this.c), true);
    act(t('conflicts.keepRemote'), () => this.ctl.resolver.keepRemote(this.c));
    new ButtonComponent(actions).setButtonText(t('conflicts.keepBoth')).onClick(() => this.askName());
    act(t('conflicts.merge'), async () => {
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
