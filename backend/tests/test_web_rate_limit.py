from io import BytesIO
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import get_settings
from app.main import app
from app.models.detection_model import inference_engine


client = TestClient(app)


def jpeg_bytes():
    output = BytesIO()
    Image.new("RGB", (40, 40), color=(128, 128, 128)).save(output, format="JPEG")
    return output.getvalue()


def test_guest_capture_limit_is_separate_from_preview_limit(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_DETECT_CAPTURE_GUEST_PER_HOUR", 1)
    monkeypatch.setattr(settings, "RATE_LIMIT_DETECT_PREVIEW_GUEST_PER_HOUR", 1)
    app.state.limiter.clear()
    files = {"image": ("photo.jpg", jpeg_bytes(), "image/jpeg")}
    prediction = {"count": 0, "norm_boxes": [], "confidences": [], "labels": []}

    with patch.object(inference_engine, "model", object()):
        with patch.object(inference_engine, "predict", return_value=prediction):
            first = client.post("/api/v1/detect", files=files, data={"mode": "capture"})
            limited = client.post("/api/v1/detect", files=files, data={"mode": "capture"})
            preview = client.post("/api/v1/detect", files=files, data={"mode": "preview"})

    assert first.status_code == 200
    assert first.headers["X-RateLimit-Limit"] == "1"
    assert first.headers["X-RateLimit-Remaining"] == "0"
    assert limited.status_code == 429
    assert limited.headers["Retry-After"]
    assert limited.json()["error"]["code"] == "RATE_LIMITED"
    assert preview.status_code == 200
