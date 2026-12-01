"""
B2 — Endpoint /detect dengan inferensi model lokal
B3 — Endpoint /analyze (opsional, lesions dari server model)
B4 — Simpan hasil ke database setelah setiap deteksi berhasil
B5 — Ambang Hayashi identik dengan server model
B6 — /scans, /scans/{id}, /scans/trend
B7 — /admin/model-stats dari GET /api/v1/health server model

ARSITEKTUR:
  Aplikasi → Backend (repo ini, inferensi YOLO lokal) → Database

Permintaan tanpa token diproses sebagai guest; token yang diberikan tetap
harus lolos validasi Supabase sebelum gambar diteruskan ke inferensi.
"""
import time
import uuid
import io
from typing import Any, Dict, Literal, Optional

import httpx
from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from pydantic import BaseModel
from urllib.parse import urlparse

from app.core.config import get_settings
from app.core.logger import logger
from app.core.dependencies import get_current_user, get_optional_user
from app.core.rate_limit import apply_rate_limit, client_ip
from app.models.classification_model import get_classifier
from app.core.supabase_jwt import (
    verify_supabase_admin,
    verify_supabase_jwt,
)
from app.models.detection_model import ModelUnavailableError, inference_engine
from app.models.scan_db import scan_repository
from app.schemas.analyze import AnalyzeResponse, AnalyzeSummary, GradcamResponse
from app.schemas.classification import Classification, ModelInfoEntry
from app.services.gradcam import gradcam_overlay_png_base64
from app.utils.image_ops import InvalidImageError, decode_image_bytes
from PIL import Image

settings = get_settings()
router = APIRouter(tags=["Acne Detection & Scan History"])

# Override runtime URL server model (B8 — sampai named tunnel tersedia)
_runtime_model_url: Optional[str] = None

DISCLAIMER = (
    "Hasil ini merupakan analisis AI dan bukan diagnosis medis. "
    "Konsultasikan ke dokter kulit untuk penanganan yang tepat."
)
ADVICE = (
    "Jika ada jerawat yang terasa nyeri, terasa dalam di bawah kulit, atau tidak membaik, "
    "konsultasikan ke dokter kulit."
)
GUEST_UPGRADE = {
    "message": "Masuk untuk melihat analisis lengkap.",
    "unlocks": [
        "Tingkat keparahan dari model AI",
        "Tingkat keyakinan AI",
        "Visualisasi Grad-CAM",
        "Rekomendasi perawatan dari AI",
        "Simpan dan riwayat analisis",
    ],
}


class ModelUrlUpdate(BaseModel):
    model_url: str


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _model_url() -> str:
    """
    URL server model selalu dari env (atau override runtime B8) — JANGAN di-hardcode.
    URL quick tunnel berubah setiap server model dinyalakan ulang.
    Minta URL terbaru dari tim model dan perbarui ACNE_MODEL_URL di .env atau PUT /admin/model-url.
    """
    raw = _runtime_model_url if _runtime_model_url is not None else settings.ACNE_MODEL_URL
    url = raw.strip().rstrip("/")
    if not url:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": {"code": "MODEL_NOT_CONFIGURED", "message": "ACNE_MODEL_URL belum dikonfigurasi."}},
        )
    return url


def hayashi_severity(total: int) -> Optional[str]:
    """
    B5 — Ambang Hayashi, identik dengan server model (dan SEVERITY_THRESHOLDS di classes.ts).
    0 lesi → None, 1–5 → mild, 6–20 → moderate, 21–50 → severe, >50 → very_severe.
    JANGAN ubah ambang ini tanpa koordinasi dengan tim model.
    """
    if total == 0:
        return None
    if total <= 5:
        return "mild"
    if total <= 20:
        return "moderate"
    if total <= 50:
        return "severe"
    return "very_severe"


async def _save_scan(user_id: str, result: Dict[str, Any], filename: Optional[str]) -> None:
    try:
        await run_in_threadpool(
            scan_repository.save,
            user_id=user_id,
            detection_result=result,
            original_filename=filename,
        )
    except Exception as exc:
        logger.exception("Failed to persist successful inference result")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": {
                    "code": "SCAN_SAVE_FAILED",
                    "message": "Deteksi berhasil, tetapi hasilnya gagal disimpan. Silakan coba lagi.",
                }
            },
        ) from exc


# ---------------------------------------------------------------------------
# B2 — POST /detect
# ---------------------------------------------------------------------------

@router.post(
    "/detect",
    status_code=status.HTTP_200_OK,
    summary="Deteksi jerawat dengan model lokal",
    description=(
        "Menerima gambar, memprosesnya dengan YOLO lokal (opsional SAHI), "
        "dan menyimpan hasil untuk pengguna yang terautentikasi. Guest juga didukung."
    ),
)
async def detect(
    request: Request,
    response: Response,
    image: UploadFile = File(..., description="Gambar JPEG/PNG/WEBP sesuai batas upload server"),
    mode: Literal["capture", "preview"] = Form("capture"),
    source: Literal["web", "mobile"] = Form("web"),
    input_method: Literal["camera", "upload"] = Form("upload"),
    user: Optional[Dict[str, Any]] = Depends(get_optional_user),
):
    audience = "USER" if user is not None else "GUEST"
    subject = f"user:{user['id']}" if user is not None else f"ip:{client_ip(request)}"
    limit = getattr(
        settings,
        f"RATE_LIMIT_DETECT_{mode.upper()}_{audience}_PER_HOUR",
    )
    apply_rate_limit(request, response, f"detect:{mode}:{subject}", limit, 3600)

    """
    POST /detect

    - Validasi JWT Supabase: dilakukan via Depends(verify_supabase_jwt) — B1
    - Jalankan inferensi YOLO lokal; gunakan SAHI hanya bila dikonfigurasi untuk capture.
    - Bbox pada respons dinormalisasi ke rentang 0-1 untuk klien mobile.
    - Simpan hasil hanya untuk pengguna yang terautentikasi.
    """
    data = await image.read(settings.max_upload_size_bytes + 1)
    if len(data) > settings.max_upload_size_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={
                "error": {
                    "code": "FILE_TOO_LARGE",
                    "message": f"Ukuran file maksimal {settings.MAX_UPLOAD_SIZE_MB} MB.",
                }
            },
        )
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": {"code": "FILE_REQUIRED", "message": "File gambar wajib disertakan."}},
        )

    try:
        decoded_image, width, height = decode_image_bytes(
            data,
            max_pixels=settings.MAX_IMAGE_PIXELS,
        )
    except InvalidImageError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": {"code": "INVALID_IMAGE", "message": str(exc)}},
        ) from exc

    if inference_engine.model is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": {
                    "code": "MODEL_UNAVAILABLE",
                    "message": "Model deteksi lokal belum dimuat. Periksa file bobot model.",
                }
            },
        )

    started = time.perf_counter()
    try:
        prediction = await run_in_threadpool(
            inference_engine.predict,
            decoded_image,
            use_sahi=settings.MODEL_USE_SAHI and mode == "capture",
        )
    except ModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": {
                    "code": "MODEL_UNAVAILABLE",
                    "message": "Model deteksi lokal belum dimuat. Periksa file bobot model.",
                }
            },
        ) from exc
    detection_ms = int((time.perf_counter() - started) * 1000)

    total_lesions = prediction["count"]
    is_guest = user is None
    result = {
        "detection_id": str(uuid.uuid4()),
        "is_guest": is_guest,
        "image": {"width": width, "height": height},
        "lesions": [
            {
                "idx": index,
                "bbox": {
                    "x1": box[0],
                    "y1": box[1],
                    "x2": box[2],
                    "y2": box[3],
                },
                "det_confidence": prediction["confidences"][index],
                "label": prediction["labels"][index],
            }
            for index, box in enumerate(prediction["norm_boxes"])
        ],
        "summary": {
            "total_lesions": total_lesions,
            "severity": hayashi_severity(total_lesions),
            "severity_is_estimate": True,
        },
        "timing_ms": {"detection": detection_ms},
        "model_info": {
            "detection": {
                "name": inference_engine.model_name,
                "version": inference_engine.version,
            }
        },
        "disclaimer": DISCLAIMER,
        "advice": ADVICE,
        "upgrade": GUEST_UPGRADE if is_guest else None,
    }

    if user is not None:
        await _save_scan(user["sub"], result, image.filename)

    return result


# ---------------------------------------------------------------------------
# B3 — POST /analyze (opsional)
# ---------------------------------------------------------------------------

@router.post(
    "/analyze",
    status_code=status.HTTP_200_OK,
    response_model=AnalyzeResponse,
    summary="Analisis jerawat dengan deteksi dan klasifikasi",
)
async def analyze(
    request: Request,
    response: Response,
    image: UploadFile = File(...),
    source: Literal["web", "mobile"] = Form("web"),
    input_method: Literal["camera", "upload"] = Form("upload"),
    include_gradcam: bool = Form(False),
    user: Dict[str, Any] = Depends(get_current_user),
):
    apply_rate_limit(
        request,
        response,
        f"analyze:user:{user['sub']}",
        settings.RATE_LIMIT_ANALYZE_PER_HOUR,
        3600,
    )

    data = await image.read(settings.max_upload_size_bytes + 1)
    if len(data) > settings.max_upload_size_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={
                "error": {
                    "code": "FILE_TOO_LARGE",
                    "message": f"Ukuran file maksimal {settings.MAX_UPLOAD_SIZE_MB} MB.",
                }
            },
        )
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": {"code": "FILE_REQUIRED", "message": "File gambar wajib disertakan."}},
        )

    try:
        decoded_image, width, height = decode_image_bytes(
            data,
            max_pixels=settings.MAX_IMAGE_PIXELS,
        )
    except InvalidImageError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": {"code": "INVALID_IMAGE", "message": str(exc)}},
        ) from exc

    classifier = get_classifier()
    if classifier is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": {
                    "code": "MODEL_UNAVAILABLE",
                    "message": "Model klasifikasi belum siap. Periksa file bobot model.",
                }
            },
        )
    if inference_engine.model is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": {
                    "code": "MODEL_UNAVAILABLE",
                    "message": "Model deteksi lokal belum dimuat. Periksa file bobot model.",
                }
            },
        )

    started = time.perf_counter()
    detection_started = time.perf_counter()
    try:
        prediction = await run_in_threadpool(
            inference_engine.predict,
            decoded_image,
            use_sahi=settings.MODEL_USE_SAHI,
        )
    except ModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error": {
                    "code": "MODEL_UNAVAILABLE",
                    "message": "Model deteksi lokal belum dimuat. Periksa file bobot model.",
                }
            },
        ) from exc
    detection_ms = int((time.perf_counter() - detection_started) * 1000)

    lesions = [
        {
            "idx": index,
            "bbox": {
                "x1": box[0],
                "y1": box[1],
                "x2": box[2],
                "y2": box[3],
            },
            "det_confidence": prediction["confidences"][index],
        }
        for index, box in enumerate(prediction["norm_boxes"])
    ]

    classification_result = None
    gradcam = None
    classification_ms = None
    if lesions:
        classification_started = time.perf_counter()
        classification_result = await run_in_threadpool(classifier.predict, decoded_image)
        classification_ms = int((time.perf_counter() - classification_started) * 1000)
        if include_gradcam:
            gradcam = await run_in_threadpool(
                gradcam_overlay_png_base64,
                classifier,
                decoded_image,
                settings.GRADCAM_MAX_SIDE,
            )

    analysis_id = str(uuid.uuid4())
    cached_image = decoded_image
    longest_side = max(decoded_image.size)
    if longest_side > settings.ANALYSIS_CACHE_MAX_SIDE:
        scale = settings.ANALYSIS_CACHE_MAX_SIDE / longest_side
        cached_image = decoded_image.resize(
            (
                max(1, round(decoded_image.width * scale)),
                max(1, round(decoded_image.height * scale)),
            ),
            Image.Resampling.LANCZOS,
        )
    image_buffer = io.BytesIO()
    cached_image.save(image_buffer, format="JPEG", quality=88, optimize=True)
    request.app.state.image_cache.put(
        analysis_id,
        {
            "user_id": user["sub"],
            "jpeg": image_buffer.getvalue(),
            "has_classification": classification_result is not None,
            "gradcam": gradcam,
        },
    )

    total_ms = int((time.perf_counter() - started) * 1000)
    model_info = {
        "detection": ModelInfoEntry(
            name=inference_engine.model_name,
            version=inference_engine.version,
        )
    }
    classification = None
    timing_ms = {"detection": detection_ms, "total": total_ms}
    if classification_result is not None:
        model_info["classification"] = ModelInfoEntry(
            name=classifier.name,
            version=classifier.version,
        )
        classification = Classification(
            severity=classification_result.severity,
            confidence=classification_result.confidence,
            probabilities=classification_result.probabilities,
            is_low_confidence=classification_result.is_low_confidence,
            gradcam_png_base64=gradcam,
        )
        timing_ms["classification"] = classification_ms

    result = AnalyzeResponse(
        analysis_id=analysis_id,
        is_guest=False,
        image={"width": width, "height": height},
        lesions=lesions,
        summary=AnalyzeSummary(total_lesions=len(lesions)),
        classification=classification,
        timing_ms=timing_ms,
        model_info=model_info,
        disclaimer=DISCLAIMER,
    )

    saved_result = {
        "detection_id": analysis_id,
        "is_guest": False,
        "image": {"width": width, "height": height},
        "lesions": lesions,
        "summary": {
            "total_lesions": len(lesions),
            "severity": classification.severity if classification else None,
            "severity_is_estimate": False,
            "severity_confidence": classification.confidence if classification else None,
            "severity_is_low_confidence": (
                classification.is_low_confidence if classification else False
            ),
        },
        "model_info": {"detection": {"version": inference_engine.version}},
    }
    await _save_scan(user["sub"], saved_result, image.filename)
    return result


@router.get(
    "/analyze/{analysis_id}/gradcam",
    response_model=GradcamResponse,
    summary="Grad-CAM untuk analisis",
)
async def analysis_gradcam(
    analysis_id: str,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    entry = request.app.state.image_cache.get(analysis_id)
    if entry is None or entry["user_id"] != user["sub"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "NOT_FOUND",
                    "message": "Analisis tidak ditemukan atau sudah kedaluwarsa.",
                }
            },
        )
    if not entry["has_classification"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "NOT_FOUND",
                    "message": "Analisis ini tidak memiliki Grad-CAM (tidak ada lesi).",
                }
            },
        )
    if entry["gradcam"] is None:
        classifier = get_classifier()
        if classifier is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "MODEL_UNAVAILABLE",
                        "message": "Model klasifikasi belum siap. Periksa file bobot model.",
                    }
                },
            )
        cached_image = Image.open(io.BytesIO(entry["jpeg"])).convert("RGB")
        entry["gradcam"] = await run_in_threadpool(
            gradcam_overlay_png_base64,
            classifier,
            cached_image,
            settings.GRADCAM_MAX_SIDE,
        )
    return GradcamResponse(gradcam_png_base64=entry["gradcam"])


# ---------------------------------------------------------------------------
# B6 — GET /scans — Riwayat scan user
# ---------------------------------------------------------------------------

@router.get(
    "/scans",
    status_code=status.HTTP_200_OK,
    summary="Riwayat scan pengguna",
)
async def list_scans(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: Dict[str, Any] = Depends(verify_supabase_jwt),
):
    user_id: str = user.get("sub", "")
    items, total = await run_in_threadpool(
        scan_repository.list_by_user, user_id, page=page, page_size=page_size
    )
    return {
        "items": items,
        "page": page,
        "page_size": page_size,
        "total": total,
    }


# ---------------------------------------------------------------------------
# B6 — GET /scans/trend — Tren keparahan dari waktu ke waktu
# ---------------------------------------------------------------------------

@router.get(
    "/scans/trend",
    status_code=status.HTTP_200_OK,
    summary="Tren keparahan jerawat dari waktu ke waktu",
)
async def scans_trend(
    limit: int = Query(30, ge=1, le=100),
    user: Dict[str, Any] = Depends(verify_supabase_jwt),
):
    user_id: str = user.get("sub", "")
    trend = await run_in_threadpool(scan_repository.trend_by_user, user_id, limit=limit)
    return {"items": trend, "total": len(trend)}


# ---------------------------------------------------------------------------
# B6 — GET /scans/{scan_id} — Detail scan
# ---------------------------------------------------------------------------

@router.get(
    "/scans/{scan_id}",
    status_code=status.HTTP_200_OK,
    summary="Detail satu scan",
)
async def get_scan(
    scan_id: str,
    user: Dict[str, Any] = Depends(verify_supabase_jwt),
):
    user_id: str = user.get("sub", "")
    scan = await run_in_threadpool(scan_repository.get_by_id, scan_id, user_id)
    if not scan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error": {"code": "NOT_FOUND", "message": "Scan tidak ditemukan."}},
        )
    return scan


# ---------------------------------------------------------------------------
# B7 — GET /admin/model-stats — Statistik model dari server model /health
# ---------------------------------------------------------------------------

@router.get(
    "/admin/model-stats",
    status_code=status.HTTP_200_OK,
    summary="Statistik model AI dari server model (Admin)",
)
async def admin_model_stats(
    user: Dict[str, Any] = Depends(verify_supabase_admin),
):
    """
    B7 — Mengambil statistik model langsung dari GET /api/v1/health server model.
    Metrik resmi dari docs/SPEC.md (seed 42 + SAHI 1728).
    """
    model_url = _model_url()
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{model_url}/health")
        resp.raise_for_status()
        health = resp.json()
    except httpx.TimeoutException as exc:
        logger.exception("Timed out while fetching model health")
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail={"error": {"code": "MODEL_HEALTH_TIMEOUT", "message": "Server model tidak merespons."}},
        ) from exc
    except (httpx.HTTPError, ValueError) as exc:
        logger.exception("Could not retrieve valid model health")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"error": {"code": "MODEL_HEALTH_UNAVAILABLE", "message": "Status server model tidak dapat dibaca."}},
        ) from exc

    if not isinstance(health, dict):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"error": {"code": "MODEL_HEALTH_INVALID", "message": "Respons health server model tidak valid."}},
        )
    model_info = health.get("model", {})
    if not isinstance(model_info, dict) or not model_info.get("name") or not model_info.get("weights_sha256"):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"error": {"code": "MODEL_HEALTH_INVALID", "message": "Respons health server model tidak lengkap."}},
        )
    return {
        "active_models": {
            "detection": {
                "name": model_info["name"],
                "weights_sha256": model_info["weights_sha256"],
                # Metrik resmi dari docs/SPEC.md (seed 42 + SAHI 1728, test set):
                "metrics": {
                    "f1": 0.583,
                    "recall": 0.557,
                    "precision": 0.611,
                    "ap50": 0.562,
                    "mae": 7.78,
                },
            }
        },
    }


# ---------------------------------------------------------------------------
# B6 — Admin scan stats
# ---------------------------------------------------------------------------

@router.get(
    "/admin/scans/stats",
    status_code=status.HTTP_200_OK,
    summary="Statistik scan global (Admin)",
)
async def admin_scan_stats(user: Dict[str, Any] = Depends(verify_supabase_admin)):
    return await run_in_threadpool(scan_repository.all_stats)


# ---------------------------------------------------------------------------
# B8 — Mekanisme pembaruan URL tunnel server model (sampai named tunnel siap)
# ---------------------------------------------------------------------------

@router.get(
    "/admin/model-url",
    status_code=status.HTTP_200_OK,
    summary="Lihat URL server model aktif (B8)",
)
async def get_model_url(user: Dict[str, Any] = Depends(verify_supabase_admin)):
    return {
        "model_url": _model_url(),
        "source": "runtime" if _runtime_model_url is not None else "env",
    }


@router.put(
    "/admin/model-url",
    status_code=status.HTTP_200_OK,
    summary="Perbarui URL server model sementara (B8)",
)
async def update_model_url(
    payload: ModelUrlUpdate,
    user: Dict[str, Any] = Depends(verify_supabase_admin),
):
    global _runtime_model_url
    cleaned = payload.model_url.strip().rstrip("/")
    parsed_url = urlparse(cleaned)
    if (
        parsed_url.scheme != "https"
        or not parsed_url.hostname
        or parsed_url.username is not None
        or parsed_url.password is not None
        or parsed_url.query
        or parsed_url.fragment
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error": {"code": "INVALID_URL", "message": "model_url harus berupa URL HTTPS publik yang valid."}},
        )
    _runtime_model_url = cleaned
    logger.info(f"Runtime ACNE_MODEL_URL updated by {user.get('sub')}: {cleaned}")
    return {"model_url": _runtime_model_url, "source": "runtime"}
