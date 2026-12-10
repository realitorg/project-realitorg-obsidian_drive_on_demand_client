import { describe, it, expect } from 'vitest';
import { utf8ToBase64, base64ToUtf8 } from './base64';

describe('base64 UTF-8', () => {
  it("produit exactement l'encodage legacy (escape/unescape)", () => {
    for (const s of ['', 'abc', 'é€😀 accentué', '1//0gX-token_ÿ']) {
      const legacy = btoa(unescape(encodeURIComponent(s)));
      expect(utf8ToBase64(s)).toBe(legacy);
      expect(base64ToUtf8(legacy)).toBe(s);
    }
  });
});
