import { describe, expect, it, beforeEach } from 'vitest';
import {
  normalizeAnalyzeResponse,
  normalizeDetectResponse,
  normalizeSaveScanResponse,
  normalizeScanDetail,
  normalizeScanListResponse,
  normalizeTrendResponse,
  normalizeUserStats,
} from './scanNormalize';
import { clearLocalScanPhotos, saveLocalScanPhoto } from './localScanPhotos';

describe('scanNormalize', () => {
  beforeEach(() => {
    clearLocalScanPhotos();
  });

  it('normalizes raw Supabase/FastAPI scan rows in GET /scans into ScanListItem shape', () => {
    const rawFromBackend = {
      items: [
        {
          id: 'scan-abc123',
          user_id: 'user-1',
          detection_id: 'det-999',
          image_width: 640,
          image_height: 480,
          lesions: [{ idx: 0, bbox: { x1: 0.1, y1: 0.2, x2: 0.15, y2: 0.25 }, det_confidence: 0.91 }],
          summary: {
            total_lesions: 1,
            severity: 'mild',
            severity_confidence: 0.87,
          },
          model_version: 'E9-seed42',
          created_at: '2026-12-01T15:05:00Z',
        },
        {
          id: 'scan-empty0',
          user_id: 'user-1',
          detection_id: 'det-000',
          lesions: [],
          summary: { total_lesions: 0, severity: null },
          created_at: '2026-12-01T15:00:00Z',
        },
      ],
      page: 1,
      page_size: 50,
      total: 2,
    };

    const res = normalizeScanListResponse(rawFromBackend);
    expect(res.total).toBe(2);
    expect(res.items[0]).toEqual({
      scan_id: 'scan-abc123',
      created_at: '2026-12-01T15:05:00Z',
      thumbnail_url: null,
      total_lesions: 1,
      severity: 'mild',
      severity_confidence: 0.87,
    });
    expect(res.items[1]).toEqual({
      scan_id: 'scan-empty0',
      created_at: '2026-12-01T15:00:00Z',
      thumbnail_url: null,
      total_lesions: 0,
      severity: null,
      severity_confidence: null,
    });
  });

  it('hydrates local consented scan photos when backend omits thumbnail_url and image_url', () => {
    saveLocalScanPhoto({
      userId: 'user-1',
      scanId: 'scan-local1',
      analysisId: 'det-local1',
      thumbUrl: 'data:image/jpeg;base64,thumb',
      imageUrl: 'data:image/jpeg;base64,full',
      gradcamBase64: 'ZmFrZS1ncmFkY2Ft',
      probabilities: { mild: 0.2, moderate: 0.7, severe: 0.1, very_severe: 0 },
    });

    const listRes = normalizeScanListResponse({
      items: [
        {
          id: 'scan-local1',
          detection_id: 'det-local1',
          summary: { total_lesions: 4, severity: 'mild' },
          created_at: '2026-12-01T15:05:00Z',
        },
      ],
      page: 1,
      page_size: 10,
      total: 1,
    });
    expect(listRes.items[0].thumbnail_url).toBe('data:image/jpeg;base64,thumb');

    const detail = normalizeScanDetail({
      id: 'scan-local1',
      detection_id: 'det-local1',
      image_width: 720,
      image_height: 960,
      lesions: [{ idx: 0, bbox: { x1: 0.2, y1: 0.3, x2: 0.3, y2: 0.4 }, det_confidence: 0.78 }],
      summary: { total_lesions: 1, severity: 'moderate', severity_confidence: 0.82 },
      model_version: 'E9-seed42',
      created_at: '2026-12-01T15:05:00Z',
    });

    expect(detail.scan_id).toBe('scan-local1');
    expect(detail.analysis_id).toBe('det-local1');
    expect(detail.image).toEqual({ width: 720, height: 960 });
    expect(detail.image_url).toBe('data:image/jpeg;base64,full');
    expect(detail.lesions[0].label).toBe('Jerawat');
    expect(detail.classification?.severity).toBe('moderate');
    expect(detail.classification?.confidence).toBe(0.82);
    expect(detail.classification?.gradcam_png_base64).toBe('ZmFrZS1ncmFkY2Ft');
    expect(detail.classification?.probabilities.moderate).toBe(0.7);
  });

  it('normalizes saveScan, detect, analyze, trend, and user stats safely', () => {
    expect(normalizeSaveScanResponse({ id: 'scan-1', created_at: '2026-12-01T10:00:00Z' }).scan_id).toBe('scan-1');

    const detect = normalizeDetectResponse({
      detection_id: 'd1',
      image: { width: 100, height: 100 },
      lesions: [{ idx: 0, bbox: { x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 }, det_confidence: 0.9 }],
      summary: { total_lesions: 1, severity: 'mild', severity_is_estimate: true },
    });
    expect(detect.lesions[0].label).toBe('Jerawat');

    const analyze = normalizeAnalyzeResponse({
      analysis_id: 'a1',
      image: { width: 100, height: 100 },
      lesions: [{ idx: 0, bbox: { x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 }, det_confidence: 0.65 }],
      summary: { total_lesions: 1 },
    });
    expect(analyze.lesions[0].label).toBe('Jerawat');

    const trend = normalizeTrendResponse({
      points: [{ created_at: '2026-12-01T10:00:00Z', summary: { total_lesions: 6, severity: 'moderate' } }],
    });
    expect(trend.points[0]).toEqual({
      created_at: '2026-12-01T10:00:00Z',
      total_lesions: 6,
      severity: 'moderate',
    });

    const stats = normalizeUserStats({
      totals: { analyses: 1, total_lesions: 3, latest_severity: 'mild' },
      recent: [{ id: 's1', created_at: '2026-12-01T10:00:00Z', thumbnail_url: null, total_lesions: 3, severity: 'mild' }],
    });
    expect(stats.recent[0].scan_id).toBe('s1');
  });
});
