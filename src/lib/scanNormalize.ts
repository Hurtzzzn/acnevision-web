import {
  LOW_CONFIDENCE_THRESHOLD,
  SEVERITY_ORDER,
  estimateSeverity,
} from '../shared/constants/classes';
import type {
  AnalyzeResponse,
  Classification,
  DetectResponse,
  DetectedLesion,
  Paginated,
  ScanDetail,
  ScanListItem,
  Severity,
  TrendPoint,
  UserStats,
} from '../shared/types/api';
import { getLocalScanPhoto } from './localScanPhotos';

type AnyRecord = Record<string, unknown>;

function isRecord(v: unknown): v is AnyRecord {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function toInt(v: unknown, fallback = 0): number {
  const n = toNumber(v);
  return n === null ? fallback : Math.max(0, Math.round(n));
}

export function normalizeSeverityValue(v: unknown): Severity | null {
  if (typeof v !== 'string') return null;
  return (SEVERITY_ORDER as readonly string[]).includes(v) ? (v as Severity) : null;
}

export function normalizeLesions(raw: unknown): DetectedLesion[] {
  if (!Array.isArray(raw)) return [];
  const out: DetectedLesion[] = [];
  raw.forEach((item, index) => {
    if (!isRecord(item) || !isRecord(item.bbox)) return;
    const x1 = toNumber(item.bbox.x1) ?? 0;
    const y1 = toNumber(item.bbox.y1) ?? 0;
    const x2 = toNumber(item.bbox.x2) ?? 0;
    const y2 = toNumber(item.bbox.y2) ?? 0;
    const conf = toNumber(item.det_confidence) ?? 0;
    const idx = toInt(item.idx, index);
    out.push({
      idx,
      bbox: { x1, y1, x2, y2 },
      det_confidence: conf,
      label: 'Jerawat',
    });
  });
  return out;
}

export function normalizeDetectResponse(raw: unknown): DetectResponse {
  const r = isRecord(raw) ? raw : {};
  const lesions = normalizeLesions(r.lesions);
  const summaryRaw = isRecord(r.summary) ? r.summary : {};
  const total = toInt(summaryRaw.total_lesions ?? r.total_lesions, lesions.length);
  const severity = normalizeSeverityValue(summaryRaw.severity) ?? (total > 0 ? estimateSeverity(total) : null);

  return {
    ...(r as unknown as DetectResponse),
    detection_id: String(r.detection_id ?? r.id ?? ''),
    lesions,
    summary: {
      total_lesions: total,
      severity,
      severity_is_estimate: true,
    },
  };
}

export function normalizeAnalyzeResponse(raw: unknown): AnalyzeResponse {
  const r = isRecord(raw) ? raw : {};
  const lesions = normalizeLesions(r.lesions);
  const summaryRaw = isRecord(r.summary) ? r.summary : {};
  const total = toInt(summaryRaw.total_lesions ?? r.total_lesions, lesions.length);

  return {
    ...(r as unknown as AnalyzeResponse),
    analysis_id: String(r.analysis_id ?? r.detection_id ?? r.id ?? ''),
    is_guest: false,
    lesions,
    summary: { total_lesions: total },
  };
}

export function normalizeSaveScanResponse(raw: unknown): { scan_id: string; saved_at: string } {
  const r = isRecord(raw) ? raw : {};
  return {
    scan_id: String(r.scan_id ?? r.id ?? ''),
    saved_at: String(r.saved_at ?? r.created_at ?? new Date().toISOString()),
  };
}

export function normalizeScanListItem(raw: unknown): ScanListItem {
  const r = isRecord(raw) ? raw : {};
  const summary = isRecord(r.summary) ? r.summary : {};
  const cls = isRecord(r.classification) ? r.classification : {};
  const lesions = Array.isArray(r.lesions) ? r.lesions : [];

  const scanId = String(r.scan_id ?? r.id ?? '');
  const detectionId = r.detection_id ? String(r.detection_id) : '';
  const total = toInt(r.total_lesions ?? summary.total_lesions, lesions.length);

  const explicitSev =
    normalizeSeverityValue(r.severity) ??
    normalizeSeverityValue(summary.severity) ??
    normalizeSeverityValue(cls.severity);
  const severity = total === 0 ? null : explicitSev ?? estimateSeverity(total);

  const severityConfidence =
    toNumber(r.severity_confidence) ??
    toNumber(summary.severity_confidence) ??
    toNumber(cls.confidence);

  const remoteThumb = typeof r.thumbnail_url === 'string' && r.thumbnail_url ? r.thumbnail_url : null;
  const localPhoto = remoteThumb ? null : getLocalScanPhoto(scanId) ?? (detectionId ? getLocalScanPhoto(detectionId) : null);

  return {
    scan_id: scanId,
    created_at: String(r.created_at ?? new Date().toISOString()),
    thumbnail_url: remoteThumb ?? localPhoto?.thumbUrl ?? null,
    total_lesions: total,
    severity,
    severity_confidence: severityConfidence,
  };
}

export function normalizeScanListResponse(raw: unknown): Paginated<ScanListItem> {
  if (Array.isArray(raw)) {
    const items = raw.map(normalizeScanListItem).filter((item) => item.scan_id !== '');
    return { items, page: 1, page_size: items.length || 10, total: items.length };
  }
  const r = isRecord(raw) ? raw : {};
  const rawItems = Array.isArray(r.items) ? r.items : [];
  const items = rawItems.map(normalizeScanListItem).filter((item) => item.scan_id !== '');
  return {
    items,
    page: toInt(r.page, 1),
    page_size: toInt(r.page_size, 10),
    total: toInt(r.total, items.length),
  };
}

function buildFallbackClassification(
  severity: Severity,
  confidence: number | null,
  lowConf: boolean,
): Classification {
  const conf = confidence ?? 0;
  const rest = Math.max(0, 1 - conf) / Math.max(1, SEVERITY_ORDER.length - 1);
  const probabilities = Object.fromEntries(
    SEVERITY_ORDER.map((lvl) => [lvl, lvl === severity ? conf : rest]),
  ) as Record<Severity, number>;

  return {
    severity,
    confidence: conf,
    probabilities,
    is_low_confidence: lowConf || (confidence !== null && confidence < LOW_CONFIDENCE_THRESHOLD),
    gradcam_png_base64: null,
  };
}

export function normalizeScanDetail(raw: unknown): ScanDetail {
  const r = isRecord(raw) ? raw : {};
  const summary = isRecord(r.summary) ? r.summary : {};
  const lesions = normalizeLesions(r.lesions);
  const scanId = String(r.scan_id ?? r.id ?? '');
  const analysisId = String(r.analysis_id ?? r.detection_id ?? scanId);
  const total = toInt(summary.total_lesions ?? r.total_lesions, lesions.length);

  const rawImage = isRecord(r.image) ? r.image : {};
  const image = {
    width: toInt(rawImage.width ?? r.image_width, 0),
    height: toInt(rawImage.height ?? r.image_height, 0),
  };

  let classification: Classification | null = null;
  if (isRecord(r.classification) && normalizeSeverityValue(r.classification.severity)) {
    const sev = normalizeSeverityValue(r.classification.severity)!;
    const conf = toNumber(r.classification.confidence) ?? 0;
    const rawProbs = isRecord(r.classification.probabilities) ? r.classification.probabilities : {};
    const probabilities = Object.fromEntries(
      SEVERITY_ORDER.map((lvl) => [lvl, toNumber(rawProbs[lvl]) ?? (lvl === sev ? conf : 0)]),
    ) as Record<Severity, number>;
    classification = {
      severity: sev,
      confidence: conf,
      probabilities,
      is_low_confidence: Boolean(r.classification.is_low_confidence),
      gradcam_png_base64:
        typeof r.classification.gradcam_png_base64 === 'string' ? r.classification.gradcam_png_base64 : null,
    };
  } else if (total > 0) {
    const sev = normalizeSeverityValue(summary.severity ?? r.severity);
    if (sev) {
      classification = buildFallbackClassification(
        sev,
        toNumber(summary.severity_confidence ?? r.severity_confidence),
        Boolean(summary.severity_is_low_confidence),
      );
    }
  }

  const remoteImage = typeof r.image_url === 'string' ? r.image_url : '';
  const localPhoto = getLocalScanPhoto(scanId) ?? getLocalScanPhoto(analysisId);
  if (classification) {
    if (!classification.gradcam_png_base64 && localPhoto?.gradcamBase64) {
      classification = { ...classification, gradcam_png_base64: localPhoto.gradcamBase64 };
    }
    if (localPhoto?.probabilities) {
      classification = { ...classification, probabilities: localPhoto.probabilities };
    }
  }

  const modelInfoRaw = isRecord(r.model_info) ? r.model_info : {};
  const detInfo = isRecord(modelInfoRaw.detection) ? modelInfoRaw.detection : {};
  const clsInfo = isRecord(modelInfoRaw.classification) ? modelInfoRaw.classification : {};
  const timingRaw = isRecord(r.timing_ms) ? r.timing_ms : {};

  return {
    scan_id: scanId,
    analysis_id: analysisId,
    is_guest: false,
    image,
    lesions,
    summary: { total_lesions: total },
    classification,
    timing_ms: {
      detection: toInt(timingRaw.detection, 0),
      classification: toInt(timingRaw.classification, 0),
      total: toInt(timingRaw.total, 0),
    },
    model_info: {
      detection: {
        name: String(detInfo.name ?? 'Detector'),
        version: String(detInfo.version ?? r.model_version ?? '-'),
      },
      classification: {
        name: String(clsInfo.name ?? 'Classifier'),
        version: String(clsInfo.version ?? '-'),
      },
    },
    disclaimer: typeof r.disclaimer === 'string' && r.disclaimer
      ? r.disclaimer
      : 'Hasil ini merupakan analisis AI dan bukan diagnosis medis.',
    image_url: remoteImage || localPhoto?.imageUrl || '',
    created_at: String(r.created_at ?? new Date().toISOString()),
    recommendation: typeof r.recommendation === 'string' ? r.recommendation : null,
    conversation_id: typeof r.conversation_id === 'string' ? r.conversation_id : null,
  };
}

export function normalizeTrendResponse(raw: unknown): { points: TrendPoint[] } {
  const r = isRecord(raw) ? raw : {};
  const list = Array.isArray(raw) ? raw : Array.isArray(r.points) ? r.points : [];
  const points: TrendPoint[] = list
    .filter(isRecord)
    .map((p) => {
      const summary = isRecord(p.summary) ? p.summary : {};
      const total = toInt(p.total_lesions ?? summary.total_lesions, 0);
      const sev = normalizeSeverityValue(p.severity ?? summary.severity);
      return {
        created_at: String(p.created_at ?? ''),
        total_lesions: total,
        severity: total === 0 ? null : sev ?? estimateSeverity(total),
      };
    })
    .filter((p) => p.created_at !== '');
  return { points };
}

export function normalizeUserStats(raw: unknown): UserStats {
  const r = isRecord(raw) ? raw : {};
  const totalsRaw = isRecord(r.totals) ? r.totals : {};
  const recentRaw = Array.isArray(r.recent) ? r.recent : [];

  const recent = recentRaw.filter(isRecord).map((item) => {
    const scanId = String(item.scan_id ?? item.id ?? '');
    const summary = isRecord(item.summary) ? item.summary : {};
    const total = toInt(item.total_lesions ?? summary.total_lesions, 0);
    const remoteThumb = typeof item.thumbnail_url === 'string' ? item.thumbnail_url : '';
    const localPhoto = remoteThumb ? null : getLocalScanPhoto(scanId);
    return {
      scan_id: scanId,
      created_at: String(item.created_at ?? ''),
      thumbnail_url: remoteThumb || localPhoto?.thumbUrl || '',
      total_lesions: total,
      severity: total === 0 ? null : normalizeSeverityValue(item.severity ?? summary.severity) ?? estimateSeverity(total),
    };
  });

  return {
    totals: {
      analyses: toInt(totalsRaw.analyses, recent.length),
      total_lesions: toInt(totalsRaw.total_lesions, 0),
      latest_severity: normalizeSeverityValue(totalsRaw.latest_severity),
    },
    recent,
  };
}
