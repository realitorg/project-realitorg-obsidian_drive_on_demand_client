import { App, Modal } from 'obsidian';
import { t } from '../i18n';

/** Small confirmation modal (yes/no). Preferred over window.confirm, which is
 *  unreliable on mobile (iOS/Capacitor) — the main target of this plugin. Resolves `true`
 *  if the user confirms, `false` otherwise (cancel or close). */
export function confirmModal(app: App, message: string, confirmLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    let decided = false;
    const modal = new Modal(app);
    modal.contentEl.createEl('p', { text: message });
    const footer = modal.contentEl.createDiv({ cls: 'gdrive-fod-picker-footer' });
    const yes = footer.createEl('button', { text: confirmLabel, cls: 'mod-warning' });
    yes.onclick = () => { decided = true; resolve(true); modal.close(); };
    const no = footer.createEl('button', { text: t('picker.cancel') });
    no.onclick = () => { decided = true; resolve(false); modal.close(); };
    modal.onClose = () => { if (!decided) resolve(false); };
    modal.open();
  });
}
