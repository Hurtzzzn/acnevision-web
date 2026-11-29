import { describe, expect, it } from 'vitest';
import { COPY, type ConversationItem, type ConversationScanSummary, type ScanListItem } from '@acnevision/shared';
import { buildChipContext, conversationTitle, groupByDay, scanChipTitle, type ChipContext } from './chatList';

const item = (id: string, updated_at: string): ConversationItem => ({ conversation_id: id, title: id, scan_id: null, last_message_preview: '', updated_at });

describe('conversationTitle', () => {
  it('keeps short text and collapses whitespace', () => {
    expect(conversationTitle('  Apa arti\n hasilku? ')).toBe('Apa arti hasilku?');
  });
  it('shortens long text at a word boundary', () => {
    const t = conversationTitle('Bagaimana merawat kulit saya sehari-hari supaya jerawat tidak muncul lagi', 30);
    expect(t.endsWith('…')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(31);
  });
});

describe('groupByDay', () => {
  it('groups into today, yesterday and older, skipping empty groups', () => {
    const now = new Date(2026, 9, 15, 14, 0);
    const groups = groupByDay([
      item('a', new Date(2026, 9, 15, 9, 0).toISOString()),
      item('b', new Date(2026, 9, 14, 23, 0).toISOString()),
      item('c', new Date(2026, 9, 1, 8, 0).toISOString()),
    ], now);
    expect(groups.map((g) => g.key)).toEqual(['today', 'yesterday', 'older']);
    expect(groupByDay([item('c', new Date(2026, 9, 1).toISOString())], now).map((g) => g.key)).toEqual(['older']);
  });
});

describe('scanChipTitle', () => {
  it('names a saved analysis by its date', () => {
    expect(scanChipTitle({ saved: true, date: '22 Nov 2026' })).toBe('Analisis 22 Nov 2026');
  });
  it('says "belum disimpan" for an unsaved analysis, even if a date is passed', () => {
    expect(scanChipTitle({ saved: false })).toBe('Analisis belum disimpan');
    expect(scanChipTitle({ saved: false, date: '22 Nov 2026' })).toBe('Analisis belum disimpan');
  });
  it('falls back to "tersimpan" for a saved analysis without a date', () => {
    expect(scanChipTitle({ saved: true })).toBe('Analisis tersimpan');
  });
  it('makes no claim about saving when it is unknown', () => {
    expect(scanChipTitle({})).toBe('Analisis');
    expect(scanChipTitle({})).not.toMatch(/tersimpan|belum disimpan/);
  });
});

describe('buildChipContext', () => {
  const fmt = (iso: string) => `d:${iso.slice(0, 10)}`;
  const listed: ScanListItem = { scan_id: 's1', created_at: '2026-11-22T08:00:00Z', thumbnail_url: null, total_lesions: 10, severity: 'moderate', severity_confidence: 0.9 };
  const base = { existingChat: true, scanId: 's1', scans: [listed], summary: null as ConversationScanSummary | null, formatDate: fmt };
  const sum = (o: Partial<ConversationScanSummary> = {}): ConversationScanSummary => ({ total_lesions: 10, severity: 'moderate', ...o });
  const title = (c: ChipContext | null) => scanChipTitle(c!);

  it('unsaved analysis that is not in the list but has a scan_id: "belum disimpan"', () => {
    const ctx = buildChipContext({ ...base, scans: [], summary: sum({ is_saved: false, created_at: '2026-11-25T08:00:00Z' }) });
    expect(title(ctx)).toBe('Analisis belum disimpan');
    expect(ctx).toMatchObject({ saved: false, total: 10, severity: 'moderate' });
  });
  it('saved analysis that is in the list: its date', () => {
    expect(title(buildChipContext({ ...base, summary: sum({ is_saved: true, created_at: '2026-11-22T08:00:00Z' }) }))).toBe('Analisis d:2026-11-22');
  });
  it('saved analysis outside the newest scans: date from summary.created_at', () => {
    const ctx = buildChipContext({ ...base, scans: [], summary: sum({ is_saved: true, created_at: '2026-08-03T08:00:00Z' }) });
    expect(title(ctx)).toBe('Analisis d:2026-08-03');
  });
  it('saved analysis without any date: "Analisis tersimpan"', () => {
    expect(title(buildChipContext({ ...base, scans: [], summary: sum({ is_saved: true }) }))).toBe('Analisis tersimpan');
  });
  it('is_saved missing (older backend) and not in the list: unknown, never "tersimpan" or "belum disimpan"', () => {
    const ctx = buildChipContext({ ...base, scans: [], summary: sum() });
    expect(ctx?.saved).toBeUndefined();
    expect(title(ctx)).toBe('Analisis');
  });
  it('is_saved missing but the scan is in the saved list: its date, as before', () => {
    expect(title(buildChipContext({ ...base, summary: sum() }))).toBe('Analisis d:2026-11-22');
  });
  it('no analysis: null, which the page shows as "belum ada analisis"', () => {
    expect(buildChipContext({ ...base, scanId: null, scans: [], summary: null })).toBeNull();
    expect(buildChipContext({ ...base, existingChat: false, scanId: null })).toBeNull();
    expect(COPY.chat.page.chip.none).toBe('Belum ada analisis yang dibahas');
  });
  it('new chat uses the picked scan from the list', () => {
    expect(buildChipContext({ ...base, existingChat: false })).toEqual({ saved: true, date: 'd:2026-11-22', severity: 'moderate', total: 10 });
    expect(buildChipContext({ ...base, existingChat: false, scanId: 'other' })).toBeNull();
  });
  it('existing chat with a summary not yet loaded falls back to the list', () => {
    expect(buildChipContext({ ...base, summary: null })).toMatchObject({ saved: true, total: 10 });
  });
  it('keeps severity and lesion count for 1 and 10 lesions, and for none', () => {
    const one = buildChipContext({ ...base, summary: sum({ total_lesions: 1, severity: 'mild', is_saved: false }) });
    expect(one).toMatchObject({ total: 1, severity: 'mild' });
    expect(COPY.chat.page.chip.lesions(one!.total)).toBe('1 jerawat');
    const ten = buildChipContext({ ...base, summary: sum({ total_lesions: 10, is_saved: false }) });
    expect(ten).toMatchObject({ total: 10, severity: 'moderate' });
    expect(COPY.chat.page.chip.lesions(ten!.total)).toBe('10 jerawat');
    expect(buildChipContext({ ...base, summary: sum({ total_lesions: 0, severity: null, is_saved: false }) })).toMatchObject({ total: 0, severity: null });
  });
});
