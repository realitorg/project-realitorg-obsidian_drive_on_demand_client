import { describe, it, expect } from 'vitest';
import { conflictName, defaultConflictLabel, parseConflictCopy } from './conflict-name';

describe('conflictName', () => {
  it('inserts "(conflit label)" before the extension', () => {
    expect(conflictName('a/b/note.md', '2026-07-21')).toBe('a/b/note (conflit 2026-07-21).md');
    expect(conflictName('note.md', 'X')).toBe('note (conflit X).md');
    expect(conflictName('dir/sansext', 'X')).toBe('dir/sansext (conflit X)');
  });
});

describe('defaultConflictLabel', () => {
  it('formats as filesafe, second resolution, without ":" or "T"', () => {
    expect(defaultConflictLabel(new Date('2026-07-21T14:30:05.000Z'))).toBe('2026-07-21_14-30-05');
  });
});

describe('parseConflictCopy', () => {
  it('finds the original note', () => {
    expect(parseConflictCopy('dir/note (conflit 2026-07-21_14-30-05).md')).toEqual({ original: 'dir/note.md', label: '2026-07-21_14-30-05' });
    expect(parseConflictCopy('note (conflit L)')).toEqual({ original: 'note', label: 'L' });
  });
  it('round trip with conflictName', () => {
    expect(parseConflictCopy(conflictName('a/b c.md', 'X'))?.original).toBe('a/b c.md');
  });
  it('ordinary file: null', () => {
    expect(parseConflictCopy('dir/note.md')).toBeNull();
    expect(parseConflictCopy('dir/(conflit X).md')).toBeNull();
  });
});
