import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import Webcam from 'react-webcam';
import {
  ArrowLeft,
  Camera,
  Check,
  ImageUp,
  Info,
  RefreshCw,
  ScanLine,
  Zap,
  ZapOff,
} from 'lucide-react';
import {
  ApiRequestError,
  COPY,
  LOW_CONFIDENCE_THRESHOLD,
  type DetectedLesion,
} from '@acnevision/shared';
import { useScan } from '../store/scan';
import { useAuth } from '../store/auth';
import { useUi } from '../store/ui';
import { useSettings } from '../store/settings';
import { api } from '../lib/runtime';
import { frameToBlob, type CaptureCanvas } from '../lib/capture';
import { validatePhoto } from '../lib/photo';
import { loadFaceLandmarker, type LoadedLandmarker } from '../lib/faceLandmarker';
import {
  boundsOf,
  checkGaze,
  checkLighting,
  checkPositionInOval,
  type Check as GuideCheck,
  type CheckState,
  type OvalBounds,
  type Point,
} from '../lib/faceGuide';
import { drawMesh, emaAlpha, readMeshPref, smoothPoints, writeMeshPref } from '../lib/faceMesh';
import { FaceMeshIcon } from '../components/FaceMeshIcon';
import { CameraConsentView, CameraDeniedView } from '../components/scan/CameraPermissionViews';

const G = COPY.scan.guide;
const DETECT_INTERVAL_MS = 1000 / 12;
const MESH_DRAW_INTERVAL_MS = 1000 / 30;
const MESH_SMOOTH_TAU_MS = 45;
const MESH_FADE_MS = 220;
const REALTIME_DETECT_COOLDOWN_MS = 1100;

/**
 * Draws actual real-time AI detection boxes (returned by POST /detect mode="preview")
 * aligned to the `object-cover` stage coordinates. Never fabricates boxes locally.
 */
function drawRealtimeAiBoxes(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  vw: number,
  vh: number,
  lesions: readonly DetectedLesion[],
) {
  ctx.clearRect(0, 0, cw, ch);
  if (!cw || !ch || !vw || !vh || lesions.length === 0) return;

  const scale = Math.max(cw / vw, ch / vh);
  const displayedW = vw * scale;
  const displayedH = vh * scale;
  const offX = (cw - displayedW) / 2;
  const offY = (ch - displayedH) / 2;

  ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'middle';

  for (const lesion of lesions) {
    const x1 = offX + lesion.bbox.x1 * displayedW;
    const y1 = offY + lesion.bbox.y1 * displayedH;
    const w = Math.max(10, (lesion.bbox.x2 - lesion.bbox.x1) * displayedW);
    const h = Math.max(10, (lesion.bbox.y2 - lesion.bbox.y1) * displayedH);
    const low = lesion.det_confidence < LOW_CONFIDENCE_THRESHOLD;

    ctx.save();
    ctx.strokeStyle = '#2563EB';
    ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
    ctx.lineWidth = 1.75;
    if (low) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x1, y1, w, h, 4);
    } else {
      ctx.rect(x1, y1, w, h);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const label = `${Math.round(lesion.det_confidence * 100)}%`;
    const tagW = ctx.measureText(label).width + 6;
    const tagH = 14;
    const tagY = y1 > tagH + 3 ? y1 - tagH - 2 : y1 + h + 2;

    ctx.fillStyle = low ? '#64748B' : '#2563EB';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x1, tagY, tagW, tagH, 4);
    } else {
      ctx.rect(x1, tagY, tagW, tagH);
    }
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(label, x1 + 3, tagY + tagH / 2 + 0.5);
  }
}

export default function Scan() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useUi((s) => s.toast);
  const setPendingPhoto = useScan((s) => s.setPendingPhoto);
  const {
    cameraIntroSeen,
    setCameraIntroSeen,
    realtimeAiEnabled,
    setRealtimeAiEnabled,
  } = useSettings();

  const webcamRef = useRef<Webcam>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const ovalRef = useRef<HTMLDivElement>(null);
  const meshCanvasRef = useRef<HTMLCanvasElement>(null);
  const aiBoxCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const landmarkerRef = useRef<LoadedLandmarker | null>(null);

  const layoutRef = useRef<{ cw: number; ch: number; oval: OvalBounds }>({
    cw: 0,
    ch: 0,
    oval: { cx: 180, cy: 240, rx: 120, ry: 170 },
  });

  const [tab, setTab] = useState<'camera' | 'upload'>('camera');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraConsentGiven, setCameraConsentGiven] = useState(cameraIntroSeen);
  const [cameraPermissionDenied, setCameraPermissionDenied] = useState(false);
  const [camKey, setCamKey] = useState(0);
  const [camReady, setCamReady] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [drag, setDrag] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [meshOn, setMeshOn] = useState(readMeshPref);
  const meshOnRef = useRef(meshOn);
  meshOnRef.current = meshOn;

  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [landmarkerReady, setLandmarkerReady] = useState(false);
  const [landmarkerFailed, setLandmarkerFailed] = useState(false);
  const [faceDetected, setFaceDetected] = useState(false);
  const [isAligned, setIsAligned] = useState(false);
  const [lightingState, setLightingState] = useState<CheckState>('idle');
  const [alignmentHint, setAlignmentHint] = useState<string>(G.noFace);
  const [capturing, setCapturing] = useState(false);

  const [liveLesions, setLiveLesions] = useState<DetectedLesion[]>([]);
  const [liveFrameDims, setLiveFrameDims] = useState<{ vw: number; vh: number }>({ vw: 0, vh: 0 });
  const [aiBusy, setAiBusy] = useState(false);

  const prevUiRef = useRef({
    detected: false,
    aligned: false,
    lightingState: 'idle' as CheckState,
    hint: G.noFace as string,
  });

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    let active = true;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((res) => {
          if (!active) return;
          if (res.state === 'granted') {
            setCameraConsentGiven(true);
            setCameraPermissionDenied(false);
          } else if (res.state === 'denied') {
            setCameraPermissionDenied(true);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, []);

  // Load MediaPipe Face Landmarker lazily
  useEffect(() => {
    let cancelled = false;
    loadFaceLandmarker().then(
      (loaded) => {
        if (cancelled) loaded.landmarker.close();
        else {
          landmarkerRef.current = loaded;
          setLandmarkerReady(true);
        }
      },
      () => {
        if (!cancelled) setLandmarkerFailed(true);
      },
    );
    return () => {
      cancelled = true;
      if (landmarkerRef.current) {
        landmarkerRef.current.landmarker.close();
        landmarkerRef.current = null;
      }
    };
  }, []);

  // Measure container & oval bounds on resize (zero forced reflow inside animation loop)
  useEffect(() => {
    if (tab !== 'camera' || !cameraConsentGiven || cameraPermissionDenied) return;
    const stage = stageRef.current;
    const oval = ovalRef.current;
    const meshCanvas = meshCanvasRef.current;
    const aiCanvas = aiBoxCanvasRef.current;
    if (!stage || !oval) return;

    const measure = () => {
      const sRect = stage.getBoundingClientRect();
      const oRect = oval.getBoundingClientRect();
      const cw = sRect.width;
      const ch = sRect.height;
      if (cw > 0 && ch > 0) {
        layoutRef.current = {
          cw,
          ch,
          oval: {
            cx: oRect.width > 0 ? oRect.left - sRect.left + oRect.width / 2 : cw / 2,
            cy: oRect.height > 0 ? oRect.top - sRect.top + oRect.height / 2 : ch / 2,
            rx: oRect.width > 0 ? oRect.width / 2 : cw * 0.36,
            ry: oRect.height > 0 ? oRect.height / 2 : ch * 0.36,
          },
        };
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        for (const c of [meshCanvas, aiCanvas]) {
          if (!c) continue;
          c.width = Math.round(cw * dpr);
          c.height = Math.round(ch * dpr);
          const ctx = c.getContext('2d');
          if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      }
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(stage);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [tab, cameraConsentGiven, cameraPermissionDenied]);

  const meshVisible = meshOn && faceDetected && pageVisible && tab === 'camera';
  useEffect(() => {
    if (meshVisible) return;
    const canvas = meshCanvasRef.current;
    const id = setTimeout(() => {
      canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    }, MESH_FADE_MS);
    return () => clearTimeout(id);
  }, [meshVisible]);

  // Clear real-time AI canvas when toggled off or switching tab
  useEffect(() => {
    if (realtimeAiEnabled && tab === 'camera') return;
    setLiveLesions([]);
    setAiBusy(false);
    const canvas = aiBoxCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      const { cw, ch } = layoutRef.current;
      ctx.clearRect(0, 0, cw || canvas.width, ch || canvas.height);
    }
  }, [realtimeAiEnabled, tab]);

  // Redraw actual AI bounding boxes whenever detector results update
  useEffect(() => {
    const canvas = aiBoxCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { cw, ch } = layoutRef.current;
    if (!realtimeAiEnabled || tab !== 'camera') {
      ctx.clearRect(0, 0, cw || canvas.width, ch || canvas.height);
      return;
    }
    drawRealtimeAiBoxes(ctx, cw, ch, liveFrameDims.vw, liveFrameDims.vh, liveLesions);
  }, [liveLesions, liveFrameDims, realtimeAiEnabled, tab]);

  // MediaPipe Face Landmarker loop: drives oval alignment checks & smooth 468-point Face Mesh
  useEffect(() => {
    if (tab !== 'camera' || !cameraConsentGiven || cameraPermissionDenied || capturing || !landmarkerReady) return;

    let lastDetectTime = 0;
    let lastLightTime = 0;
    let lastDrawTime = 0;
    let lastVideoTime = -1;
    let targetMesh: Point[] | null = null;
    let shownMesh: Point[] | null = null;
    let latestLight: GuideCheck = { state: 'ok' };

    const scratch = document.createElement('canvas');
    scratch.width = 24;
    scratch.height = 24;
    const sctx = scratch.getContext('2d', { willReadFrequently: true });

    const commitUiIfChanged = (
      detected: boolean,
      aligned: boolean,
      lState: CheckState,
      hint: string,
    ) => {
      const p = prevUiRef.current;
      if (p.detected !== detected) { p.detected = detected; setFaceDetected(detected); }
      if (p.aligned !== aligned) { p.aligned = aligned; setIsAligned(aligned); }
      if (p.lightingState !== lState) { p.lightingState = lState; setLightingState(lState); }
      if (p.hint !== hint) { p.hint = hint; setAlignmentHint(hint); }
    };

    let raf = 0;
    const tick = (time: number) => {
      raf = requestAnimationFrame(tick);
      const video = webcamRef.current?.video;
      const loaded = landmarkerRef.current;
      const { cw, ch, oval } = layoutRef.current;
      if (!video || !loaded || video.readyState < 2 || !cw || !ch) return;

      if (time - lastDetectTime >= DETECT_INTERVAL_MS && video.currentTime !== lastVideoTime) {
        lastDetectTime = time;
        lastVideoTime = video.currentTime;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (vw > 0 && vh > 0) {
          try {
            const result = loaded.landmarker.detectForVideo(video, time);
            const face = result.faceLandmarks?.[0];
            const matrix = result.facialTransformationMatrixes?.[0]?.data;

            if (!face || face.length === 0) {
              targetMesh = null;
              shownMesh = null;
              commitUiIfChanged(false, false, 'idle', G.noFace);
            } else {
              const isMirrored = facingMode === 'user';
              const scale = Math.max(cw / vw, ch / vh);
              const displayedW = vw * scale;
              const displayedH = vh * scale;
              const offX = (cw - displayedW) / 2;
              const offY = (ch - displayedH) / 2;

              const toStage = (p: { x: number; y: number }): Point => {
                const px = offX + p.x * displayedW;
                const py = offY + p.y * displayedH;
                return { x: isMirrored ? cw - px : px, y: py };
              };

              const pts = face.map(toStage);
              targetMesh = pts;

              const topHead = pts[10];
              const chinTip = pts[152];
              const headSpanPx = topHead && chinTip
                ? Math.hypot(topHead.x - chinTip.x, topHead.y - chinTip.y)
                : undefined;

              const posCheck = checkPositionInOval(pts, oval, headSpanPx);
              const gazeCheck = checkGaze(matrix);

              if (sctx && time - lastLightTime >= 250) {
                lastLightTime = time;
                const vb = boundsOf(face.map((p) => ({ x: p.x * vw, y: p.y * vh })));
                const sx = Math.max(0, vb.minX + vb.width * 0.2);
                const sy = Math.max(0, vb.minY + vb.height * 0.2);
                const sw = Math.min(vw - sx, vb.width * 0.6);
                const sh = Math.min(vh - sy, vb.height * 0.6);
                if (sw > 4 && sh > 4) {
                  sctx.drawImage(video, sx, sy, sw, sh, 0, 0, 24, 24);
                  latestLight = checkLighting(sctx.getImageData(0, 0, 24, 24).data);
                }
              }

              const alignedNow =
                posCheck.state === 'ok' &&
                gazeCheck.state !== 'bad' &&
                latestLight.state === 'ok';

              const nextHint =
                posCheck.state === 'bad'
                  ? posCheck.hint || G.noFace
                  : gazeCheck.state === 'bad'
                  ? gazeCheck.hint || G.gazeBad
                  : latestLight.state === 'bad'
                  ? latestLight.hint || G.lightingDark
                  : 'Posisi sudah pas, diam sebentar lalu ambil foto';

              commitUiIfChanged(true, alignedNow, latestLight.state, nextHint);
            }
          } catch {
            // recover gracefully on dropped frame
          }
        }
      }

      const mctx = meshCanvasRef.current?.getContext('2d');
      if (mctx && meshOnRef.current && targetMesh && !document.hidden) {
        if (time - lastDrawTime >= MESH_DRAW_INTERVAL_MS) {
          shownMesh = smoothPoints(
            shownMesh,
            targetMesh,
            shownMesh ? emaAlpha(time - lastDrawTime, MESH_SMOOTH_TAU_MS) : 1,
          );
          lastDrawTime = time;
          mctx.clearRect(0, 0, cw, ch);
          drawMesh(mctx, shownMesh, loaded.mesh, loaded.features);
        }
      } else {
        shownMesh = null;
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [tab, cameraConsentGiven, cameraPermissionDenied, capturing, facingMode, landmarkerReady]);

  // Real-time AI Detection loop (calls real POST /detect mode="preview" without saving history)
  useEffect(() => {
    if (
      tab !== 'camera' ||
      !cameraConsentGiven ||
      cameraPermissionDenied ||
      !camReady ||
      !realtimeAiEnabled ||
      capturing ||
      !pageVisible
    ) {
      return;
    }

    if (landmarkerReady && !faceDetected) {
      setLiveLesions([]);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let activeAbort: AbortController | null = null;
    const previewCanvas = document.createElement('canvas');

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(runOnce, delayMs);
    };

    const runOnce = async () => {
      if (cancelled) return;
      const video = webcamRef.current?.video;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        scheduleNext(500);
        return;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      activeAbort = new AbortController();
      setAiBusy(true);

      try {
        const blob = await frameToBlob(video, {
          mirrored: facingMode === 'user',
          quality: 0.72,
          maxDimension: 640,
          makeCanvas: () => previewCanvas as unknown as CaptureCanvas,
        });
        if (cancelled) return;

        const file = new File([blob], 'preview.jpg', { type: 'image/jpeg' });
        const result = await api.detect(file, {
          source: 'mobile',
          input_method: 'camera',
          mode: 'preview',
          skipAuth: true,
          signal: activeAbort.signal,
        });
        if (cancelled) return;

        setLiveFrameDims({ vw, vh });
        setLiveLesions(result.lesions);
        scheduleNext(REALTIME_DETECT_COOLDOWN_MS);
      } catch (err) {
        if (cancelled || activeAbort.signal.aborted) return;
        if (err instanceof ApiRequestError && err.status === 429) {
          setRealtimeAiEnabled(false);
          toast('Batas deteksi langsung tercapai, deteksi real-time dinonaktifkan sementara.', 'error');
          return;
        }
        scheduleNext(2400);
      } finally {
        if (!cancelled) setAiBusy(false);
      }
    };

    scheduleNext(300);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      activeAbort?.abort();
      setAiBusy(false);
    };
  }, [
    tab,
    cameraConsentGiven,
    cameraPermissionDenied,
    camReady,
    realtimeAiEnabled,
    capturing,
    pageVisible,
    landmarkerReady,
    faceDetected,
    facingMode,
    setRealtimeAiEnabled,
    toast,
  ]);

  const canCapture = landmarkerFailed
    ? !cameraPermissionDenied && camReady
    : faceDetected && isAligned && !cameraPermissionDenied && camReady;

  const handleToggleMesh = () => {
    const next = !meshOn;
    setMeshOn(next);
    writeMeshPref(next);
  };

  const handleToggleFlash = async () => {
    const next = !flashOn;
    setFlashOn(next);
    const stream = webcamRef.current?.video?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks?.()[0];
    if (track && 'applyConstraints' in track) {
      try {
        await track.applyConstraints({
          advanced: [{ torch: next } as MediaTrackConstraintSet],
        });
      } catch {
        // Torch unsupported on front camera
      }
    }
  };

  const handleCapture = useCallback(async () => {
    if (!canCapture) {
      toast(alignmentHint || G.noFace, 'error');
      return;
    }
    const video = webcamRef.current?.video;
    if (!video || video.readyState < 2) {
      toast('Kamera belum siap. Tunggu sebentar.', 'error');
      return;
    }

    setCapturing(true);
    setShutterFlash(true);

    try {
      const getCachedCanvas = (): CaptureCanvas => {
        if (!captureCanvasRef.current) {
          captureCanvasRef.current = document.createElement('canvas');
        }
        return captureCanvasRef.current as unknown as CaptureCanvas;
      };

      const blob = await frameToBlob(video, {
        mirrored: facingMode === 'user',
        quality: 0.85,
        maxDimension: 1280,
        makeCanvas: getCachedCanvas,
      });
      const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const previewUrl = URL.createObjectURL(file);
      setPendingPhoto({ file, previewUrl, source: 'camera', originalFile: file });
      navigate('/scan/preview');
    } catch {
      setShutterFlash(false);
      setCapturing(false);
      toast('Gagal mengambil gambar dari kamera. Silakan coba lagi.', 'error');
    }
  }, [alignmentHint, canCapture, facingMode, navigate, setPendingPhoto, toast]);

  const handlePickedFile = (file: File) => {
    const problem = validatePhoto(file);
    if (problem) {
      setUploadError(COPY.scan[problem]);
      return;
    }
    setUploadError(null);
    const previewUrl = URL.createObjectURL(file);
    setPendingPhoto({ file, previewUrl, source: 'gallery', originalFile: file });
    navigate('/scan/preview');
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handlePickedFile(file);
  };

  const handleAllowCamera = () => {
    setCameraIntroSeen(true);
    setCameraConsentGiven(true);
    setCameraPermissionDenied(false);
    setCamReady(false);
    setCamKey((k) => k + 1);
  };

  const retryCameraPermission = () => {
    setCameraPermissionDenied(false);
    setCameraConsentGiven(true);
    setCamReady(false);
    setCamKey((k) => k + 1);
  };

  const goBackHome = () => navigate(user ? '/dashboard' : '/');

  const galleryInput = (
    <input
      type="file"
      ref={fileInputRef}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) handlePickedFile(f);
      }}
      accept="image/jpeg,image/png,image/webp"
      className="hidden"
    />
  );

  if (tab === 'camera' && cameraPermissionDenied) {
    return (
      <>
        {galleryInput}
        <CameraDeniedView
          onBack={goBackHome}
          onRetryCamera={retryCameraPermission}
          onPickGallery={() => setTab('upload')}
          onGoHome={goBackHome}
        />
      </>
    );
  }

  if (tab === 'camera' && !cameraConsentGiven) {
    return (
      <>
        {galleryInput}
        <CameraConsentView
          onBack={goBackHome}
          onAllowCamera={handleAllowCamera}
          onPickGallery={() => setTab('upload')}
        />
      </>
    );
  }

  const ovalTone = canCapture
    ? meshVisible
      ? 'border-green-500/65 shadow-[0_0_16px_rgba(34,197,94,0.3)]'
      : 'border-green-500 shadow-[0_0_16px_rgba(34,197,94,0.3)]'
    : faceDetected
    ? meshVisible
      ? 'border-amber-400/65'
      : 'border-amber-400'
    : 'border-white/85';

  return (
    <div className="flex-1 flex flex-col justify-between bg-white text-slate-900 overflow-hidden select-none">
      {galleryInput}

      {/* Top Header + Segmented Source Tabs (Kamera | Unggah) */}
      <div className="px-4 pt-3 pb-2.5 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={goBackHome}
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="Kembali"
            >
              <ArrowLeft className="w-5 h-5 stroke-[2.2]" />
            </button>
            <h1 className="text-[17px] font-bold text-slate-900">Pindai wajah</h1>
          </div>

          {tab === 'camera' && (
            <button
              type="button"
              onClick={() => setRealtimeAiEnabled(!realtimeAiEnabled)}
              aria-pressed={realtimeAiEnabled}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold border transition-colors ${
                realtimeAiEnabled
                  ? 'bg-[#EEF4FF] border-blue-200 text-[#2563EB]'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  realtimeAiEnabled
                    ? aiBusy
                      ? 'bg-[#2563EB] animate-ping'
                      : 'bg-[#2563EB]'
                    : 'bg-slate-400'
                }`}
              />
              <ScanLine className="w-3.5 h-3.5" aria-hidden />
              <span>Deteksi AI: {realtimeAiEnabled ? 'Aktif' : 'Mati'}</span>
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label={COPY.scan.tabsLabel}
          className="inline-grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'camera'}
            onClick={() => { setUploadError(null); setTab('camera'); }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-all ${
              tab === 'camera' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Camera className="w-3.5 h-3.5" aria-hidden />
            <span>{COPY.scan.tabCamera}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'upload'}
            onClick={() => { setUploadError(null); setTab('upload'); }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-all ${
              tab === 'upload' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <ImageUp className="w-3.5 h-3.5" aria-hidden />
            <span>{COPY.scan.tabUpload}</span>
          </button>
        </div>
      </div>

      {/* Center Stage */}
      {tab === 'camera' ? (
        <div
          ref={stageRef}
          className="relative mx-4 flex-1 min-h-0 rounded-[24px] overflow-hidden bg-slate-950 border border-slate-200/70 shadow-sm"
        >
          <Webcam
            key={camKey}
            ref={webcamRef}
            audio={false}
            screenshotFormat="image/jpeg"
            videoConstraints={{
              facingMode,
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }}
            onUserMedia={() => setCamReady(true)}
            onUserMediaError={() => setCameraPermissionDenied(true)}
            mirrored={facingMode === 'user'}
            className="absolute inset-0 w-full h-full object-cover"
          />

          {!camReady && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-900/75 text-white text-xs font-medium z-10">
              {COPY.scan.cameraLoading}
            </div>
          )}

          {shutterFlash && (
            <div className="absolute inset-0 bg-white/80 z-30 pointer-events-none transition-opacity duration-150" />
          )}

          {/* Layer 1: Smooth MediaPipe 468-point Face Mesh overlay (CSS opacity fade; never in captured photo) */}
          <canvas
            ref={meshCanvasRef}
            className={`pointer-events-none absolute inset-0 w-full h-full z-10 transition-opacity duration-200 ease-out ${
              meshVisible ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Layer 2: Real-time AI Detection Boxes from POST /detect (mode="preview") */}
          <canvas
            ref={aiBoxCanvasRef}
            className="pointer-events-none absolute inset-0 w-full h-full z-[15]"
          />

          {/* Dashed oval guide */}
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4" aria-hidden>
            <div
              ref={ovalRef}
              className={`aspect-[3/4] h-[76%] rounded-[50%] border-2 border-dashed transition-colors duration-200 ${ovalTone}`}
            />
          </div>

          {/* Top-left Camera Controls & Real-time Count */}
          <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCamReady(false);
                setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
              }}
              className="h-9 w-9 rounded-full bg-white/90 backdrop-blur-md text-slate-700 hover:bg-white shadow-xs flex items-center justify-center transition-colors"
              aria-label="Balik kamera"
              title="Balik kamera"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleToggleFlash}
              className={`h-9 w-9 rounded-full backdrop-blur-md shadow-xs flex items-center justify-center transition-colors ${
                flashOn ? 'bg-amber-100 text-amber-700' : 'bg-white/90 text-slate-700 hover:bg-white'
              }`}
              aria-label="Lampu flash"
              title="Lampu flash"
            >
              {flashOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
            </button>

            {realtimeAiEnabled && camReady && (
              <div className="h-9 px-2.5 rounded-full bg-white/90 backdrop-blur-md text-slate-800 shadow-xs flex items-center gap-1.5 text-[11px] font-bold tnum">
                <span className={`w-1.5 h-1.5 rounded-full ${aiBusy ? 'bg-[#2563EB] animate-ping' : 'bg-emerald-500'}`} />
                <span>{liveLesions.length} terdeteksi</span>
              </div>
            )}
          </div>

          {/* Top-right Face Mesh Toggle Button ("Jaring wajah" matching Screenshot 4) */}
          {landmarkerReady && (
            <button
              type="button"
              onClick={handleToggleMesh}
              aria-pressed={meshOn}
              aria-label={meshOn ? G.meshHide : G.meshShow}
              className={`absolute top-3 right-3 z-20 inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md shadow-xs transition-all active:scale-[0.97] ${
                meshOn
                  ? 'bg-white/95 text-slate-800 ring-1 ring-blue-200'
                  : 'bg-white/80 text-slate-500'
              }`}
            >
              <FaceMeshIcon size={16} className={`shrink-0 ${meshOn ? 'opacity-100 text-[#2563EB]' : 'opacity-60'}`} />
              <span>{G.meshLabel}</span>
            </button>
          )}

          {/* Bottom-center Status Pill (matching Screenshot 4) */}
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
            {!landmarkerReady && !landmarkerFailed ? (
              <p className="bg-white/90 backdrop-blur-md text-slate-600 rounded-full px-3.5 py-1.5 text-xs font-medium shadow-xs">
                {G.loading}
              </p>
            ) : canCapture ? (
              <p className="flex max-w-full items-center gap-1.5 rounded-full border border-green-200 bg-green-50/95 px-3.5 py-1.5 text-center text-xs font-medium text-green-800 shadow-xs">
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{alignmentHint}</span>
              </p>
            ) : (
              <p
                className={`flex max-w-full items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-center text-xs font-medium shadow-xs ${
                  faceDetected || lightingState === 'bad'
                    ? 'border-amber-200 bg-amber-50/95 text-amber-800'
                    : 'border-slate-200 bg-white/90 text-slate-700'
                }`}
              >
                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{alignmentHint}</span>
              </p>
            )}
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={handleDrop}
          className={`mx-4 flex-1 min-h-[320px] rounded-[24px] border-2 border-dashed flex flex-col items-center justify-center gap-3 p-6 text-center transition-colors ${
            drag ? 'border-[#2563EB] bg-blue-50/70' : 'border-slate-300 bg-slate-50/70'
          }`}
        >
          <div className="w-12 h-12 rounded-2xl bg-[#EEF4FF] text-[#2563EB] flex items-center justify-center">
            <ImageUp className="w-6 h-6" aria-hidden />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-800">{COPY.scan.uploadTitle}</p>
            <p className="text-xs text-slate-500">{COPY.scan.uploadHint}</p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="bg-[#2563EB] hover:bg-blue-700 active:scale-[0.98] text-white text-sm font-semibold px-6 py-3 rounded-2xl shadow-md shadow-blue-500/20 transition-all"
          >
            {COPY.scan.uploadPick}
          </button>
          {uploadError && (
            <p role="alert" className="text-xs font-semibold text-red-600 pt-1">
              {uploadError}
            </p>
          )}
        </div>
      )}

      {/* Bottom Action Bar */}
      <div className="px-4 pt-3 pb-5 bg-white shrink-0 space-y-1.5">
        {tab === 'camera' ? (
          <>
            <button
              type="button"
              onClick={handleCapture}
              disabled={!canCapture || capturing}
              aria-disabled={!canCapture || capturing}
              className={`w-full py-3.5 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 transition-all ${
                canCapture && !capturing
                  ? 'bg-[#2563EB] hover:bg-blue-700 active:scale-[0.99] text-white shadow-lg shadow-blue-500/20'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Camera className="w-4 h-4" aria-hidden />
              <span>{capturing ? 'Memproses...' : COPY.scan.capture}</span>
            </button>
            <p className="text-[11px] text-slate-400 text-center">
              {canCapture
                ? 'Tekan Ambil Foto untuk melanjutkan ke pratinjau.'
                : 'Posisikan wajah pas di dalam oval agar tombol aktif.'}
            </p>
          </>
        ) : (
          <p className="text-[11px] text-slate-400 text-center py-1">
            Foto dari galeri akan ditampilkan di pratinjau sebelum dianalisis.
          </p>
        )}
      </div>
    </div>
  );
}
