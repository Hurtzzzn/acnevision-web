import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, GitCompareArrows, MessageSquare, Trash2 } from 'lucide-react';
import type { ScanDetail } from '@acnevision/shared';
import { estimateSeverity } from '@acnevision/shared';
import { api } from '../lib/runtime';
import { errMessage } from '../lib/errors';
import { formatIndonesianDate, formatTimeHHMM } from '../lib/dateTime';
import { removeLocalScanPhoto } from '../lib/localScanPhotos';
import { downloadPdf } from '../lib/export';
import { useUi } from '../store/ui';
import { ErrorBox, Modal, Spinner } from '../components/ui';
import { AnalysisReportBody } from '../components/mobile/AnalysisReportBody';

export default function HistoryDetail() {
  const { scanId } = useParams();
  const navigate = useNavigate();
  const toast = useUi((s) => s.toast);
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    if (!scanId) return;
    setError(null);
    setScan(null);
    api.getScan(scanId).then(setScan).catch((e) => setError(errMessage(e)));
  }, [scanId]);

  async function remove() {
    if (!scan) return;
    try {
      await api.deleteScan(scan.scan_id);
      removeLocalScanPhoto(scan.scan_id);
      toast('Riwayat dihapus');
      navigate('/history');
    } catch (e) {
      toast(errMessage(e), 'error');
    }
  }

  if (error) {
    return (
      <div className="flex-1 p-5 space-y-4 bg-white">
        <ErrorBox message={error} />
        <Link to="/history" className="btn-outline">Kembali ke riwayat</Link>
      </div>
    );
  }

  if (!scan) {
    return (
      <div className="flex-1 flex items-center justify-center bg-white">
        <Spinner label="Memuat detail..." />
      </div>
    );
  }

  const total = scan.summary.total_lesions;
  const severity = scan.classification?.severity ?? estimateSeverity(total);
  const isEstimate = !scan.classification;
  const created = new Date(scan.created_at);

  return (
    <div className="flex-1 flex flex-col justify-between bg-white overflow-y-auto">
      <div className="px-5 pt-4 pb-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/history')}
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="Kembali"
            >
              <ArrowLeft className="w-5 h-5 stroke-[2.2]" />
            </button>
            <div>
              <h1 className="text-[17px] font-bold text-slate-900">Detail analisis</h1>
              <p className="text-[11px] text-slate-400">
                {formatIndonesianDate(created)} • {formatTimeHHMM(created)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {scan.image_url && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await downloadPdf(scan.image_url, scan);
                    toast('Ringkasan PDF berhasil diunduh');
                  } catch {
                    toast('Gagal membuat file PDF.', 'error');
                  }
                }}
                className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
                aria-label="Unduh PDF"
                title="Unduh PDF"
              >
                <Download className="w-4 h-4 stroke-[2]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setConfirm(true)}
              className="w-9 h-9 rounded-full flex items-center justify-center text-red-500 hover:bg-red-50 transition-colors"
              aria-label="Hapus riwayat"
            >
              <Trash2 className="w-4 h-4 stroke-[2]" />
            </button>
          </div>
        </div>

        <AnalysisReportBody
          photoUrl={scan.image_url}
          lesions={scan.lesions}
          total={total}
          severity={severity}
          isEstimate={isEstimate}
          analysisId={scan.analysis_id}
          aspect={
            scan.image?.width && scan.image?.height
              ? scan.image.width / scan.image.height
              : undefined
          }
          modelConfidence={scan.classification?.confidence ?? null}
          modelIsLowConfidence={scan.classification?.is_low_confidence}
          probabilities={scan.classification?.probabilities ?? null}
          gradcamBase64={scan.classification?.gradcam_png_base64 ?? null}
          recommendationNote={scan.recommendation}
        />

        <div className="space-y-2.5 pt-1">
          <Link
            to={`/compare?after=${scan.scan_id}`}
            className="w-full bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-blue-500/20"
          >
            <GitCompareArrows className="w-4 h-4" />
            <span>Bandingkan dengan foto lain</span>
          </Link>
          <Link
            to="/chat"
            className="w-full bg-[#EEF4FF] hover:bg-blue-100/80 text-[#2563EB] font-semibold text-sm py-3.5 rounded-2xl flex items-center justify-center gap-2"
          >
            <MessageSquare className="w-4 h-4" />
            <span>Bahas hasil dengan asisten AI</span>
          </Link>
        </div>
      </div>

      {confirm && (
        <Modal title="Hapus scan ini?" onClose={() => setConfirm(false)}>
          <p className="mb-5 text-xs text-slate-600">
            Scan dan foto akan dihapus permanen dari riwayat akunmu.
          </p>
          <div className="flex gap-3">
            <button type="button" className="btn-outline flex-1" onClick={() => setConfirm(false)}>
              Batal
            </button>
            <button type="button" className="btn-danger flex-1" onClick={remove}>
              Hapus
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
