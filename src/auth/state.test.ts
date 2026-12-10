import { describe, it, expect } from 'vitest';
import { genId } from './state';

describe('genId', () => {
  it('produces a non-empty base64url string', () => {
    const id = genId();
    expect(id.length).toBeGreaterThan(20);
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('produces unique values', () => {
    const a = genId();
    const b = genId();
    expect(a).not.toBe(b);
  });

  it('respects the requested size (more bytes => longer)', () => {
    expect(genId(64).length).toBeGreaterThan(genId(16).length);
  });
});
