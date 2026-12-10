import { t } from '../i18n';

/** User-readable error: "not connected" in plain text, without the "Error: " prefix. */
export function errorText(e: unknown): string {
  const s = String(e);
  if (s.includes('NEED_INTERACTIVE_AUTH')) return t('main.notConnectedFirst');
  return e instanceof Error ? e.message : s;
}
