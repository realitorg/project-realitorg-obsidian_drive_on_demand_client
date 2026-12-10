import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { md5 } from './md5';

const buf = (s: string) => new TextEncoder().encode(s).buffer;

describe('md5', () => {
  it('vecteurs de référence', () => {
    expect(md5(buf(''))).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5(buf('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5(buf('The quick brown fox jumps over the lazy dog'))).toBe('9e107d9d372bb6826bd81d3542a419d6');
  });

  it('identique à node:crypto sur des binaires de toutes tailles', () => {
    for (const n of [55, 56, 63, 64, 65, 1000, 300_000]) {
      const b = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 0xff);
      expect(md5(b.buffer)).toBe(createHash('md5').update(b).digest('hex'));
    }
  });
});
