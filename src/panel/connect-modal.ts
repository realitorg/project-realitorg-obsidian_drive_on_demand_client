import { App, Modal } from 'obsidian';
import { t } from '../i18n';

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
    this.modalEl.addClass('gdrive-fod-connect');
    this.titleEl.setText(t('connect.title'));
    const steps = this.contentEl.createEl('ol', { cls: 'gdrive-fod-connect-steps' });
    steps.createEl('li', { text: t('connect.step1') });
    steps.createEl('li', { text: t('connect.step2') });
    steps.createEl('li', { text: t('connect.step3') });

    const pasteBtn = this.contentEl.createEl('button', { text: t('connect.paste'), cls: 'mod-cta gdrive-fod-connect-paste' });
    pasteBtn.onclick = () => void this.pasteFromClipboard();

    this.input = this.contentEl.createEl('input', {
      type: 'text',
      cls: 'gdrive-fod-connect-input',
      attr: { placeholder: t('connect.placeholder'), autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' },
    });
    this.errorEl = this.contentEl.createDiv({ cls: 'gdrive-fod-connect-error' });

    const footer = this.contentEl.createDiv({ cls: 'gdrive-fod-connect-footer' });
    const okBtn = footer.createEl('button', { text: t('connect.confirm') });
    okBtn.onclick = () => void this.trySubmit(this.input.value);
    const againBtn = footer.createEl('button', { text: t('connect.reopen') });
    againBtn.onclick = () => this.reopenBrowser();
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
