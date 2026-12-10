import { describe, it, expect, vi } from 'vitest';
import { withTimeout } from './timeout';

describe('withTimeout', () => {
  it('rejects a promise that never settles', async () => {
    vi.useFakeTimers();
    const p = withTimeout(new Promise<never>(() => {}), 1000, 'GET x');
    vi.advanceTimersByTime(1000);
    await expect(p).rejects.toThrow('timed out');
    vi.useRealTimers();
  });

  it('lets through a promise settled in time', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000, 'GET x')).resolves.toBe(42);
  });
});
