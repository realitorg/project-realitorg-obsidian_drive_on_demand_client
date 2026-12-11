import { App, Modal } from 'obsidian';
import { t } from '../i18n';
import { renderSignInSteps, renderWhy } from './sign-in-guide';

/** Second half of the device sign-in: the browser lands on a page that does not load
 *  (http://127.0.0.1…). The user copies that address and pastes it here.
 *  `submit` returns an error message to show, or null on success. */
export class ConnectModal extends Modal {
  private input!: HTMLInputElement;
  private errorEl!: HTMLElement;
  private busy = false;
  private connected = false;

  constructor(
    app: App,
    private submit: (link: string) => Promise<string | null>,
    private reopenBrowser: () => void,
    /** Closed without connecting: the pending sign-in is abandoned. */
    private onDismiss: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('dod-connect-modal');
    this.titleEl.setText(t('connect.title'));
    this.contentEl.createDiv({ text: t('settings.connectIntro'), cls: 'dod-connect-intro' });
    renderSignInSteps(this.contentEl);

    // Step 4, done here: paste the address copied at step 3.
    const action = this.contentEl.createDiv({ cls: 'dod-connect-action' });
    const pasteBtn = action.createEl('button', { text: t('connect.paste'), cls: 'mod-cta' });
    pasteBtn.onclick = () => void this.pasteFromClipboard();
    this.input = action.createEl('input', {
      type: 'text',
      attr: { placeholder: t('connect.placeholder'), autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' },
    });
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void this.trySubmit(this.input.value); });
    this.errorEl = action.createDiv({ cls: 'dod-connect-error' });
    const links = action.createDiv({ cls: 'dod-connect-links' });
    const again = links.createEl('a', { text: t('connect.reopen'), href: '#' });
    again.onclick = (e) => { e.preventDefault(); this.reopenBrowser(); };
    const ok = links.createEl('a', { text: t('connect.confirm'), href: '#' });
    ok.onclick = (e) => { e.preventDefault(); void this.trySubmit(this.input.value); };

    renderWhy(this.contentEl);
  }

  /** Clipboard access needs a user gesture on iOS: only called from the button. */
  private async pasteFromClipboard(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      this.input.value = text;
      await this.trySubmit(text);
    } catch {
      this.showError(t('connect.clipboardDenied'));
      this.input.focus();
    }
  }

  private async trySubmit(text: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.showError('');
    try {
      const err = await this.submit(text.trim());
      if (err) this.showError(err);
      else {
        this.connected = true;
        this.close();
      }
    } finally {
      this.busy = false;
    }
  }

  private showError(msg: string): void {
    this.errorEl.setText(msg);
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.connected) this.onDismiss();
  }
}
