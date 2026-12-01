import type { Me } from '../shared/types/api';

export type AccessRole = 'guest' | 'user' | 'admin';

export interface RoleCapabilities {
  canScanAndViewResult: boolean;
  canSaveToHistory: boolean;
  canViewProgressAndCompare: boolean;
  chatAccess: 'limited' | 'full';
  canManageAccountAndData: boolean;
  canAccessAdminPanel: boolean;
}

/** Maximum AI consultation messages allowed per visitor session in Guest (Tamu) mode. */
export const GUEST_CHAT_LIMIT = 3;
const GUEST_CHAT_KEY = 'acv.guestChatCount';

export const ROLE_MATRIX: Record<AccessRole, RoleCapabilities> = {
  guest: {
    canScanAndViewResult: true,
    canSaveToHistory: false,
    canViewProgressAndCompare: false,
    chatAccess: 'limited',
    canManageAccountAndData: false,
    canAccessAdminPanel: false,
  },
  user: {
    canScanAndViewResult: true,
    canSaveToHistory: true,
    canViewProgressAndCompare: true,
    chatAccess: 'full',
    canManageAccountAndData: true,
    canAccessAdminPanel: false,
  },
  admin: {
    canScanAndViewResult: true,
    canSaveToHistory: true,
    canViewProgressAndCompare: true,
    chatAccess: 'full',
    canManageAccountAndData: true,
    canAccessAdminPanel: true,
  },
};

export function resolveAccessRole(user: Pick<Me, 'role'> | null | undefined): AccessRole {
  if (!user) return 'guest';
  return user.role === 'admin' ? 'admin' : 'user';
}

export function getCapabilitiesForUser(user: Pick<Me, 'role'> | null | undefined): RoleCapabilities {
  return ROLE_MATRIX[resolveAccessRole(user)];
}

type CounterStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStore(): CounterStore | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function readGuestChatCount(store: CounterStore | null = defaultStore()): number {
  try {
    const raw = store?.getItem(GUEST_CHAT_KEY);
    if (!raw) return 0;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, GUEST_CHAT_LIMIT) : 0;
  } catch {
    return 0;
  }
}

export function incrementGuestChatCount(store: CounterStore | null = defaultStore()): number {
  const next = Math.min(GUEST_CHAT_LIMIT, readGuestChatCount(store) + 1);
  try {
    store?.setItem(GUEST_CHAT_KEY, String(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function remainingGuestChatMessages(store: CounterStore | null = defaultStore()): number {
  return Math.max(0, GUEST_CHAT_LIMIT - readGuestChatCount(store));
}
