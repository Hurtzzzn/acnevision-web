/**
 * Password recovery: telling a valid recovery link (Supabase turns it into a short-lived session) from a dead one.
 * Kept free of the Supabase client so it can be tested; src/lib/runtime.ts wires the real signals.
 *
 * Event order in supabase auth-js (implicit flow): read the hash, fetch the user, clear the hash, save the session,
 * resolve initialization, and only THEN deliver PASSWORD_RECOVERY (a setTimeout(0) scheduled earlier). So "initialization
 * is done" does not mean "the event has arrived", and the decision below must not hang on the event alone.
 */

export type LinkHint =
  | { type: 'recovery' }
  | { type: 'error'; code: string | null } // for example otp_expired: an expired link, or one already used (e-mail scanners do that)
  | null;

/** Why a link was refused: `expired` is the specific otp_expired case, `unknown` is everything else. */
export type InvalidReason = 'expired' | 'unknown';
export type RecoveryResult = { status: 'ready' } | { status: 'invalid'; reason: InvalidReason };

const MARK_KEY = 'acnevision.recovery';

/** How long to wait for a session to appear when the link claims to be a recovery link. */
export const RECOVERY_TIMEOUT_MS = 8000;
/** Extra time for a late event when nothing in the URL or tab says "recovery". */
export const RECOVERY_GRACE_MS = 1000;

/** Reads what the link itself says. Must run before Supabase cleans the URL. PKCE links (`?code=`) carry no hint. */
export function readLinkHint(hash: string, search: string): LinkHint {
  const params = new URLSearchParams(`${hash.replace(/^#/, '')}&${search.replace(/^\?/, '')}`);
  if (params.has('error') || params.has('error_code')) return { type: 'error', code: params.get('error_code') };
  return params.get('type') === 'recovery' ? { type: 'recovery' } : null;
}

/** The recovery event is remembered for this tab, so a reload of the page does not make a good link look dead. */
export function markRecovery(): void {
  try { sessionStorage.setItem(MARK_KEY, '1'); } catch { /* storage unavailable: the event alone still works */ }
}
export function isRecoveryMarked(): boolean {
  try { return sessionStorage.getItem(MARK_KEY) === '1'; } catch { return false; }
}
export function clearRecovery(): void {
  try { sessionStorage.removeItem(MARK_KEY); } catch { /* nothing to clear */ }
}

export interface RecoverySignals {
  hint: LinkHint;
  /** A PASSWORD_RECOVERY event was already seen in this tab. */
  marked(): boolean;
  /** Calls back on a PASSWORD_RECOVERY event; returns the unsubscribe function. */
  onRecovery(callback: () => void): () => void;
  /** Settles once the auth client has finished initialization (reading the link). The recovery event may still be on its way. */
  ready(): Promise<unknown>;
  /** Whether a session exists right now. */
  hasSession(): Promise<boolean>;
}

/**
 * Decides whether the page may show the new-password form. Never throws.
 * - `error` hint in the link: invalid at once (`expired` for otp_expired).
 * - A PASSWORD_RECOVERY event: ready.
 * - Any session while the link says recovery (hint) or this tab saw the recovery event (mark): ready, even before the event.
 * - A session with no sign of recovery is NOT enough: it is an ordinary login.
 * - Otherwise invalid: after `timeoutMs` for a recovery-looking link with no session, after `graceMs` when nothing says recovery.
 */
export function resolveRecovery(
  signals: RecoverySignals,
  { timeoutMs = RECOVERY_TIMEOUT_MS, graceMs = RECOVERY_GRACE_MS }: { timeoutMs?: number; graceMs?: number } = {},
): Promise<RecoveryResult> {
  const { hint } = signals;
  if (hint?.type === 'error') {
    return Promise.resolve({ status: 'invalid', reason: hint.code === 'otp_expired' ? 'expired' : 'unknown' });
  }
  return new Promise((resolve) => {
    let settled = false;
    let off = () => {};
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const finish = (result: RecoveryResult) => {
      if (settled) return;
      settled = true;
      timers.forEach(clearTimeout);
      off();
      resolve(result);
    };
    const invalid: RecoveryResult = { status: 'invalid', reason: 'unknown' };

    off = signals.onRecovery(() => finish({ status: 'ready' }));
    timers.push(setTimeout(() => finish(invalid), timeoutMs)); // safety net: also covers a client that never settles

    signals.ready().then(async () => {
      if (settled) return;
      if (hint?.type === 'recovery' || signals.marked()) {
        // The link (or this tab) says recovery: the session saved from it is enough, no need to wait for the event.
        if (await signals.hasSession().catch(() => false)) finish({ status: 'ready' });
        // No session yet: keep waiting for the event or the timeout.
        return;
      }
      // Nothing says recovery. A late event (PKCE, or the setTimeout(0) one) still gets a short window.
      timers.push(setTimeout(() => finish(invalid), graceMs));
    }, () => finish(invalid));
  });
}
