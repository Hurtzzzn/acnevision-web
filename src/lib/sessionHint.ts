/**
 * Supabase keeps a signed-in session in localStorage under `sb-<project>-auth-token` (also `...-auth-token-code-verifier`, which is
 * not a session). Reading the key names is instant, unlike `getSession()`, so the landing page can tell a first-time visitor from a
 * returning user without waiting. It is a hint for what to paint first, never an access check: the API decides who may do what.
 */
const SESSION_KEY = /^sb-.+-auth-token$/;

/**
 * Whether the visitor may be signed in: a saved Supabase session, or (offline mock backend only) a mock user. Only these visitors
 * wait behind a spinner on `/`; everyone else gets the landing page right away.
 */
export function likelySignedIn(storageKeys: readonly string[], mockUser: boolean): boolean {
  return mockUser || storageKeys.some((k) => SESSION_KEY.test(k));
}
