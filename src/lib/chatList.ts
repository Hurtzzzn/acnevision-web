import { COPY, type ConversationItem, type ConversationScanSummary, type ScanListItem, type Severity } from '@acnevision/shared';

/** Conversation title taken from the first message, shortened at a word boundary. */
export function conversationTitle(text: string, max = 48): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export type DayGroupKey = 'today' | 'yesterday' | 'older';

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Groups conversations by local day (newest first); empty groups are left out. */
export function groupByDay(items: ConversationItem[], now = new Date()): { key: DayGroupKey; items: ConversationItem[] }[] {
  const today = startOfDay(now);
  const day = 24 * 60 * 60 * 1000;
  const groups: Record<DayGroupKey, ConversationItem[]> = { today: [], yesterday: [], older: [] };
  const sorted = [...items].sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at));
  for (const c of sorted) {
    const t = startOfDay(new Date(c.updated_at));
    groups[t >= today ? 'today' : t >= today - day ? 'yesterday' : 'older'].push(c);
  }
  return (['today', 'yesterday', 'older'] as const).filter((k) => groups[k].length).map((key) => ({ key, items: groups[key] }));
}

/** What the analysis chip on the Konsultasi page describes. `saved` is undefined when it is not known. */
export interface ChipContext {
  saved?: boolean;
  /** Formatted date; only set for a saved analysis. */
  date?: string;
  severity: Severity | null;
  total: number;
}

/**
 * First part of the analysis chip. Unsaved analyses are named as such. A saved one shows its date, or a plain fallback when
 * the date is missing. When saving is unknown (older backend) the label makes no claim either way.
 */
export function scanChipTitle(ctx: { saved?: boolean; date?: string }): string {
  const chip = COPY.chat.page.chip;
  if (ctx.saved === false) return chip.unsaved;
  if (ctx.date) return chip.scanOn(ctx.date);
  return ctx.saved ? chip.savedNoDate : chip.unknownSaved;
}

/**
 * Builds the chip context. `scans` is the (partial) list of saved scans and is used for a new chat and as a fallback; for an
 * existing chat the summary from the server decides, so the date does not depend on the scan being among the newest ones.
 * Returns null when there is no analysis, which the page shows as "belum ada analisis".
 */
export function buildChipContext(input: {
  existingChat: boolean;
  scanId: string | null;
  scans: ScanListItem[];
  summary: ConversationScanSummary | null;
  formatDate: (iso: string) => string;
}): ChipContext | null {
  const { existingChat, scanId, scans, summary, formatDate } = input;
  const listed = scanId ? scans.find((s) => s.scan_id === scanId) : undefined;
  if (existingChat && summary) {
    // The saved list only holds saved scans, so being in it proves the scan is saved even when the server did not say.
    const saved = summary.is_saved ?? (listed ? true : undefined);
    const iso = saved ? summary.created_at ?? listed?.created_at : undefined;
    return { saved, date: iso ? formatDate(iso) : undefined, severity: summary.severity, total: summary.total_lesions };
  }
  if (listed) return { saved: true, date: formatDate(listed.created_at), severity: listed.severity, total: listed.total_lesions };
  return null;
}
