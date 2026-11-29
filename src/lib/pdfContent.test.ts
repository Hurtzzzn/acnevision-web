import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { COPY } from '@acnevision/shared';
import type { ResultData } from '@acnevision/shared';
import { buildRecommendationSection, buildSummaryRows, savedScanRecommendation, toPdfText } from './pdfContent';
import { PAGE_BOTTOM, needsCors, writeWrapped } from './export';

const R = COPY.recommendation;
const last = (a: string[]) => a[a.length - 1];
const rec = { recommendation: 'Rutin cuci wajah dua kali sehari. Pakai tabir surya.', is_fallback: false };

describe('buildRecommendationSection', () => {
  it('carries the assistant text, then the care steps and the doctor note, from the same copy as the page', () => {
    const s = buildRecommendationSection(rec, 'mild')!;
    expect(s.heading).toBe(R.aiTitle);
    expect(s.paragraphs[0]).toBe(rec.recommendation);
    for (const p of R.points.filter((x) => x.key !== 'doctor')) {
      expect(s.paragraphs).toContain(`- ${p.title}. ${p.text}`);
    }
    const doctor = R.points.find((p) => p.key === 'doctor')!;
    expect(last(s.paragraphs)).toBe(`${doctor.title}. ${doctor.text}`);
  });

  it('puts the doctor lead in front for moderate or worse, as the page does, but not for mild or no severity', () => {
    const doctor = R.points.find((p) => p.key === 'doctor')!;
    for (const severity of ['moderate', 'severe', 'very_severe'] as const) {
      expect(last(buildRecommendationSection(rec, severity)!.paragraphs)).toBe(`${doctor.title}. ${R.doctorLead} ${doctor.text}`);
    }
    for (const severity of ['mild', null] as const) {
      expect(last(buildRecommendationSection(rec, severity)!.paragraphs)).not.toContain(R.doctorLead);
    }
  });

  it('marks a standard (fallback) recommendation as such', () => {
    const s = buildRecommendationSection({ ...rec, is_fallback: true }, 'mild')!;
    expect(s.paragraphs).toContain(`(${R.aiFallback})`);
    expect(buildRecommendationSection(rec, 'mild')!.paragraphs).not.toContain(`(${R.aiFallback})`);
  });

  it.each([null, undefined, { recommendation: '', is_fallback: false }, { recommendation: '   ', is_fallback: false }, { recommendation: '😀', is_fallback: false }])(
    'returns no section when there is no usable assistant text (%p), so the PDF is made without it',
    (input) => {
      expect(buildRecommendationSection(input, 'mild')).toBeNull();
    },
  );
});

describe('toPdfText', () => {
  it('strips Markdown marks and turns list markers into plain dashes', () => {
    expect(toPdfText('## Judul\n**Tebal** dan `kode`\n* satu\n- dua')).toBe('Judul\nTebal dan kode\n- satu\n- dua');
  });
  it('drops emoji the PDF font cannot draw, and keeps accents and typographic marks', () => {
    expect(toPdfText('Cuci wajah 😀 ya… “oke” – café')).toBe('Cuci wajah ya… “oke” – café');
  });
  it('collapses runs of blank lines', () => {
    expect(toPdfText('a\n\n\n\nb')).toBe('a\n\nb');
  });
});

describe('writeWrapped (long text must neither be cut off nor leave the page)', () => {
  const long = Array.from({ length: 60 }, (_, i) => `Kalimat nomor ${i + 1} tentang perawatan kulit yang cukup panjang untuk membungkus.`).join(' ');

  it('adds pages and keeps every line inside the bottom margin', () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.setFontSize(10);
    const ys: number[] = [];
    const original = doc.text.bind(doc);
    doc.text = ((text: string | string[], x: number, y: number) => { ys.push(y); return original(text, x, y); }) as typeof doc.text;
    const end = writeWrapped(doc, long, 200, 5);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(Math.max(...ys)).toBeLessThanOrEqual(PAGE_BOTTOM);
    expect(end).toBeLessThanOrEqual(PAGE_BOTTOM + 5);
  });

  it('writes every word: nothing is dropped between pages', () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.setFontSize(10);
    const written: string[] = [];
    const original = doc.text.bind(doc);
    doc.text = ((text: string | string[], x: number, y: number) => { written.push(String(text)); return original(text, x, y); }) as typeof doc.text;
    writeWrapped(doc, long, 20, 5);
    expect(written.join(' ').replace(/\s+/g, ' ')).toBe(long);
  });

  it('stays on one page for a short text', () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    writeWrapped(doc, 'Singkat saja.', 20, 5);
    expect(doc.getNumberOfPages()).toBe(1);
  });
});

const probabilities = { mild: 0.1, moderate: 0.7, severe: 0.15, very_severe: 0.05 };
const withAcne = (extra: Partial<ResultData> = {}): ResultData => ({
  image: { width: 100, height: 100 }, lesions: [],
  summary: { total_lesions: 12 },
  classification: { severity: 'moderate', confidence: 0.82, probabilities },
  ...extra,
} as ResultData);

describe('buildSummaryRows', () => {
  it('lists count, AI severity, confidence, time and the four probabilities for a fresh analysis', () => {
    const rows = buildSummaryRows(withAcne({ timing_ms: { total: 340 } as ResultData['timing_ms'] }));
    expect(rows).toContain('Total jerawat (hasil deteksi): 12');
    expect(rows).toContain('Tingkat keparahan (analisis AI): Sedang');
    expect(rows).toContain('Keyakinan tingkat keparahan: 82%');
    expect(rows).toContain('Waktu analisis: 340 ms');
    expect(rows).toContain('Sedang: 70%');
    expect(rows.filter((r) => /: \d+%$/.test(r))).toHaveLength(5); // confidence + 4 classes
  });

  it('leaves the time row out for a saved scan, which has no timing, and prints nothing made up', () => {
    const rows = buildSummaryRows(withAcne());
    expect(rows.some((r) => r.startsWith('Waktu analisis'))).toBe(false);
    expect(rows.join(' | ')).not.toMatch(/undefined|NaN/);
    expect(rows).toContain('Tingkat keparahan (analisis AI): Sedang');
  });

  it('says plainly there is no acne, with no severity row, when nothing was detected', () => {
    const rows = buildSummaryRows(withAcne({ summary: { total_lesions: 0 }, classification: null }));
    expect(rows).toEqual(['Total jerawat (hasil deteksi): 0', COPY.result.emptyTitle]);
  });
});

describe('savedScanRecommendation', () => {
  it('takes the text the saved scan already has, so no new recommendation is requested', () => {
    expect(savedScanRecommendation({ recommendation: 'Cuci wajah rutin.' })).toEqual({ recommendation: 'Cuci wajah rutin.', is_fallback: false });
  });

  it('is null when the scan has no recommendation (null, empty or blank), so the PDF has no care section', () => {
    for (const recommendation of [null, '', '   ']) {
      const r = savedScanRecommendation({ recommendation });
      expect(r).toBeNull();
      expect(buildRecommendationSection(r, 'moderate')).toBeNull();
    }
  });

  it('feeds the same care section as the result page, with no fallback note', () => {
    const section = buildRecommendationSection(savedScanRecommendation({ recommendation: 'Cuci wajah rutin.' }), 'moderate')!;
    expect(section.paragraphs[0]).toBe('Cuci wajah rutin.');
    expect(section.paragraphs).not.toContain(`(${R.aiFallback})`);
  });
});

describe('needsCors', () => {
  const origin = 'https://acnevision.vercel.app';
  it('is true for a signed storage URL on another origin', () => {
    expect(needsCors('https://abc.supabase.co/storage/v1/object/sign/scans/x.jpg?token=t', origin)).toBe(true);
    expect(needsCors('http://localhost:8000/img.jpg', origin)).toBe(true);
  });
  it('is false for the page origin, relative paths, blob: and data: URLs', () => {
    expect(needsCors('https://acnevision.vercel.app/a.jpg', origin)).toBe(false);
    expect(needsCors('/assets/a.jpg', origin)).toBe(false);
    expect(needsCors('blob:https://acnevision.vercel.app/1234', origin)).toBe(false);
    expect(needsCors('data:image/jpeg;base64,AAAA', origin)).toBe(false);
  });
});
