import { create } from 'zustand';

export interface LoginPrompt { message: string; redirectTo: string }
export interface Toast { id: number; text: string; kind: 'success' | 'error' }

interface UiState {
  loginPrompt: LoginPrompt | null;
  toasts: Toast[];
  openLoginPrompt: (p: LoginPrompt) => void;
  closeLoginPrompt: () => void;
  toast: (text: string, kind?: Toast['kind']) => void;
}

let nextId = 1;
const TOAST_MS = 3500;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export const useUi = create<UiState>((set, get) => ({
  loginPrompt: null,
  toasts: [],
  openLoginPrompt: (loginPrompt) => set({ loginPrompt }),
  closeLoginPrompt: () => set({ loginPrompt: null }),
  toast: (text, kind = 'success') => {
    // The same message already on screen: keep that entry and restart its timer instead of stacking a copy.
    const existing = get().toasts.find((t) => t.text === text && t.kind === kind);
    const id = existing ? existing.id : nextId++;
    if (!existing) set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, TOAST_MS));
  },
}));
