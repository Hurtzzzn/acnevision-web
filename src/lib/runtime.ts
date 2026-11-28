import { createClient } from '@supabase/supabase-js';
import { createApiClient, createMockBackend, type AcneApi } from '@acnevision/shared';
import { reportApiError } from './apiErrors';
import { isRecoveryMarked, markRecovery, readLinkHint, type RecoverySignals } from './recovery';

const env = import.meta.env;

export const USE_MOCK = env.VITE_USE_MOCK === 'true';

/** Offline backend + auth (only when VITE_USE_MOCK=true). */
export const mock = USE_MOCK ? createMockBackend() : null;

export const supabase =
  !USE_MOCK && env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY
    ? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY)
    : null;

export const api: AcneApi = mock
  ? mock.api
  : createApiClient({
      baseURL: env.VITE_API_BASE_URL ?? 'http://localhost:8000/api/v1',
      getToken: async () => (await supabase?.auth.getSession())?.data.session?.access_token ?? null,
      onError: reportApiError,
    });

// Password recovery. The link's hint is read now, before Supabase cleans the URL. The listener is added right here, in the
// same tick the client is created, because Supabase emits PASSWORD_RECOVERY once while it reads the link and never again.
const linkHint = typeof window === 'undefined' ? null : readLinkHint(window.location.hash, window.location.search);
// A recovery link marks the tab at once (not only when the event arrives, which is later), so the auth store never
// mistakes the recovery session for an ordinary login. Without a session behind it the mark does nothing.
if (supabase && linkHint?.type === 'recovery') markRecovery();
supabase?.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') markRecovery(); });

export const recoverySignals: RecoverySignals | null = supabase
  ? {
    hint: linkHint,
    marked: isRecoveryMarked,
    onRecovery: (callback) => {
      const { data } = supabase.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') callback(); });
      return () => data.subscription.unsubscribe();
    },
    // Resolves once initialization (reading the link) is done. The recovery event is delivered a tick later.
    ready: () => supabase.auth.getSession(),
    hasSession: async () => !!(await supabase.auth.getSession()).data.session,
  }
  : null;
