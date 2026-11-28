/**
 * Password recovery: telling a valid recovery link (Supabase turns it into a short-lived session) from a dead one.
 * Kept free of the Supabase client so it can be tested; src/lib/runtime.ts wires the real signals.
 */

export type LinkHint = 'recovery' | 'error' | null;

const MARK_KEY = 'acnevision.recovery';

/** Reads what the link itself says. Must run before Supabase cleans the URL. PKCE links (`?code=`) carry no hint. */
export function readLinkHint(hash: string, search: string): LinkHint {
  const params = new URLSearchParams(`${hash.replace(/^#/, '')}&${search.replace(/^\?/, '')}`);
  if (params.has('error') || params.has('error_code')) return 'error'; // for example otp_expired
  return params.get('type') === 'recovery' ? 'recovery' : null;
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
  /** Settles once the auth client has finished reading the link (and so has emitted any recovery event). */
  ready(): Promise<unknown>;
}

/** 'ready' when a recovery session exists, 'invalid' for a missing, used, or expired link. Never throws. */
export function resolveRecovery(signals: RecoverySignals, timeoutMs = 5000): Promise<'ready' | 'invalid'> {
  if (signals.hint === 'error') return Promise.resolve('invalid');
  if (signals.marked()) return Promise.resolve('ready');
  return new Promise((resolve) => {
    let settled = false;
    let off = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: 'ready' | 'invalid') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      off();
      resolve(result);
    };
    off = signals.onRecovery(() => finish('ready'));
    timer = setTimeout(() => finish('invalid'), timeoutMs); // safety net if the auth client never settles
    // Once the client has read the link, any recovery event has already fired: no event means no recovery session.
    signals.ready().then(() => finish(signals.marked() ? 'ready' : 'invalid'), () => finish('invalid'));
  });
}
