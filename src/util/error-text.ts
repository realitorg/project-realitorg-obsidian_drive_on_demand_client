import { t } from '../i18n';

/** Erreur lisible pour l'utilisateur : « non connecté » en clair, sans le préfixe « Error: ». */
export function errorText(e: unknown): string {
  const s = String(e);
  if (s.includes('NEED_INTERACTIVE_AUTH')) return t('main.notConnectedFirst');
  return e instanceof Error ? e.message : s;
}
