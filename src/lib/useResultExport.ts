import { useState } from 'react';
import { COPY, type RecommendationResponse, type ResultData } from '@acnevision/shared';
import { useUi } from '../store/ui';
import { errMessage } from './errors';
import { downloadDetectionPng, downloadPdf } from './export';
import { buildRecommendationSection } from './pdfContent';

const R = COPY.result;

/**
 * "Unduh PDF" and "Unduh gambar" for a result, shared by the result page (fresh analysis) and the history detail (saved scan).
 * `date` is the analysis date printed in the PDF; leave it out for a fresh analysis.
 */
export function useResultExport(input: {
  imageUrl: string | null | undefined;
  data: ResultData | null | undefined;
  recommendation: Pick<RecommendationResponse, 'recommendation' | 'is_fallback'> | null | undefined;
  date?: Date;
}) {
  const toast = useUi((s) => s.toast);
  const [exporting, setExporting] = useState(false);
  const { imageUrl, data, recommendation, date } = input;

  async function exportImage() {
    if (!imageUrl || !data) return;
    setExporting(true);
    try {
      await downloadDetectionPng(imageUrl, data, 'acnevision-hasil.png');
    } catch (e) {
      toast(errMessage(e, R.downloadImageFailed), 'error');
    } finally {
      setExporting(false);
    }
  }

  async function exportPdf() {
    if (!imageUrl || !data) return;
    setExporting(true);
    try {
      await downloadPdf(imageUrl, data, recommendation, date);
      // The care section needs the assistant's text; say so when it is missing instead of handing over a PDF that looks complete.
      if (!buildRecommendationSection(recommendation, data.classification?.severity ?? null)) toast(R.pdfWithoutRecommendation);
    } catch (e) {
      toast(errMessage(e, R.downloadFailed), 'error');
    } finally {
      setExporting(false);
    }
  }

  return { exporting, exportPdf, exportImage };
}
