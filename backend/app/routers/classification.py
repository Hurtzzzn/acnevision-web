import time
from typing import Any, Dict

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.dependencies import get_current_user
from app.core.rate_limit import apply_rate_limit
from app.models.classification_model import get_classifier
from app.schemas.classification import ClassifyResponse, Classification, ModelInfoEntry
from app.services.gradcam import gradcam_overlay_png_base64
from app.utils.image_ops import InvalidImageError, decode_image_bytes

router = APIRouter(tags=["Classification"])


@router.post("/classify", response_model=ClassifyResponse)
async def classify(
    request: Request,
    response: Response,
    image: UploadFile = File(...),
    include_gradcam: bool = Form(False),
    user: Dict[str, Any] = Depends(get_current_user),
):
    settings = get_settings()
    apply_rate_limit(
        request,
        response,
        f"classify:user:{user['sub']}",
        settings.RATE_LIMIT_CLASSIFY_PER_HOUR,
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
    try:
        decoded_image, _, _ = decode_image_bytes(data, settings.MAX_IMAGE_PIXELS)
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

    started = time.perf_counter()
    result = await run_in_threadpool(classifier.predict, decoded_image)
    classification_ms = int((time.perf_counter() - started) * 1000)

    gradcam = None
    if include_gradcam:
        gradcam = await run_in_threadpool(
            gradcam_overlay_png_base64,
            classifier,
            decoded_image,
            settings.GRADCAM_MAX_SIDE,
        )

    return ClassifyResponse(
        classification=Classification(
            severity=result.severity,
            confidence=result.confidence,
            probabilities=result.probabilities,
            is_low_confidence=result.is_low_confidence,
            gradcam_png_base64=gradcam,
        ),
        timing_ms={"classification": classification_ms},
        model_info={
            "classification": ModelInfoEntry(
                name=classifier.name,
                version=classifier.version,
            )
        },
    )
