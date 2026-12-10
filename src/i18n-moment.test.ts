import { describe, it, expect, vi } from 'vitest';

// Obsidian before 1.8.7: no getLanguage, moment's locale is authoritative.
// getLanguage declared absent: vitest refuses access to an undeclared export of the mock.
vi.mock('obsidian', () => ({ getLanguage: undefined, moment: { locale: () => 'fr' } }));

describe('detectLang before getLanguage', () => {
  it('follows the moment locale', async () => {
    const { detectLang } = await import('./i18n');
    expect(detectLang()).toBe('fr');
  });
});
