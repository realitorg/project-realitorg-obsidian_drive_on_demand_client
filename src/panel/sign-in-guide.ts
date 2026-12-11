import { App, Modal, setIcon } from 'obsidian';
import { t } from '../i18n';

const STEPS: Array<{ icon: string; title: string; body: string; warn?: boolean }> = [
  { icon: 'log-in', title: 'guide.step1Title', body: 'guide.step1Body' },
  { icon: 'shield-alert', title: 'guide.step2Title', body: 'guide.step2Body', warn: true },
  { icon: 'link', title: 'guide.step3Title', body: 'guide.step3Body' },
  { icon: 'clipboard-paste', title: 'guide.step4Title', body: 'guide.step4Body' },
];

/** The sign-in steps, shown in the settings before the user taps "Connect". */
export function renderSignInSteps(parent: HTMLElement): void {
  const list = parent.createEl('ol', { cls: 'dod-guide' });
  STEPS.forEach((step, i) => {
    const item = list.createEl('li', { cls: step.warn ? 'dod-guide-step is-warning' : 'dod-guide-step' });
    const badge = item.createDiv({ cls: 'dod-guide-badge' });
    badge.createSpan({ text: String(i + 1), cls: 'dod-guide-number' });
    setIcon(item.createDiv({ cls: 'dod-guide-icon' }), step.icon);
    const text = item.createDiv({ cls: 'dod-guide-text' });
    text.createDiv({ text: t(step.title), cls: 'dod-guide-title' });
    text.createDiv({ text: t(step.body), cls: 'dod-guide-body' });
  });
}

const WHY = ['why.scope', 'why.restricted', 'why.cap', 'why.audit', 'why.noServer', 'why.paste', 'why.privacy', 'why.selfHosted'];

/** "Learn more": why sign-in works this way, in a few facts. */
export class WhySignInModal extends Modal {
  constructor(app: App) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('dod-why');
    this.titleEl.setText(t('why.title'));
    const list = this.contentEl.createEl('ul', { cls: 'dod-why-list' });
    for (const key of WHY) list.createEl('li', { text: t(key) });
    const revoke = this.contentEl.createEl('a', {
      text: t('why.revokeLink'),
      href: 'https://myaccount.google.com/permissions',
      cls: 'dod-why-link',
    });
    revoke.setAttr('target', '_blank');
    const footer = this.contentEl.createDiv({ cls: 'gdrive-fod-picker-footer' });
    footer.createEl('button', { text: t('why.close'), cls: 'mod-cta' }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
