import { describe, it, expect } from 'vitest';
import { friendlyPickerError } from './folder-picker-modal';
import { t } from '../i18n';

// We compare against t() outputs (independent of the language resolved in tests).
describe('friendlyPickerError', () => {
  it('auth problem → "not connected" message (not "offline")', () => {
    expect(friendlyPickerError(new Error('NEED_INTERACTIVE_AUTH'), true)).toBe(t('picker.notConnected'));
  });

  it('network error (ERR_INTERNET_DISCONNECTED) → friendly offline message, never the raw error', () => {
    const msg = friendlyPickerError(new Error('net::ERR_INTERNET_DISCONNECTED'), true);
    expect(msg).toBe(t('picker.offline'));
    expect(msg).not.toContain('ERR_INTERNET_DISCONNECTED');
  });

  it('offline navigator → offline message even if the error is vague', () => {
    expect(friendlyPickerError(new Error('boom'), false)).toBe(t('picker.offline'));
  });

  it('unexpected error while online → generic message with the detail', () => {
    const msg = friendlyPickerError(new Error('Drive children 500'), true);
    expect(msg).toBe(t('picker.error', { error: 'Error: Drive children 500' }));
    expect(msg).toContain('500');
  });
});
