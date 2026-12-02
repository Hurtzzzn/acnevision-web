import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CircleDashed,
  CircleHelp,
  Droplets,
  Focus,
  Info,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  COPY,
  SEVERITY_META,
  severityMismatch,
  type DetectedLesion,
  type Severity,
} from '@acnevision/shared';
import { api } from '../../lib/runtime';
import { errMessage } from '../../lib/errors';
import { isLowConfidence, sortByConfidence } from '../../lib/detection';
import { patchLocalScanGradcam } from '../../lib/localScanPhotos';
import { useUi } from '../../store/ui';
import { DetectedImage } from '../DetectedImage';
import { fitLesions, ZOOM_STEPS } from '../PhotoTools';
import { HeatmapKey, ProbabilityBars } from '../ClassParts';
import { SeverityScale } from '../SeverityScale';
import { Spinner } from '../ui';

type ViewTab = 'original' | 'boxes' | 'gradcam';

export interface AnalysisReportBodyProps {
  photoUrl: string;
  lesions: DetectedLesion[];
  total: number;
  severity: Severity | null;
  isEstimate: boolean;
  analysisId?: string | null;
  aspect?: number;
  modelConfidence?: number | null;
  modelIsLowConfidence?: boolean;
  probabilities?: Record<Severity, number> | null;
  gradcamBase64?: string | null;
  recommendationNote?: string | null;
}

export function severityLabelId(severity: Severity | null | undefined, total: number): string {
  if (total === 0 || !severity) return 'Bersih';
  return SEVERITY_META[severity]?.label ?? 'Sedang';
}

function severitySummaryText(severity: Severity | null, total: number): string {
  if (total === 0 || !severity) return 'Tidak terlihat lesi jerawat yang jelas pada foto ini.';
  if (severity === 'mild') return 'Terlihat beberapa titik jerawat ringan pada foto.';
  if (severity === 'severe' || severity === 'very_severe') {
    return 'Banyak area meradang terlihat. Disarankan berkonsultasi dengan dokter kulit.';
  }
  return 'Area yang terindikasi jerawat terlihat pada foto.';
}

const R = COPY.result;

/**
 * Unified mobile analysis body matching the tabbed photo viewer (Asli | Kotak Deteksi | Grad-CAM),
 * HeatmapKey legend, 4-segment SeverityScale, ProbabilityBars ("Peluang tiap tingkat"),
 * sorted 3-column "Daftar jerawat" grid, and gentle skincare tips.
 */
export function AnalysisReportBody({
  photoUrl,
  lesions,
  total,
  severity,
  isEstimate,
  analysisId,
  aspect,
  modelConfidence,
  modelIsLowConfidence,
  probabilities,
  gradcamBase64,
  recommendationNote,
}: AnalysisReportBodyProps) {
  const toast = useUi((s) => s.toast);
  const [tab, setTab] = useState<ViewTab>('boxes');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [zoomIdx, setZoomIdx] = useState(0);
  const [focus, setFocus] = useState<{ cx: number; cy: number; key: number } | null>(null);

  const [cam, setCam] = useState<string | null>(gradcamBase64 ?? null);
  const [camLoading, setCamLoading] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);

  useEffect(() => {
    setCam(gradcamBase64 ?? null);
    setCamError(null);
  }, [gradcamBase64, analysisId]);

  const sortedLesions = useMemo(() => sortByConfidence(lesions), [lesions]);
  const fit = useMemo(() => (lesions.length > 0 ? fitLesions(lesions) : null), [lesions]);
  const zoom = ZOOM_STEPS[zoomIdx];

  const sevLabel = severityLabelId(severity, total);
  const sevColors =
    severity && total > 0
      ? SEVERITY_META[severity]
      : { bg: '#ECFDF5', text: '#047857' };

  const showDoctorWarning =
    total > 0 && (severity === 'moderate' || severity === 'severe' || severity === 'very_severe');

  const showMismatchNote =
    !isEstimate && severity != null && total > 0 && severityMismatch(total, severity);

  const loadGradcam = async () => {
    if (cam || !analysisId || isEstimate || total === 0) return;
    setCamLoading(true);
    setCamError(null);
    try {
      const fetched = await api.getGradcam(analysisId);
      setCam(fetched);
      patchLocalScanGradcam(analysisId, fetched);
    } catch (e) {
      const msg = errMessage(e, R.gradcamFailed);
      setCamError(msg);
      toast(msg, 'error');
    } finally {
      setCamLoading(false);
    }
  };

  const handleTabChange = (next: ViewTab) => {
    setTab(next);
    if (next === 'gradcam' && !isEstimate && total > 0 && !cam && !camLoading) {
      void loadGradcam();
    }
  };

  const handleSelectLesion = (idx: number) => {
    setTab('boxes');
    setFocus(null);
    setSelectedIdx((cur) => (cur === idx ? null : idx));
  };

  const stepZoom = (delta: number) => {
    setFocus(null);
    setZoomIdx((cur) => Math.max(0, Math.min(ZOOM_STEPS.length - 1, cur + delta)));
  };

  const handleFocusLesions = () => {
    if (!fit) return;
    setTab('boxes');
    setZoomIdx(fit.zoomIdx);
    setFocus({ cx: fit.cx, cy: fit.cy, key: Date.now() });
  };

  return (
    <div className="space-y-4">
      {/* Photo Card with 3 Tabs (Asli | Kotak Deteksi | Grad-CAM) */}
      <div className="rounded-[24px] overflow-hidden border border-slate-100 bg-white shadow-xs">
        <div className="px-3 py-2.5 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label={R.tabsLabel}
            className="inline-flex rounded-xl bg-slate-100 p-1"
          >
            {(
              [
                { id: 'original', label: R.tabOriginal },
                { id: 'boxes', label: R.tabBoxes },
                { id: 'gradcam', label: R.tabGradcam },
              ] as const
            ).map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleTabChange(t.id)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-all ${
                    active
                      ? 'bg-white text-[#2563EB] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{t.label}</span>
                  {t.id === 'gradcam' && isEstimate && (
                    <Lock className="w-3 h-3 text-slate-400" aria-hidden />
                  )}
                </button>
              );
            })}
          </div>

          {photoUrl && (
            <div className="flex items-center gap-1">
              {fit && (
                <button
                  type="button"
                  onClick={handleFocusLesions}
                  disabled={fit.zoomIdx === 0 && zoomIdx === 0}
                  title={COPY.detectResult.focus}
                  aria-label={COPY.detectResult.focus}
                  className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 flex items-center justify-center hover:bg-slate-50 disabled:opacity-40"
                >
                  <Focus className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => stepZoom(-1)}
                disabled={zoomIdx === 0}
                aria-label={COPY.detectResult.zoomOut}
                className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 flex items-center justify-center hover:bg-slate-50 disabled:opacity-40"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="tnum text-[10px] font-semibold text-slate-600 w-9 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => stepZoom(1)}
                disabled={zoomIdx === ZOOM_STEPS.length - 1}
                aria-label={COPY.detectResult.zoomIn}
                className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 flex items-center justify-center hover:bg-slate-50 disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Main Photo Stage */}
        <div className="relative bg-slate-100">
          {photoUrl ? (
            <>
              <DetectedImage
                src={photoUrl}
                lesions={lesions}
                alt={R.imageAlt}
                aspect={aspect}
                showBoxes={tab === 'boxes'}
                heatmap={tab === 'gradcam' && !isEstimate ? cam : null}
                zoom={zoom}
                activeIdx={selectedIdx}
                selectedIdx={selectedIdx}
                focus={focus}
                onSelect={handleSelectLesion}
                onPinch={stepZoom}
              />

              {tab === 'gradcam' && isEstimate && (
                <div className="absolute inset-0 bg-slate-900/55 backdrop-blur-xs flex flex-col items-center justify-center p-5 text-center text-white gap-2.5 z-30">
                  <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center">
                    <Lock className="w-5 h-5" />
                  </div>
                  <p className="text-xs font-bold leading-snug max-w-[230px]">
                    Visualisasi Grad-CAM tersedia setelah masuk akun
                  </p>
                  <Link
                    to="/login"
                    className="bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2 rounded-xl shadow-md"
                  >
                    Masuk sekarang
                  </Link>
                </div>
              )}

              {tab === 'gradcam' && !isEstimate && camLoading && (
                <div className="absolute inset-0 bg-white/75 backdrop-blur-xs flex items-center justify-center z-30">
                  <Spinner label={R.gradcamLoading} />
                </div>
              )}
            </>
          ) : (
            <div className="aspect-[4/3] bg-[#EEF4FF]/70 flex flex-col items-center justify-center p-5 text-center gap-2">
              <div className="w-12 h-12 rounded-full bg-white text-[#2563EB] flex items-center justify-center shadow-xs">
                <ScanFace className="w-6 h-6" aria-hidden />
              </div>
              <p className="text-xs font-bold text-slate-800">Foto dijaga privat</p>
              <p className="text-[11px] text-slate-500 max-w-[220px]">
                Server tidak menyimpan gambar wajah. Ringkasan analisis dan daftar titik jerawat tetap tampil di bawah.
              </p>
            </div>
          )}
        </div>

        {/* Dynamic Footer / Grad-CAM Key */}
        <div className="px-3.5 py-3 bg-[#F8FAFC] border-t border-slate-100 text-[11px] text-slate-600">
          {tab === 'gradcam' ? (
            isEstimate ? (
              <p>Grad-CAM menunjukkan bagian foto yang memengaruhi penilaian tingkat keparahan model AI.</p>
            ) : total === 0 ? (
              <p>Tidak ada jerawat terdeteksi sehingga peta Grad-CAM tidak dibuat.</p>
            ) : camError ? (
              <div className="flex items-center justify-between gap-2 text-red-600">
                <span className="truncate">{camError}</span>
                <button
                  type="button"
                  onClick={loadGradcam}
                  className="inline-flex items-center gap-1 font-semibold text-[#2563EB] shrink-0 hover:underline"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Coba lagi</span>
                </button>
              </div>
            ) : (
              <div>
                <p>{R.gradcamNote}</p>
                <HeatmapKey compact />
                <p className="mt-1.5 text-[10px] text-slate-500 leading-snug">
                  Grad-CAM bukan penunjuk lokasi jerawat; lokasi jerawat ditunjukkan oleh kotak pada tab Kotak Deteksi.
                </p>
              </div>
            )
          ) : tab === 'boxes' ? (
            <p>{R.legend}</p>
          ) : (
            <p>Foto asli tanpa kotak penanda deteksi.</p>
          )}
        </div>
      </div>

      {/* Count + Severity + Scale Card */}
      <div className="bg-white rounded-[22px] p-4 border border-slate-100 shadow-xs space-y-3">
        <div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-black text-[#2563EB] tracking-tight tnum">
              {total}
            </span>
            <span className="text-base font-bold text-slate-900">jerawat terdeteksi</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isEstimate ? COPY.severityNote : COPY.lesionCountNote}
          </p>
        </div>

        {severity && total > 0 ? (
          <div className="space-y-3 pt-1 border-t border-slate-100">
            <p className="text-[11px] font-semibold text-slate-500">
              {isEstimate ? COPY.detectResult.severityTitle : R.severityTitle}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="inline-block text-xs font-bold px-3 py-1 rounded-full"
                style={{ backgroundColor: sevColors.bg, color: sevColors.text }}
              >
                {sevLabel}
              </span>
              {!isEstimate && modelConfidence != null && (
                <span className="tnum text-xs font-bold text-slate-800">
                  {R.confidenceValue(Math.round(modelConfidence * 100))}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 leading-snug">
              {severitySummaryText(severity, total)}
            </p>
            <SeverityScale severity={severity} total={isEstimate ? total : undefined} />
            {!isEstimate && modelIsLowConfidence && (
              <p className="flex items-center gap-1.5 text-[11px] text-slate-600">
                <CircleDashed className="w-3.5 h-3.5 shrink-0" aria-hidden />
                <span>{COPY.lowConf}</span>
              </p>
            )}
            {showMismatchNote && (
              <p className="flex items-start gap-2 text-[11px] text-slate-600">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-500" aria-hidden />
                <span>{COPY.severityMismatchNote}</span>
              </p>
            )}
          </div>
        ) : (
          <div className="bg-emerald-50/70 rounded-xl px-3.5 py-2.5 border border-emerald-100 text-xs text-emerald-800">
            Tidak ada titik jerawat yang terdeteksi AI. Hasil dipengaruhi cahaya dan sudut wajah.
          </div>
        )}
      </div>

      {/* Peluang Tiap Tingkat (ProbabilityBars matching Screenshot bottom-right) */}
      {!isEstimate && probabilities && severity && total > 0 && (
        <section className="bg-white rounded-[22px] p-4 border border-slate-100 shadow-xs space-y-3">
          <h2 className="text-sm font-bold text-slate-900">{R.probabilitiesTitle}</h2>
          <ProbabilityBars probabilities={probabilities} selected={severity} />
        </section>
      )}

      {/* Daftar jerawat (3-column numbered confidence grid) */}
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-bold text-slate-900">Daftar jerawat</h2>
          {sortedLesions.length > 0 && (
            <span className="text-[10px] text-slate-400">Urutan keyakinan AI</span>
          )}
        </div>

        {sortedLesions.length > 0 ? (
          <>
            <div className="grid grid-cols-3 gap-x-2 gap-y-2">
              {sortedLesions.map((l) => {
                const active = selectedIdx === l.idx;
                const pct = Math.round(l.det_confidence * 100);
                const low = isLowConfidence(l);
                return (
                  <button
                    key={l.idx}
                    type="button"
                    onClick={() => handleSelectLesion(l.idx)}
                    aria-pressed={active}
                    aria-label={`Jerawat ${l.idx + 1}, keyakinan ${pct}%${low ? ', kurang pasti' : ''}`}
                    className={`w-full rounded-xl px-1.5 py-1.5 text-left transition-colors ${
                      active ? 'bg-[#EEF4FF] ring-1 ring-blue-300' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`tnum w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 transition-colors ${
                          active
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#EEF4FF] text-[#2563EB]'
                        }`}
                      >
                        {l.idx + 1}
                      </span>
                      <div className="flex-1 h-1 bg-blue-100 rounded-full overflow-hidden min-w-0">
                        <div
                          className={`h-full rounded-full ${low ? 'bg-blue-300' : 'bg-[#2563EB]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="tnum text-[11px] font-bold text-slate-800 shrink-0">
                        {pct}%
                      </span>
                    </div>
                    {low && (
                      <div className="mt-0.5 pl-6 flex items-center gap-0.5 text-[9px] text-slate-400">
                        <CircleHelp className="w-2.5 h-2.5 shrink-0" aria-hidden />
                        <span className="truncate">kurang pasti</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-slate-400 leading-snug">
              Persentase adalah keyakinan AI per titik. Ketuk item untuk menyorot kotak pada tab Kotak Deteksi.
            </p>
          </>
        ) : (
          <p className="text-xs text-slate-500">
            Belum ada titik jerawat yang ditandai pada pemindaian ini.
          </p>
        )}
      </div>

      {/* Assistant Recommendation Note (if present from saved scan) */}
      {recommendationNote && (
        <div className="bg-[#F8FAFC] rounded-[20px] p-4 border border-slate-100 space-y-1.5">
          <h2 className="text-xs font-bold text-slate-900">Catatan asisten AI</h2>
          <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
            {recommendationNote}
          </p>
        </div>
      )}

      {/* Langkah kecil untuk kulitmu */}
      <div className="space-y-3 pt-1">
        <h2 className="text-[15px] font-bold text-slate-900">Langkah kecil untuk kulitmu</h2>

        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#EEF4FF] text-[#2563EB] flex items-center justify-center shrink-0 mt-0.5">
            <Droplets className="w-5 h-5 stroke-[2]" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900">Bersihkan dengan lembut</h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Gunakan pembersih lembut 2 kali sehari. Hindari scrub dan memencet jerawat.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#EEF4FF] text-[#2563EB] flex items-center justify-center shrink-0 mt-0.5">
            <Sun className="w-5 h-5 stroke-[2]" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900">Jaga kelembapan &amp; lindungi</h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Pilih pelembap nonkomedogenik dan tabir surya SPF 30 atau lebih.
            </p>
          </div>
        </div>
      </div>

      {showDoctorWarning && (
        <div className="bg-[#FEF3C7]/60 rounded-2xl p-3.5 flex items-start gap-2.5 border border-amber-200/50">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-900 leading-snug font-medium">
            Jika nyeri berat, muncul benjolan dalam, atau memburuk, temui dokter kulit.
          </p>
        </div>
      )}

      {/* Disclaimer */}
      <div className="flex items-center gap-2 text-slate-400">
        <ShieldCheck className="w-4 h-4 shrink-0 text-slate-400" />
        <p className="text-[11px] leading-snug">
          Hasil adalah estimasi AI, bukan diagnosis medis.
        </p>
      </div>
    </div>
  );
}
