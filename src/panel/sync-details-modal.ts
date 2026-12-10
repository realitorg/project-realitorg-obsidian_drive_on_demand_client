import { App, Modal, setIcon, setTooltip } from 'obsidian';
import { statusDot } from './status-dot';
import type { TreeNode } from './tree-model';
import { t } from '../i18n';

export type SyncStatusKind = 'offline' | 'partial' | 'online' | 'local' | 'syncing';

export interface SyncStatus {
  kind: SyncStatusKind;
  /** Folder sync in progress: files processed / total. */
  progress?: { done: number; total: number };
  /** Files that failed during the last sync of this node. */
  failed: string[];
}

/** What the modal reads and triggers; implemented by the Drive panel. */
export interface SyncDetailsController {
  status(node: TreeNode): SyncStatus;
  makeOffline(node: TreeNode): void;
  /** Item present only on this device: can it be uploaded (parent on the drive)? */
  canUpload(node: TreeNode): boolean;
  upload(node: TreeNode): void;
  freeUp(node: TreeNode): void;
  cancel(node: TreeNode): void;
}

/** Details and sync actions of a file or folder (long press, right click,
 *  or tap on the status icon). Updates itself while open (`refresh`). */
export class SyncDetailsModal extends Modal {
  private statusEl?: HTMLElement;

  constructor(app: App, readonly node: TreeNode, private ctl: SyncDetailsController, private onClosed: () => void) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('gdrive-fod-details-modal');
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: 'gdrive-fod-details-title-icon' }), this.node.isFolder ? 'folder' : 'file');
    this.titleEl.createSpan({ cls: 'gdrive-fod-details-title-name', text: this.node.name });
    this.statusEl = this.titleEl.createSpan({ cls: 'gdrive-fod-details-title-status' });
    this.refresh();
  }

  onClose(): void {
    this.contentEl.empty();
    this.onClosed();
  }

  refresh(): void {
    const el = this.contentEl;
    el.empty();
    el.addClass('gdrive-fod-details');
    const st = this.ctl.status(this.node);

    // Panel status indicator, right of the title; label on hover.
    if (this.statusEl) {
      this.statusEl.empty();
      if (st.kind === 'syncing') this.statusEl.createSpan({ cls: 'gdrive-fod-spinner' });
      else this.statusEl.appendChild(statusDot(st.kind));
      setTooltip(this.statusEl, t(`details.status.${st.kind}`));
      this.statusEl.setAttr('aria-label', t(`details.status.${st.kind}`));
    }

    if (this.node.path.includes('/')) {
      el.createDiv({ cls: 'gdrive-fod-details-path', text: this.node.path.split('/').slice(0, -1).join(' / ') });
    }

    if (st.kind === 'syncing') {
      const prog = st.progress;
      const bar = el.createEl('progress', { cls: 'gdrive-fod-details-progress' });
      if (prog && prog.total > 0) {
        bar.max = prog.total;
        bar.value = prog.done;
        el.createDiv({ cls: 'gdrive-fod-details-count', text: t('details.progress', { done: prog.done, total: prog.total }) });
      }
    }

    if (st.failed.length > 0) {
      const box = el.createDiv({ cls: 'gdrive-fod-details-failed' });
      box.createDiv({ text: t('details.failed', { count: st.failed.length }) });
      const list = box.createEl('ul');
      for (const p of st.failed.slice(0, 5)) list.createEl('li', { text: p.split('/').pop() ?? p });
      if (st.failed.length > 5) list.createEl('li', { text: t('details.failedMore', { count: st.failed.length - 5 }) });
    }

    const actions = el.createDiv({ cls: 'gdrive-fod-details-actions' });
    const button = (label: string, cls: string, onClick: () => void) => {
      const b = actions.createEl('button', { text: label, cls });
      b.onclick = onClick;
    };
    if (st.kind === 'syncing') {
      button(t('details.cancel'), '', () => this.ctl.cancel(this.node));
    } else if (st.kind === 'local') {
      if (this.ctl.canUpload(this.node)) button(t('details.upload'), 'mod-cta', () => this.ctl.upload(this.node));
      el.createDiv({
        cls: 'gdrive-fod-details-hint',
        text: this.ctl.canUpload(this.node) ? t('details.localHint') : t('details.localParentHint'),
      });
    } else if (st.kind === 'offline' && st.failed.length === 0) {
      // A single action: synced → free up, otherwise → sync.
      button(t('details.freeUp'), '', () => this.ctl.freeUp(this.node));
      el.createDiv({ cls: 'gdrive-fod-details-hint', text: t('details.freeUpHint') });
    } else {
      button(st.failed.length > 0 ? t('details.retry') : t('details.makeOffline'), 'mod-cta', () => this.ctl.makeOffline(this.node));
      el.createDiv({
        cls: 'gdrive-fod-details-hint',
        text: st.kind === 'partial' ? t('details.partialHint') : t('details.makeOfflineHint'),
      });
    }

    // Footer: open in the drive, discreet centered button, separated from the actions.
    if (this.node.localOnly) return;
    const footer = el.createDiv({ cls: 'gdrive-fod-details-footer' });
    const open = footer.createEl('button', { cls: 'gdrive-fod-details-drive', text: t('details.openInDrive') });
    open.onclick = () => window.open(`https://drive.google.com/open?id=${encodeURIComponent(this.node.id)}`, '_blank');
  }
}
