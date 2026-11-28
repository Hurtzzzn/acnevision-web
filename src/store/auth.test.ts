import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, COPY, type Me } from '@acnevision/shared';

const h = vi.hoisted(() => ({
  signIn: vi.fn(),
  signOut: vi.fn(),
  getSession: vi.fn(),
  getMe: vi.fn(),
  resetScan: vi.fn(),
  updateUser: vi.fn(),
  resetForEmail: vi.fn(),
  onAuth: vi.fn(),
}));

vi.mock('../lib/runtime', () => ({
  mock: null,
  supabase: {
    auth: {
      signInWithPassword: h.signIn, signOut: h.signOut, getSession: h.getSession, onAuthStateChange: h.onAuth,
      updateUser: h.updateUser, resetPasswordForEmail: h.resetForEmail,
    },
  },
  api: { getMe: h.getMe },
}));
vi.mock('./scan', () => ({ useScan: { getState: () => ({ reset: h.resetScan }) } }));

import { useAuth } from './auth';
import { reportApiError } from '../lib/apiErrors';

const me: Me = { id: 'u1', email: 'sari@mail.com', full_name: 'Sari', avatar_url: null, role: 'user', status: 'active', created_at: '2026-01-01T00:00:00Z' };
const inactive = () => new ApiRequestError('FORBIDDEN', 'Akun tidak aktif.', 403);
const adminOnly = () => new ApiRequestError('FORBIDDEN', 'Hanya admin yang boleh mengakses.', 403);
const SUSPENDED = COPY.auth.errors.accountSuspended;

beforeEach(() => {
  vi.resetAllMocks();
  h.signOut.mockResolvedValue({ error: null });
  h.signIn.mockResolvedValue({ error: null });
  useAuth.setState({ user: null, ready: false, notice: null });
});

describe('login', () => {
  it('signs the session out and rethrows the original error when getMe fails after a correct password', async () => {
    const original = inactive();
    h.getMe.mockRejectedValue(original);
    await expect(useAuth.getState().login('sari@mail.com', 'secret123')).rejects.toBe(original);
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(useAuth.getState().user).toBeNull();
  });

  it('still rethrows the original error when signing out fails too', async () => {
    const original = new ApiRequestError('NETWORK_ERROR', 'Tidak dapat terhubung ke server.', 0);
    h.getMe.mockRejectedValue(original);
    h.signOut.mockRejectedValue(new Error('signOut broke'));
    await expect(useAuth.getState().login('sari@mail.com', 'secret123')).rejects.toBe(original);
  });

  it('keeps the session when everything works', async () => {
    h.getMe.mockResolvedValue(me);
    await expect(useAuth.getState().login('sari@mail.com', 'secret123')).resolves.toBe(me);
    expect(h.signOut).not.toHaveBeenCalled();
    expect(useAuth.getState().user).toBe(me);
  });

  it('does not call the API or sign out when the password is wrong', async () => {
    h.signIn.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
    await expect(useAuth.getState().login('sari@mail.com', 'nope')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(h.getMe).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
  });
});

describe('a signed-in account that gets deactivated', () => {
  beforeEach(() => useAuth.setState({ user: me }));

  it('is signed out, with the reason left for the login page', () => {
    reportApiError(inactive());
    const s = useAuth.getState();
    expect(s.user).toBeNull();
    expect(s.notice).toBe(SUSPENDED);
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.resetScan).toHaveBeenCalledTimes(1);
  });

  it('is NOT signed out by the 403 for "admins only"', () => {
    reportApiError(adminOnly());
    expect(useAuth.getState().user).toBe(me);
    expect(h.signOut).not.toHaveBeenCalled();
    expect(useAuth.getState().notice).toBeNull();
  });

  it('is not signed out by other failures', () => {
    reportApiError(new ApiRequestError('UNAUTHORIZED', 'Silakan masuk terlebih dahulu.', 401));
    reportApiError(new ApiRequestError('FORBIDDEN', 'Akun tidak aktif.', 500));
    reportApiError(new ApiRequestError('NETWORK_ERROR', 'Tidak dapat terhubung ke server.', 0));
    expect(useAuth.getState().user).toBe(me);
    expect(h.signOut).not.toHaveBeenCalled();
  });
});

describe('when nobody is signed in', () => {
  it('ignores a deactivated-account answer (a login in progress handles its own failure)', () => {
    reportApiError(inactive());
    expect(useAuth.getState().notice).toBeNull();
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('clearNotice removes the notice', () => {
    useAuth.setState({ notice: SUSPENDED });
    useAuth.getState().clearNotice();
    expect(useAuth.getState().notice).toBeNull();
  });
});

describe('init with a saved session of a deactivated account', () => {
  it('ends the session instead of leaving it hanging, and leaves the reason for the login page', async () => {
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } } });
    h.getMe.mockRejectedValue(inactive());
    await useAuth.getState().init();
    const s = useAuth.getState();
    expect(s.user).toBeNull();
    expect(s.ready).toBe(true);
    expect(s.notice).toBe(SUSPENDED);
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });

  it('does not touch the session when getMe fails for another reason', async () => {
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } } });
    h.getMe.mockRejectedValue(new ApiRequestError('NETWORK_ERROR', 'Tidak dapat terhubung ke server.', 0));
    await useAuth.getState().init();
    expect(useAuth.getState().user).toBeNull();
    expect(useAuth.getState().notice).toBeNull();
    expect(h.signOut).not.toHaveBeenCalled();
  });
});

describe('password reset', () => {
  it('sends the e-mailed link to /reset-password', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } });
    h.resetForEmail.mockResolvedValue({ error: null });
    await useAuth.getState().resetPassword('sari@mail.com');
    expect(h.resetForEmail).toHaveBeenCalledWith('sari@mail.com', { redirectTo: 'https://app.example/reset-password' });
    vi.unstubAllGlobals();
  });

  it('updatePassword saves the password, then ends the recovery session', async () => {
    useAuth.setState({ user: me });
    h.updateUser.mockResolvedValue({ error: null });
    await useAuth.getState().updatePassword('password-baru-1');
    expect(h.updateUser).toHaveBeenCalledWith({ password: 'password-baru-1' });
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(useAuth.getState().user).toBeNull();
  });

  it('updatePassword keeps the session when saving fails', async () => {
    h.updateUser.mockResolvedValue({ error: { message: 'boom', status: 500 } });
    await expect(useAuth.getState().updatePassword('password-baru-1')).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('updatePassword tells an expired session apart, and the same-password rejection', async () => {
    h.updateUser.mockResolvedValue({ error: { message: 'Auth session missing!', status: 401 } });
    await expect(useAuth.getState().updatePassword('password-baru-1')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    h.updateUser.mockResolvedValue({ error: { message: 'New password should be different from the old password.', status: 422 } });
    await expect(useAuth.getState().updatePassword('password-baru-1')).rejects.toMatchObject({ code: 'SAME_PASSWORD' });
  });
});

/** A tab storage the store can read the recovery mark from. */
function stubTabStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  return store;
}
const MARK = 'acnevision.recovery';

describe('a recovery session is not an ordinary login', () => {
  let emit: (event: string, session: unknown) => Promise<void>;
  beforeEach(() => {
    h.onAuth.mockImplementation((cb: (e: string, s: unknown) => Promise<void>) => {
      emit = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    h.getMe.mockResolvedValue(me);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('init leaves the user out (no name in the navbar) when the tab is in recovery', async () => {
    stubTabStorage({ [MARK]: '1' });
    h.getSession.mockResolvedValue({ data: { session: { access_token: 'recovery' } } });
    await useAuth.getState().init();
    expect(useAuth.getState().user).toBeNull();
    expect(h.getMe).not.toHaveBeenCalled();
    expect(useAuth.getState().ready).toBe(true);
  });

  it('init still signs an ordinary saved session in', async () => {
    stubTabStorage();
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } } });
    await useAuth.getState().init();
    expect(useAuth.getState().user).toBe(me);
  });

  it('the PASSWORD_RECOVERY event does not make the user a logged-in user', async () => {
    stubTabStorage();
    h.getSession.mockResolvedValue({ data: { session: null } });
    await useAuth.getState().init();
    await emit('PASSWORD_RECOVERY', { access_token: 'recovery' });
    expect(useAuth.getState().user).toBeNull();
    expect(h.getMe).not.toHaveBeenCalled();
  });

  it('later events of the recovery session (refresh, update) do not either, while the tab is marked', async () => {
    stubTabStorage({ [MARK]: '1' });
    h.getSession.mockResolvedValue({ data: { session: null } });
    await useAuth.getState().init();
    await emit('TOKEN_REFRESHED', { access_token: 'recovery' });
    await emit('USER_UPDATED', { access_token: 'recovery' });
    expect(useAuth.getState().user).toBeNull();
    expect(h.getMe).not.toHaveBeenCalled();
  });

  it('ordinary events still set the user when the tab is not in recovery', async () => {
    stubTabStorage();
    h.getSession.mockResolvedValue({ data: { session: null } });
    await useAuth.getState().init();
    await emit('SIGNED_IN', { access_token: 't' });
    expect(useAuth.getState().user).toBe(me);
  });

  it('login clears the mark before signing in, so its sign-in event counts as a real login', async () => {
    const store = stubTabStorage({ [MARK]: '1' });
    let markedAtSignIn: boolean | null = null;
    h.signIn.mockImplementation(async () => { markedAtSignIn = store.has(MARK); return { error: null }; });
    await useAuth.getState().login('sari@mail.com', 'secret123');
    expect(markedAtSignIn).toBe(false);
    expect(useAuth.getState().user).toBe(me);
  });

  it('updatePassword signs out, clears the mark, and leaves no user behind', async () => {
    const store = stubTabStorage({ [MARK]: '1' });
    useAuth.setState({ user: me });
    h.updateUser.mockResolvedValue({ error: null });
    h.signOut.mockImplementation(async () => { expect(store.has(MARK)).toBe(true); return { error: null }; }); // mark stays until the session is gone
    await useAuth.getState().updatePassword('password-baru-1');
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(store.has(MARK)).toBe(false);
    expect(useAuth.getState().user).toBeNull();
  });

  it('logout clears the mark', async () => {
    const store = stubTabStorage({ [MARK]: '1' });
    await useAuth.getState().logout();
    expect(store.has(MARK)).toBe(false);
  });
});
