import { useMemo, useState } from 'react';
import {
  CircleHelp,
  Droplets,
  Info,
  Layers,
  ScanFace,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  LOW_CONFIDENCE_THRESHOLD,
  SEVERITY_META,
  type DetectedLesion,
  type Severity,
} from '@acnevision/shared';
import { isLowConfidence, sortByConfidence } from '../../lib/detection';
import { SeverityScale } from '../SeverityScale';

export interface AnalysisReportBodyProps {
  photoUrl: string;
  lesions: DetectedLesion[];
  total: number;
  severity: Severity | null;
  isEstimate: boolean;
  modelConfidence?: number | null;
  modelIsLowConfidence?: boolean;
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

/**
 * Shared analysis result report used by both DetectResult and HistoryDetail:
 * numbered photo boxes, 4-segment SeverityScale, sorted 3-column "Daftar jerawat" grid
 * with "kurang pasti" flags, and gentle skincare next steps.
 */
export function AnalysisReportBody({
  photoUrl,
  lesions,
  total,
  severity,
  isEstimate,
  modelConfidence,
  modelIsLowConfidence,
  gradcamBase64,
  recommendationNote,
}: AnalysisReportBodyProps) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [showGradcam, setShowGradcam] = useState(false);

  const sortedLesions = useMemo(() => sortByConfidence(lesions), [lesions]);
  const sevLabel = severityLabelId(severity, total);
  const sevColors = severity && total > 0
    ? SEVERITY_META[severity]
    : { bg: '#ECFDF5', text: '#047857' };

  const showDoctorWarning =
    total > 0 && (severity === 'moderate' || severity === 'severe' || severity === 'very_severe');

  return (
    <div className="space-y-5">
      {/* Top Summary Card: Scanned Photo + Level */}
      <div className="flex gap-4 items-center">
        <div className="relative w-32 h-40 sm:w-36 sm:h-44 rounded-[22px] overflow-hidden bg-slate-100 shrink-0 shadow-xs border border-slate-100">
          {photoUrl ? (
            <>
              <img
                src={photoUrl}
                alt="Foto pemindaian"
                className="w-full h-full object-cover object-top"
              />
              {showGradcam && gradcamBase64 && (
                <img
                  src={`data:image/png;base64,${gradcamBase64}`}
                  alt="Peta area perhatian AI"
                  className="pointer-events-none absolute inset-0 w-full h-full object-cover object-top opacity-75"
                />
              )}
              {lesions.map((l) => {
                const active = selectedIdx === l.idx;
                const low = isLowConfidence(l);
                return (
                  <button
                    key={l.idx}
                    type="button"
                    onClick={() => setSelectedIdx((cur) => (cur === l.idx ? null : l.idx))}
                    aria-label={`Jerawat ${l.idx + 1}, keyakinan ${Math.round(l.det_confidence * 100)}%`}
                    style={{
                      left: `${l.bbox.x1 * 100}%`,
                      top: `${l.bbox.y1 * 100}%`,
                      width: `${Math.max(6, (l.bbox.x2 - l.bbox.x1) * 100)}%`,
                      height: `${Math.max(6, (l.bbox.y2 - l.bbox.y1) * 100)}%`,
                      borderStyle: low ? 'dashed' : 'solid',
                    }}
                    className={`absolute rounded-[3px] transition-all ${
                      active
                        ? 'z-20 border-2 border-[#2563EB] bg-blue-500/25 shadow-sm'
                        : 'z-10 border-[1.5px] border-[#4F46E5] bg-indigo-500/10'
                    }`}
                  >
                    <span
                      className={`tnum absolute -top-2 -right-2 w-3.5 h-3.5 rounded-full text-[8px] font-bold flex items-center justify-center leading-none shadow-xs ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-white/95 text-[#1E3A8A] ring-1 ring-[#4F46E5]/80'
                      }`}
                    >
                      {l.idx + 1}
                    </span>
                  </button>
                );
              })}

              {gradcamBase64 && (
                <button
                  type="button"
                  onClick={() => setShowGradcam((v) => !v)}
                  className={`absolute top-2 right-2 z-30 rounded-full px-2 py-0.5 text-[9px] font-bold backdrop-blur-xs flex items-center gap-1 shadow-xs ${
                    showGradcam
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-white/90 text-slate-700'
                  }`}
                >
                  <Layers className="w-2.5 h-2.5" aria-hidden />
                  <span>Peta AI</span>
                </button>
              )}

              <div className="pointer-events-none absolute bottom-2 left-2 z-20 bg-white/95 backdrop-blur-xs px-2 py-0.5 rounded-md shadow-xs">
                <span className="text-[9px] font-bold text-slate-800">Foto pemindaian</span>
              </div>
            </>
          ) : (
            <div className="w-full h-full bg-[#EEF4FF]/70 flex flex-col items-center justify-center p-3 text-center gap-1.5">
              <div className="w-10 h-10 rounded-full bg-white text-[#2563EB] flex items-center justify-center shadow-xs">
                <ScanFace className="w-5 h-5" aria-hidden />
              </div>
              <p className="text-[10px] font-semibold text-slate-700 leading-tight">
                Foto dijaga privat
              </p>
              <p className="text-[9px] text-slate-500 leading-tight">
                Tidak disimpan di server
              </p>
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
            {isEstimate ? 'ESTIMASI TINGKAT' : 'TINGKAT KEPARAHAN AI'}
          </p>
          <span
            className="inline-block text-xs font-bold px-3 py-0.5 rounded-full"
            style={{ backgroundColor: sevColors.bg, color: sevColors.text }}
          >
            {sevLabel}
          </span>

          <div className="pt-1">
            <span className="text-3xl font-black text-slate-900 tracking-tight tnum">
              {total}
            </span>
            <span className="text-xs text-slate-500 font-normal ml-1.5">jerawat</span>
          </div>

          <p className="text-xs text-slate-500 leading-snug pt-0.5">
            {severitySummaryText(severity, total)}
          </p>

          {!isEstimate && modelConfidence != null && total > 0 && (
            <p className="text-[10px] font-medium text-slate-500 tnum">
              Keyakinan tingkat AI: {Math.round(modelConfidence * 100)}%
              {modelIsLowConfidence ? ' (kurang pasti)' : ''}
            </p>
          )}
        </div>
      </div>

      {/* 4-Segment Severity Scale Bar */}
      {severity && total > 0 ? (
        <div className="pt-0.5">
          <SeverityScale severity={severity} total={isEstimate ? total : undefined} />
        </div>
      ) : (
        <div className="bg-emerald-50/70 rounded-2xl px-4 py-3 border border-emerald-100 text-xs text-emerald-800">
          Tidak ada titik jerawat yang terdeteksi AI. Hasil dipengaruhi cahaya dan sudut wajah.
        </div>
      )}

      {/* Daftar jerawat (3-column numbered confidence grid, matching Screenshot 5 left) */}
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
                const low = l.det_confidence < LOW_CONFIDENCE_THRESHOLD;
                return (
                  <button
                    key={l.idx}
                    type="button"
                    onClick={() => setSelectedIdx((cur) => (cur === l.idx ? null : l.idx))}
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
              Persentase adalah keyakinan AI per titik. Ketuk item untuk menyorot kotak pada foto.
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
