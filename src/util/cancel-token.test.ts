import { describe, it, expect } from 'vitest';
import { CancelToken, CancelledError, isCancelledError } from './cancel-token';

describe('CancelToken', () => {
  it('throwIfCancelled is a no-op before cancel()', () => {
    const token = new CancelToken();
    expect(() => token.throwIfCancelled()).not.toThrow();
    expect(token.isCancelled).toBe(false);
  });

  it('throwIfCancelled throws CancelledError after cancel()', () => {
    const token = new CancelToken();
    token.cancel();
    expect(token.isCancelled).toBe(true);
    expect(() => token.throwIfCancelled()).toThrow(CancelledError);
  });

  it('isCancelledError identifies a CancelledError and rejects a plain Error', () => {
    expect(isCancelledError(new CancelledError())).toBe(true);
    expect(isCancelledError(new Error('autre'))).toBe(false);
    expect(isCancelledError('not an error')).toBe(false);
  });
});
