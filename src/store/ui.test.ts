import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUi } from './ui';

beforeEach(() => {
  vi.useFakeTimers();
  useUi.setState({ toasts: [] });
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});

describe('toast', () => {
  it('shows one entry for the same text and kind, however often it is raised', () => {
    const { toast } = useUi.getState();
    toast('Grad-CAM belum tersedia', 'error');
    toast('Grad-CAM belum tersedia', 'error');
    toast('Grad-CAM belum tersedia', 'error');
    expect(useUi.getState().toasts).toHaveLength(1);
  });

  it('restarts the timer of the visible entry instead of adding a new one', () => {
    const { toast } = useUi.getState();
    toast('Riwayat dihapus');
    vi.advanceTimersByTime(3000);
    toast('Riwayat dihapus'); // 500 ms before the first timer would have fired
    vi.advanceTimersByTime(3000); // the first timer's moment has long passed
    expect(useUi.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(600);
    expect(useUi.getState().toasts).toHaveLength(0);
  });

  it('keeps different texts, and the same text with another kind, as separate entries', () => {
    const { toast } = useUi.getState();
    toast('Tersimpan');
    toast('Gagal menyimpan', 'error');
    toast('Tersimpan', 'error');
    expect(useUi.getState().toasts.map((t) => `${t.kind}:${t.text}`)).toEqual(['success:Tersimpan', 'error:Gagal menyimpan', 'error:Tersimpan']);
  });

  it('removes an entry after its time, and shows the text again as a fresh entry afterwards', () => {
    const { toast } = useUi.getState();
    toast('Tersimpan');
    vi.advanceTimersByTime(3600);
    expect(useUi.getState().toasts).toHaveLength(0);
    toast('Tersimpan');
    expect(useUi.getState().toasts).toHaveLength(1);
  });
});
