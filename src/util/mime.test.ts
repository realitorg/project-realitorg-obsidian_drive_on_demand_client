import { describe, it, expect } from 'vitest';
import { guessMimeType } from './mime';

describe('guessMimeType', () => {
  it('recognises common extensions', () => {
    expect(guessMimeType('photo.PNG')).toBe('image/png'); // case-insensitive
    expect(guessMimeType('doc.pdf')).toBe('application/pdf');
    expect(guessMimeType('clip.mp4')).toBe('video/mp4');
  });
  it('falls back to application/octet-stream for an unknown or missing extension', () => {
    expect(guessMimeType('fichier.xyz')).toBe('application/octet-stream');
    expect(guessMimeType('sansextension')).toBe('application/octet-stream');
  });
});
