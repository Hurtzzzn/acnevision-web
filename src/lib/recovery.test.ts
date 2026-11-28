import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearRecovery, isRecoveryMarked, markRecovery, readLinkHint, RECOVERY_GRACE_MS, RECOVERY_TIMEOUT_MS,
  resolveRecovery, type RecoveryResult, type RecoverySignals,
} from './recovery';

describe('readLinkHint', () => {
  it('recognises a recovery link', () => {
    expect(readLinkHint('#access_token=abc&refresh_token=def&type=recovery', '')).toEqual({ type: 'recovery' });
  });
  it('recognises an error link and keeps its code (expired or used)', () => {
    expect(readLinkHint('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid', ''))
      .toEqual({ type: 'error', code: 'otp_expired' });
    expect(readLinkHint('', '?error=access_denied')).toEqual({ type: 'error', code: null });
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
  afterEach(() => vi.unstubAllGlobals());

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

const READY: RecoveryResult = { status: 'ready' };
const INVALID: RecoveryResult = { status: 'invalid', reason: 'unknown' };

/**
 * A stand-in for the real client, in the order auth-js 2.117.2 really behaves: initialization resolves in microtasks, and
 * PASSWORD_RECOVERY is delivered by a setTimeout(0) that was scheduled before that, so it lands AFTER ready().
 */
function fakeClient(opts: {
  hint?: RecoverySignals['hint'];
  session?: boolean;
  /** When the recovery event arrives: after a setTimeout(0), or never. */
  event?: 'late' | 'never';
  marked?: boolean;
} = {}) {
  const { hint = null, session = true, event = 'late' } = opts;
  let marked = opts.marked ?? false;
  const listeners = new Set<() => void>();
  const off = vi.fn();
  if (event === 'late') {
    setTimeout(() => { marked = true; [...listeners].forEach((cb) => cb()); }, 0);
  }
  const signals: RecoverySignals = {
    hint,
    marked: () => marked,
    onRecovery: (cb) => { listeners.add(cb); return () => { off(); listeners.delete(cb); }; },
    ready: () => Promise.resolve(),
    hasSession: () => Promise.resolve(session),
  };
  return { signals, off };
}

describe('resolveRecovery: the real event order (regression)', () => {
  it('accepts a valid hash link whose PASSWORD_RECOVERY arrives via setTimeout(0) after ready()', async () => {
    const { signals } = fakeClient({ hint: { type: 'recovery' }, event: 'late' });
    await expect(resolveRecovery(signals)).resolves.toEqual(READY);
  });

  it('accepts the late event even when the link carried no hint (a PKCE-style link)', async () => {
    const { signals } = fakeClient({ hint: null, session: true, event: 'late' });
    await expect(resolveRecovery(signals)).resolves.toEqual(READY);
  });

  it('does not need the event at all while the link says recovery and a session exists', async () => {
    const { signals } = fakeClient({ hint: { type: 'recovery' }, event: 'never' });
    await expect(resolveRecovery(signals)).resolves.toEqual(READY);
  });

  it('accepts a session in a tab that already saw the recovery event (page reload)', async () => {
    const { signals } = fakeClient({ hint: null, event: 'never', marked: true });
    await expect(resolveRecovery(signals)).resolves.toEqual(READY);
  });
});

describe('resolveRecovery: refusing', () => {
  it('refuses at once, as expired, for otp_expired (a used or expired link)', async () => {
    const { signals } = fakeClient({ hint: { type: 'error', code: 'otp_expired' } });
    await expect(resolveRecovery(signals)).resolves.toEqual({ status: 'invalid', reason: 'expired' });
  });

  it('refuses at once, as unknown, for any other error in the link', async () => {
    await expect(resolveRecovery(fakeClient({ hint: { type: 'error', code: 'access_denied' } }).signals))
      .resolves.toEqual(INVALID);
    await expect(resolveRecovery(fakeClient({ hint: { type: 'error', code: null } }).signals)).resolves.toEqual(INVALID);
  });

  it('is invalid when the client fails', async () => {
    const { signals } = fakeClient({ hint: { type: 'recovery' }, event: 'never' });
    await expect(resolveRecovery({ ...signals, ready: () => Promise.reject(new Error('boom')) })).resolves.toEqual(INVALID);
  });

  it('stops listening once it has an answer', async () => {
    const { signals, off } = fakeClient({ hint: { type: 'recovery' }, event: 'never' });
    await resolveRecovery(signals);
    expect(off).toHaveBeenCalledTimes(1);
  });
});

describe('resolveRecovery: waiting', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const state = async (p: Promise<RecoveryResult>) => Promise.race([p, Promise.resolve('pending' as const)]);

  it('keeps the documented limits: about 8 seconds, and a short grace', () => {
    expect(RECOVERY_TIMEOUT_MS).toBe(8000);
    expect(RECOVERY_GRACE_MS).toBeLessThanOrEqual(1500);
  });

  it('rejects an ordinary session with no sign of recovery, after only the short grace', async () => {
    const { signals } = fakeClient({ hint: null, session: true, event: 'never', marked: false });
    const result = resolveRecovery(signals);
    await vi.advanceTimersByTimeAsync(RECOVERY_GRACE_MS - 50);
    expect(await state(result)).toBe('pending');
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toEqual(INVALID);
  });

  it('waits the full limit for a recovery-looking link with no session, then refuses', async () => {
    const { signals } = fakeClient({ hint: { type: 'recovery' }, session: false, event: 'never' });
    const result = resolveRecovery(signals);
    await vi.advanceTimersByTimeAsync(RECOVERY_TIMEOUT_MS - 100);
    expect(await state(result)).toBe('pending');
    await vi.advanceTimersByTimeAsync(200);
    await expect(result).resolves.toEqual(INVALID);
  });

  it('accepts the event if it turns up while still waiting for a session', async () => {
    const { signals } = fakeClient({ hint: { type: 'recovery' }, session: false, event: 'late' });
    await expect(Promise.all([resolveRecovery(signals), vi.advanceTimersByTimeAsync(10)]).then(([r]) => r)).resolves.toEqual(READY);
  });

  it('refuses after the limit when the client never settles', async () => {
    const { signals } = fakeClient({ hint: { type: 'recovery' }, event: 'never' });
    const result = resolveRecovery({ ...signals, ready: () => new Promise(() => {}) }, { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(result).resolves.toEqual(INVALID);
  });
});
