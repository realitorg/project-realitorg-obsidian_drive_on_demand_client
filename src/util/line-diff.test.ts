import { describe, it, expect } from 'vitest';
import { diffLines, changedLineCount } from './line-diff';

describe('diffLines', () => {
  it('lignes communes, ajoutées et retirées', () => {
    const d = diffLines('a\nb\nc', 'a\nx\nc');
    expect(d).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'local', text: 'b' },
      { kind: 'remote', text: 'x' },
      { kind: 'same', text: 'c' },
    ]);
    expect(changedLineCount(d)).toBe(2);
  });

  it('identiques : aucune différence', () => {
    expect(changedLineCount(diffLines('a\nb', 'a\nb'))).toBe(0);
  });
});
