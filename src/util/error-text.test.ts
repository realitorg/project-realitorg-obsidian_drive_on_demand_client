import { describe, it, expect } from 'vitest';
import { errorText } from './error-text';
import { t } from '../i18n';

describe('errorText', () => {
  it('not connected: readable sentence', () => {
    expect(errorText(new Error('NEED_INTERACTIVE_AUTH'))).toBe(t('main.notConnectedFirst'));
  });
  it('other error: message without "Error: "', () => {
    expect(errorText(new Error('Drive readText 500'))).toBe('Drive readText 500');
  });
});
