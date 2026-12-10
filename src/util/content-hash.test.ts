import { describe, it, expect } from 'vitest';
import { hashContent } from './content-hash';

describe('hashContent', () => {
  it('same content → same hash, different content → different hash', () => {
    expect(hashContent('abc')).toBe(hashContent('abc'));
    expect(hashContent('abc')).not.toBe(hashContent('abd'));
    expect(hashContent('abc')).not.toBe(hashContent('abc ')); // different length
  });
});
