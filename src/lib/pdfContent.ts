import { COPY, SEVERITY_META, SEVERITY_ORDER, leadsWithDoctor, type RecommendationResponse, type ResultData, type Severity } from '@acnevision/shared';

/** What the "Unduh PDF" file says about care, as plain paragraphs (no layout here, so it can be tested). */
export interface PdfSection { heading: string; paragraphs: string[] }

/**
 * The PDF's default font (Helvetica, WinAnsi) cannot draw emoji or other scripts, and the assistant's text may carry Markdown.
 * Keep plain text and the few typographic marks WinAnsi has; drop the rest instead of printing garbage.
 */
export function toPdfText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/^[ \t]*[*-][ \t]+/gm, '- ')
    .replace(/[^\n\u0020-\u007E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The care recommendation, from the same data as the result page: the assistant's text (`recommendation` in the scan store),
 * then the fixed care steps and the "when to see a doctor" note from COPY, worded as on screen (doctor first when the AI's
 * severity is moderate or higher). Null when there is no assistant text (not loaded yet, or it failed): the PDF then has no
 * recommendation section at all, instead of a half-empty one.
 */
export function buildRecommendationSection(
  rec: Pick<RecommendationResponse, 'recommendation' | 'is_fallback'> | null | undefined,
  severity: Severity | null,
): PdfSection | null {
  const text = rec?.recommendation ? toPdfText(rec.recommendation) : '';
  if (!text) return null;
  const R = COPY.recommendation;
  const doctorFirst = leadsWithDoctor(severity);
  const paragraphs = [text];
  if (rec?.is_fallback) paragraphs.push(`(${R.aiFallback})`);
  for (const p of R.points) {
    paragraphs.push(p.key === 'doctor'
      ? `${p.title}. ${doctorFirst ? `${R.doctorLead} ` : ''}${p.text}`
      : `- ${p.title}. ${p.text}`);
  }
  return { heading: R.aiTitle, paragraphs };
}

/**
 * The summary lines beside the photo, one per row. Works for a fresh analysis and for a saved scan: `timing_ms` only exists on
 * the first, so its row is left out instead of printing a made-up time. No lesions means no severity, and the page's own wording says so.
 */
export function buildSummaryRows(analysis: ResultData): string[] {
  const cls = analysis.classification;
  return [
    `Total jerawat (hasil deteksi): ${analysis.summary.total_lesions}`,
    ...(cls
      ? [
        `Tingkat keparahan (analisis AI): ${SEVERITY_META[cls.severity].label}`,
        `Keyakinan tingkat keparahan: ${Math.round(cls.confidence * 100)}%`,
      ]
      : [COPY.result.emptyTitle]),
    ...(analysis.timing_ms ? [`Waktu analisis: ${analysis.timing_ms.total} ms`] : []),
    ...(cls
      ? ['', 'Probabilitas tingkat keparahan:', ...SEVERITY_ORDER.map((k) => `${SEVERITY_META[k].label}: ${Math.round((cls.probabilities[k] ?? 0) * 100)}%`)]
      : []),
  ];
}

/**
 * The recommendation a saved scan already carries (`recommendation` in GET /scans/{id}), shaped like the one the result page
 * has. Reading it never calls POST /chat/recommendation, which would create a conversation. `is_fallback` is not stored with a
 * scan, so it is reported as false and the PDF leaves out the "fallback" note. Null when the scan has no recommendation.
 */
export function savedScanRecommendation(scan: { recommendation: string | null }): Pick<RecommendationResponse, 'recommendation' | 'is_fallback'> | null {
  return scan.recommendation?.trim() ? { recommendation: scan.recommendation, is_fallback: false } : null;
}
