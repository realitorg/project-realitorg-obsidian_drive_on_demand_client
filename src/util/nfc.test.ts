import { describe, it, expect } from 'vitest';
import { toNfc } from './nfc';

describe('toNfc', () => {
  it('converts an NFD path (macOS) to NFC (Drive) — same appearance, different string', () => {
    const base = '1-1 notes datees personnelles/20190408 phase.md'.replace('datees', 'datées');
    const nfd = base.normalize('NFD'); // forme macOS : e + accent combinant
    const nfc = base.normalize('NFC'); // Drive form: é (U+00E9)
    expect(nfd).not.toBe(nfc); // proof: strings differ before normalisation
    expect(toNfc(nfd)).toBe(nfc);
    expect(toNfc(nfc)).toBe(nfc); // idempotent
  });

  it('a Set of NFC paths recognises an NFD path once normalised', () => {
    const base = 'dossier/fichier é.md';
    const nfc = base.normalize('NFC');
    const nfd = base.normalize('NFD');
    const synced = new Set([nfc]);
    expect(synced.has(nfd)).toBe(false); // the bug
    expect(synced.has(toNfc(nfd))).toBe(true); // the fix
  });

  it('leaves an ASCII path intact', () => {
    expect(toNfc('folder/note.md')).toBe('folder/note.md');
  });
});
