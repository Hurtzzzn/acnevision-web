/**
 * Optional local device cache for scan photos when the user explicitly consented to save (`save=1`).
 * Because the backend disables storing facial images on disk for UU PDP privacy (`thumbnail_url: null`),
 * keeping bounded compressed copies in localStorage allows Beranda, Riwayat, Detail, and Compare on the
 * same device to show real scan photos cleanly.
 */
import type { Severity } from '../shared/types/api';

const STORAGE_KEY = 'acv.localScanPhotos.v1';
const MAX_ENTRIES = 12;

export interface LocalScanPhotoEntry {
  userId: string;
  scanId: string;
  analysisId?: string;
  thumbUrl: string;
  imageUrl: string;
  gradcamBase64?: string | null;
  probabilities?: Record<Severity, number> | null;
  savedAt: number;
}

let memoryFallback: LocalScanPhotoEntry[] = [];

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function readAll(): LocalScanPhotoEntry[] {
  if (!hasLocalStorage()) return memoryFallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.scanId === 'string') : [];
  } catch {
    return [];
  }
}

function writeAll(entries: LocalScanPhotoEntry[]): void {
  if (!hasLocalStorage()) {
    memoryFallback = entries.slice(0, MAX_ENTRIES);
    return;
  }
  let trimmed = entries.slice(0, MAX_ENTRIES);
  while (trimmed.length >= 0) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      return;
    } catch {
      // Strip heavy gradcam data on older entries first, then newest if needed, before evicting photos
      if (trimmed.some((x, idx) => idx > 0 && x.gradcamBase64)) {
        trimmed = trimmed.map((x, idx) => (idx > 0 ? { ...x, gradcamBase64: undefined } : x));
        continue;
      }
      if (trimmed.some((x) => x.gradcamBase64)) {
        trimmed = trimmed.map((x) => ({ ...x, gradcamBase64: undefined }));
        continue;
      }
      if (trimmed.length <= 1) {
        try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
        return;
      }
      trimmed = trimmed.slice(0, trimmed.length - 1);
    }
  }
}

export function saveLocalScanPhoto(entry: Omit<LocalScanPhotoEntry, 'savedAt'>): void {
  if (!entry.userId || !entry.scanId || !entry.imageUrl) return;
  const current = readAll().filter(
    (x) => x.scanId !== entry.scanId && (!entry.analysisId || x.analysisId !== entry.analysisId),
  );
  writeAll([{ ...entry, savedAt: Date.now() }, ...current]);
}

export function patchLocalScanGradcam(scanOrAnalysisId: string, gradcamBase64: string): void {
  if (!scanOrAnalysisId || !gradcamBase64) return;
  const current = readAll();
  let changed = false;
  const next = current.map((x) => {
    if (x.scanId === scanOrAnalysisId || x.analysisId === scanOrAnalysisId) {
      changed = true;
      return { ...x, gradcamBase64 };
    }
    return x;
  });
  if (changed) writeAll(next);
}

export function getLocalScanPhoto(
  scanOrAnalysisId: string,
): {
  thumbUrl: string;
  imageUrl: string;
  gradcamBase64: string | null;
  probabilities: Record<Severity, number> | null;
} | null {
  if (!scanOrAnalysisId) return null;
  const match = readAll().find(
    (x) => x.scanId === scanOrAnalysisId || x.analysisId === scanOrAnalysisId,
  );
  return match
    ? {
        thumbUrl: match.thumbUrl,
        imageUrl: match.imageUrl,
        gradcamBase64: match.gradcamBase64 ?? null,
        probabilities: match.probabilities ?? null,
      }
    : null;
}

export function removeLocalScanPhoto(scanOrAnalysisId: string): void {
  if (!scanOrAnalysisId) return;
  const next = readAll().filter(
    (x) => x.scanId !== scanOrAnalysisId && x.analysisId !== scanOrAnalysisId,
  );
  writeAll(next);
}

export function clearLocalScanPhotos(userId?: string): void {
  if (!userId) {
    memoryFallback = [];
    try { if (hasLocalStorage()) localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    return;
  }
  writeAll(readAll().filter((x) => x.userId !== userId));
}
