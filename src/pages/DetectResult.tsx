import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, GitCompareArrows, Lock, MessageSquare, Share2 } from 'lucide-react';
import type { ScanDetail, Severity } from '@acnevision/shared';
import { estimateSeverity } from '@acnevision/shared';
import { useScan } from '../store/scan';
import { useAuth } from '../store/auth';
import { useUi } from '../store/ui';
import { api } from '../lib/runtime';
import { downloadDetectionPng, downloadPdf } from '../lib/export';
import { formatIndonesianDate, formatTimeHHMM } from '../lib/dateTime';
import { AnalysisReportBody, severityLabelId } from '../components/mobile/AnalysisReportBody';

export default function DetectResult() {
  const { analysisId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useUi((s) => s.toast);
  const { analysis, detection, imageUrl, capturedAt } = useScan();
  const [fallbackScan, setFallbackScan] = useState<ScanDetail | null>(null);
  const [loadingFallback, setLoadingFallback] = useState(false);

  // If landed directly on /detect-result or /analysis/:id with empty memory state, load matching or latest saved scan
  useEffect(() => {
    const hasMatchingAnalysis = analysis && (!analysisId || analysis.analysis_id === analysisId);
    if (hasMatchingAnalysis || detection || !user) return;
    let active = true;
    setLoadingFallback(true);
    api
      .listScans(1, 10)
      .then((res) => {
        if (!active || res.items.length === 0) return null;
        const target =
          (analysisId && res.items.find((x) => x.scan_id === analysisId)) || res.items[0];
        return api.getScan(target.scan_id);
      })
      .then((detail) => {
        if (active && detail) setFallbackScan(detail);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingFallback(false);
      });
    return () => {
      active = false;
    };
  }, [analysis, analysisId, detection, user]);

  const activeData = analysis ?? detection ?? fallbackScan;
  const photo = imageUrl || fallbackScan?.image_url || '';
  const lesions = activeData?.lesions ?? [];
  const total = activeData?.summary.total_lesions ?? 0;

  const isEstimate = !analysis && !fallbackScan?.classification;
  const severity: Severity | null = analysis
    ? analysis.classification?.severity ?? null
    : fallbackScan
    ? fallbackScan.classification?.severity ?? estimateSeverity(total)
    : detection
    ? detection.summary.severity
    : estimateSeverity(total);

  const severityLabel = severityLabelId(severity, total);
  const createdIso = fallbackScan?.created_at ?? capturedAt ?? new Date().toISOString();
  const dateObj = new Date(createdIso);
  const formattedDateTime = `${formatIndonesianDate(dateObj)} • ${formatTimeHHMM(dateObj)}`;

  const handleShare = async () => {
    const shareText = `Hasil analisis AcneVision AI (${formattedDateTime}): ${total} jerawat terdeteksi (${severityLabel}).`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Hasil Analisis AcneVision AI',
          text: shareText,
          url: window.location.href,
        });
      } catch {
        // share cancelled
      }
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareText);
      toast('Ringkasan hasil disalin ke papan klip');
    }
  };

  const handleExport = async () => {
    if (!photo) {
      toast('Foto belum tersedia di perangkat untuk diunduh.', 'error');
      return;
    }
    try {
      const fullAnalysis = analysis ?? fallbackScan;
      if (fullAnalysis) {
        await downloadPdf(photo, fullAnalysis);
        toast('Ringkasan PDF berhasil diunduh');
      } else if (detection) {
        await downloadDetectionPng(photo, detection);
        toast('Gambar hasil deteksi berhasil diunduh');
      }
    } catch {
      toast('Gagal membuat file unduhan.', 'error');
    }
  };

  if (!activeData && loadingFallback) {
    return (
      <div className="flex-1 flex items-center justify-center bg-white p-6 text-xs text-slate-500">
        Memuat hasil analisis...
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between bg-white overflow-y-auto">
      <div className="px-5 pt-4 pb-6 space-y-5">
        {/* Header Bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(user ? '/dashboard' : '/scan')}
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="Kembali"
            >
              <ArrowLeft className="w-5 h-5 stroke-[2.2]" />
            </button>
            <div>
              <h1 className="text-[17px] font-bold text-slate-900 leading-tight">
                Hasil analisis
              </h1>
              <p className="text-[11px] text-slate-400 mt-0.5">{formattedDateTime}</p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {photo && activeData && (
              <button
                type="button"
                onClick={handleExport}
                className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
                aria-label={analysis || fallbackScan ? 'Unduh PDF' : 'Unduh gambar'}
                title={analysis || fallbackScan ? 'Unduh PDF' : 'Unduh gambar'}
              >
                <Download className="w-5 h-5 stroke-[2]" />
              </button>
            )}
            <button
              type="button"
              onClick={handleShare}
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="Bagikan"
            >
              <Share2 className="w-5 h-5 stroke-[2]" />
            </button>
          </div>
        </div>

        <AnalysisReportBody
          photoUrl={photo}
          lesions={lesions}
          total={total}
          severity={severity}
          isEstimate={isEstimate}
          analysisId={analysis?.analysis_id ?? fallbackScan?.analysis_id ?? null}
          aspect={
            activeData?.image?.width && activeData?.image?.height
              ? activeData.image.width / activeData.image.height
              : undefined
          }
          modelConfidence={analysis?.classification?.confidence ?? fallbackScan?.classification?.confidence ?? null}
          modelIsLowConfidence={analysis?.classification?.is_low_confidence ?? fallbackScan?.classification?.is_low_confidence}
          probabilities={analysis?.classification?.probabilities ?? fallbackScan?.classification?.probabilities ?? null}
          gradcamBase64={analysis?.classification?.gradcam_png_base64 ?? fallbackScan?.classification?.gradcam_png_base64 ?? null}
          recommendationNote={fallbackScan?.recommendation ?? null}
        />

        {/* CTAs honoring Table 3.2 Access Control */}
        <div className="space-y-2.5 pt-1">
          {user ? (
            <Link
              to="/compare"
              className="w-full bg-[#2563EB] hover:bg-blue-700 active:scale-[0.99] text-white font-semibold text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-blue-500/20 transition-all"
            >
              <GitCompareArrows className="w-4 h-4" />
              <span>Bandingkan dengan foto lain</span>
            </Link>
          ) : (
            <Link
              to="/login?redirectTo=%2Fcompare"
              className="w-full bg-[#2563EB] hover:bg-blue-700 active:scale-[0.99] text-white font-semibold text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-blue-500/20 transition-all"
            >
              <Lock className="w-4 h-4" />
              <span>Masuk untuk simpan &amp; bandingkan</span>
            </Link>
          )}

          <Link
            to="/chat"
            className="w-full bg-[#EEF4FF] hover:bg-blue-100/80 text-[#2563EB] font-semibold text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 transition-colors"
          >
            <MessageSquare className="w-4 h-4" />
            <span>Bahas hasil dengan asisten AI</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
