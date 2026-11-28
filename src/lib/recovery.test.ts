import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearRecovery, isRecoveryMarked, markRecovery, readLinkHint, resolveRecovery, type RecoverySignals } from './recovery';

describe('readLinkHint', () => {
  it('recognises a recovery link', () => {
    expect(readLinkHint('#access_token=abc&refresh_token=def&type=recovery', '')).toBe('recovery');
  });
  it('recognises an error link (expired or used)', () => {
    expect(readLinkHint('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid', '')).toBe('error');
    expect(readLinkHint('', '?error=access_denied')).toBe('error');
  });
  it('gives no hint for a plain visit or a code link', () => {
    expect(readLinkHint('', '')).toBeNull();
    expect(readLinkHint('', '?code=xyz')).toBeNull();
    expect(readLinkHint('#type=signup', '')).toBeNull();
  });
});

describe('recovery mark', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  it('is remembered and cleared', () => {
    expect(isRecoveryMarked()).toBe(false);
    markRecovery();
    expect(isRecoveryMarked()).toBe(true);
    clearRecovery();
    expect(isRecoveryMarked()).toBe(false);
  });
  it('does not throw when storage is unavailable', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } });
    expect(() => markRecovery()).not.toThrow();
    expect(isRecoveryMarked()).toBe(false);
    expect(() => clearRecovery()).not.toThrow();
  });
});

function signals(over: Partial<RecoverySignals> & { fire?: (cb: () => void) => void } = {}): RecoverySignals {
  return {
    hint: 'recovery',
    marked: () => false,
    onRecovery: (cb) => { over.fire?.(cb); return () => {}; },
    ready: () => Promise.resolve(),
    ...over,
  };
}

describe('resolveRecovery', () => {
  it('is invalid at once when the link carried an error', async () => {
    await expect(resolveRecovery(signals({ hint: 'error' }))).resolves.toBe('invalid');
  });

  it('is ready when the recovery event was already seen', async () => {
    await expect(resolveRecovery(signals({ marked: () => true }))).resolves.toBe('ready');
  });

  it('is ready when the recovery event arrives', async () => {
    await expect(resolveRecovery(signals({ ready: () => new Promise(() => {}), fire: (cb) => queueMicrotask(cb) }))).resolves.toBe('ready');
  });

  it('is ready when the client settles after having marked the event', async () => {
    let marked = false;
    await expect(resolveRecovery(signals({ marked: () => marked, ready: async () => { marked = true; } }))).resolves.toBe('ready');
  });

  it('is invalid when the client has read the link and there was no recovery (missing, used or expired link)', async () => {
    await expect(resolveRecovery(signals({ hint: null }))).resolves.toBe('invalid');
    await expect(resolveRecovery(signals())).resolves.toBe('invalid');
  });

  it('is invalid when the client fails', async () => {
    await expect(resolveRecovery(signals({ ready: () => Promise.reject(new Error('boom')) }))).resolves.toBe('invalid');
  });

  it('is invalid when the client never settles', async () => {
    vi.useFakeTimers();
    const result = resolveRecovery(signals({ ready: () => new Promise(() => {}) }), 1000);
    await vi.advanceTimersByTimeAsync(1100);
    await expect(result).resolves.toBe('invalid');
    vi.useRealTimers();
  });

  it('stops listening once it has an answer', async () => {
    const off = vi.fn();
    await resolveRecovery(signals({ onRecovery: () => off }));
    expect(off).toHaveBeenCalledTimes(1);
  });
});
