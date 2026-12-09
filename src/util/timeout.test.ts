import { describe, it, expect, vi } from 'vitest';
import { withTimeout } from './timeout';

describe('withTimeout', () => {
  it('rejette une promesse qui ne se règle jamais', async () => {
    vi.useFakeTimers();
    const p = withTimeout(new Promise<never>(() => {}), 1000, 'GET x');
    vi.advanceTimersByTime(1000);
    await expect(p).rejects.toThrow('délai dépassé');
    vi.useRealTimers();
  });

  it('laisse passer une promesse réglée à temps', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000, 'GET x')).resolves.toBe(42);
  });
});
