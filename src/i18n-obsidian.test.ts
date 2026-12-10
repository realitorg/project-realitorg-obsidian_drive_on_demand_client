import { describe, it, expect, vi } from 'vitest';

vi.mock('obsidian', () => ({ getLanguage: () => 'fr' }));

describe('detectLang inside Obsidian', () => {
  it('follows the language given by getLanguage', async () => {
    const { detectLang } = await import('./i18n');
    expect(detectLang()).toBe('fr');
  });
});
