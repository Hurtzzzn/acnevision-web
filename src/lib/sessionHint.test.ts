import { describe, expect, it } from 'vitest';
import { likelySignedIn } from './sessionHint';

describe('likelySignedIn (what the landing page paints first)', () => {
  it('is false for a first-time visitor, so the landing page is painted at once with no spinner', () => {
    expect(likelySignedIn([], false)).toBe(false);
    expect(likelySignedIn(['theme', 'acnevision-mesh'], false)).toBe(false);
  });

  it('is true when Supabase saved a session in this browser', () => {
    expect(likelySignedIn(['sb-abcdefghij-auth-token'], false)).toBe(true);
    expect(likelySignedIn(['other', 'sb-xyz-auth-token'], false)).toBe(true);
  });

  it('does not count the sign-in code verifier or look-alike keys as a session', () => {
    expect(likelySignedIn(['sb-abcdefghij-auth-token-code-verifier'], false)).toBe(false);
    expect(likelySignedIn(['xsb-abc-auth-token'], false)).toBe(false);
    expect(likelySignedIn(['sb--auth-token'], false)).toBe(false);
  });

  it('is true for the offline mock backend when a mock user is signed in', () => {
    expect(likelySignedIn([], true)).toBe(true);
  });
});
