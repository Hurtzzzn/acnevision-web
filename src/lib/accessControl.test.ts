import { describe, expect, it } from 'vitest';
import {
  GUEST_CHAT_LIMIT,
  getCapabilitiesForUser,
  incrementGuestChatCount,
  readGuestChatCount,
  remainingGuestChatMessages,
  resolveAccessRole,
} from './accessControl';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

describe('Tabel 3.2 Hak Akses Pengguna', () => {
  it('grants guest (Tamu) scan only, limited chat, and locks history/compare/account/admin', () => {
    expect(resolveAccessRole(null)).toBe('guest');
    expect(getCapabilitiesForUser(null)).toEqual({
      canScanAndViewResult: true,
      canSaveToHistory: false,
      canViewProgressAndCompare: false,
      chatAccess: 'limited',
      canManageAccountAndData: false,
      canAccessAdminPanel: false,
    });
  });

  it('grants registered user (Pengguna) full user features while blocking Panel Admin', () => {
    const caps = getCapabilitiesForUser({ role: 'user' });
    expect(caps).toEqual({
      canScanAndViewResult: true,
      canSaveToHistory: true,
      canViewProgressAndCompare: true,
      chatAccess: 'full',
      canManageAccountAndData: true,
      canAccessAdminPanel: false,
    });
  });

  it('grants admin all user features plus Panel Admin', () => {
    const caps = getCapabilitiesForUser({ role: 'admin' });
    expect(caps).toEqual({
      canScanAndViewResult: true,
      canSaveToHistory: true,
      canViewProgressAndCompare: true,
      chatAccess: 'full',
      canManageAccountAndData: true,
      canAccessAdminPanel: true,
    });
  });

  it('tracks limited AI consultation quota for guests cleanly', () => {
    const store = memoryStorage();
    expect(readGuestChatCount(store)).toBe(0);
    expect(remainingGuestChatMessages(store)).toBe(GUEST_CHAT_LIMIT);

    for (let i = 1; i <= GUEST_CHAT_LIMIT; i++) {
      expect(incrementGuestChatCount(store)).toBe(i);
      expect(remainingGuestChatMessages(store)).toBe(GUEST_CHAT_LIMIT - i);
    }

    // Never exceeds GUEST_CHAT_LIMIT
    expect(incrementGuestChatCount(store)).toBe(GUEST_CHAT_LIMIT);
    expect(remainingGuestChatMessages(store)).toBe(0);
  });
});
