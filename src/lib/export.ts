import type { jsPDF } from 'jspdf';
import { COPY, type RecommendationResponse, type ResultData } from '@acnevision/shared';
import { buildRecommendationSection, buildSummaryRows } from './pdfContent';

/**
 * True for an http(s) URL on another origin, such as a signed storage URL of a saved scan. Drawing such an image on a canvas
 * taints it (toDataURL then throws) unless it was requested with CORS. blob: and data: URLs and same-origin URLs need nothing.
 */
export function needsCors(src: string, pageOrigin: string = window.location.origin): boolean {
  try {
    const u = new URL(src, pageOrigin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.origin !== pageOrigin;
  } catch {
    return false;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (needsCors(src)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

const BOX_COLOR = '#2563EB';

/** Neutral box plus a numbered chip per lesion, the same look as on screen. No class names or colors. */
function drawNumberedBoxes(g: CanvasRenderingContext2D, lesions: ResultData['lesions'], W: number, H: number, font: number) {
  g.font = `600 ${font}px Inter, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const r = font * 0.85;
  for (const l of lesions) {
    const x = l.bbox.x1 * W, y = l.bbox.y1 * H;
    g.strokeStyle = BOX_COLOR; g.lineWidth = 2;
    g.strokeRect(x, y, (l.bbox.x2 - l.bbox.x1) * W, (l.bbox.y2 - l.bbox.y1) * H);
    const cx = Math.min(W - r, Math.max(r, x + r)), cy = Math.max(r, y - r - 2);
    g.fillStyle = BOX_COLOR;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.fillText(String(l.idx + 1), cx, cy + 1);
  }
}

/** Draw the photo with numbered neutral boxes onto a canvas (max side 1280px). */
export async function renderAnnotatedCanvas(src: string, analysis: Pick<ResultData, 'lesions'>): Promise<HTMLCanvasElement> {
  const img = await loadImage(src);
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, c.width, c.height);
  drawNumberedBoxes(g, analysis.lesions, c.width, c.height, Math.max(12, c.width / 55));
  return c;
}

function download(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
}

/** What the image needs: the detector's boxes and count. Both a guest detection and a full analysis have them. */
type DetectedBoxes = Pick<ResultData, 'lesions'> & { summary: { total_lesions: number } };

/**
 * Photo with neutral boxes numbered 1..n plus a footer strip with the count. No classification, for guests and signed-in users
 * alike: the severity lives in the result and the PDF, not on the picture.
 */
export async function downloadDetectionPng(src: string, detection: DetectedBoxes, filename = 'acnevision-deteksi.png') {
  const img = await loadImage(src);
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
  const W = Math.round(img.width * scale), H = Math.round(img.height * scale);
  const font = Math.max(12, W / 55);
  const footer = Math.round(font * 2.6);
  const c = document.createElement('canvas');
  c.width = W; c.height = H + footer;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, W, H);
  drawNumberedBoxes(g, detection.lesions, W, H, font);
  g.fillStyle = '#EFF6FF'; g.fillRect(0, H, W, footer);
  g.fillStyle = '#1E40AF'; g.textAlign = 'left';
  g.fillText(`${detection.summary.total_lesions} ${COPY.detectResult.countUnit} · ${COPY.appName}`, font, H + footer / 2);
  download(c.toDataURL('image/png'), filename);
}

export const PAGE_BOTTOM = 279; // A4 is 297 mm tall; keep an 18 mm margin
const MARGIN_X = 15;
const TEXT_W = 180;

/** Writes wrapped text line by line, starting a new page when the next line would run past the bottom margin. Returns the new y. */
export function writeWrapped(doc: jsPDF, text: string, y: number, lineHeight: number): number {
  for (const line of doc.splitTextToSize(text, TEXT_W) as string[]) {
    if (y + lineHeight > PAGE_BOTTOM) { doc.addPage(); y = 18; }
    doc.text(line, MARGIN_X, y);
    y += lineHeight;
  }
  return y;
}

/**
 * `recommendation` is the same one the page shows (the scan store, or the saved scan's own). Without it (still loading, or it
 * failed) the PDF is made all the same, just without the care section. `date` is the date printed under the title: when the
 * analysis was made for a saved scan, now for a fresh one.
 */
export async function downloadPdf(
  src: string,
  analysis: ResultData,
  recommendation?: Pick<RecommendationResponse, 'recommendation' | 'is_fallback'> | null,
  date: Date = new Date(),
) {
  // Loaded on the first PDF download, not with the page: jsPDF is about a third of a megabyte and most visits never need it.
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const c = await renderAnnotatedCanvas(src, analysis);
  let y = 18;
  doc.setFontSize(18); doc.text('AcneVision AI - Ringkasan Analisis', 15, y); y += 8;
  doc.setFontSize(10); doc.setTextColor(100); doc.text(date.toLocaleString('id-ID'), 15, y); y += 8;

  const maxW = 90, ratio = c.height / c.width, imgH = Math.min(120, maxW * ratio), imgW = imgH / ratio;
  doc.addImage(c.toDataURL('image/jpeg', 0.85), 'JPEG', 15, y, imgW, imgH);

  let ty = y + 4;
  doc.setTextColor(0); doc.setFontSize(11);
  const rows = buildSummaryRows(analysis);
  for (const r of rows) { doc.text(r, 15 + imgW + 8, ty); ty += 6; }

  y += imgH + 10;

  const section = buildRecommendationSection(recommendation, analysis.classification?.severity ?? null);
  if (section) {
    if (y + 20 > PAGE_BOTTOM) { doc.addPage(); y = 18; } // never leave the heading alone at the foot of a page
    doc.setFontSize(13); doc.setTextColor(0); doc.setFont('helvetica', 'bold');
    doc.text(section.heading, MARGIN_X, y); y += 7;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(40);
    for (const paragraph of section.paragraphs) y = writeWrapped(doc, paragraph, y, 5) + 2;
    y += 4;
  }

  // The disclaimer must stay whole: move it to a new page rather than split it across the page edge.
  doc.setFontSize(9);
  const disclaimer = doc.splitTextToSize(COPY.disclaimer, TEXT_W) as string[];
  if (y + disclaimer.length * 4.5 > PAGE_BOTTOM) { doc.addPage(); y = 18; }
  doc.setTextColor(185, 28, 28);
  doc.text(disclaimer, MARGIN_X, y);
  doc.save('acnevision-ringkasan.pdf');
}
