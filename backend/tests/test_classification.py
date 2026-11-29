from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import get_settings
from app.core.dependencies import get_current_user
from app.main import app
from app.models.classification_model import ClassificationResult


def jpeg_bytes():
    output = BytesIO()
    Image.new("RGB", (48, 32), color=(128, 128, 128)).save(output, format="JPEG")
    return output.getvalue()


@pytest.fixture
def authenticated_client():
    original_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: {"sub": "classify-user"}
    app.state.limiter.clear()
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    app.dependency_overrides.update(original_overrides)
    app.state.limiter.clear()


class FakeClassifier:
    name = "MobileNetV4-Conv-Medium"
    version = "protein-acne-3"

    def predict(self, image):
        return ClassificationResult(
            severity="moderate",
            confidence=0.82,
            probabilities={
                "mild": 0.08,
                "moderate": 0.82,
                "severe": 0.08,
                "very_severe": 0.02,
            },
            is_low_confidence=False,
        )


def test_classify_returns_model_probabilities_and_optional_gradcam(
    authenticated_client, monkeypatch
):
    monkeypatch.setattr("app.routers.classification.get_classifier", lambda: FakeClassifier())
    monkeypatch.setattr(
        "app.routers.classification.gradcam_overlay_png_base64",
        lambda classifier, image, max_side: "cG5n",
    )

    response = authenticated_client.post(
        "/api/v1/classify",
        files={"image": ("photo.jpg", jpeg_bytes(), "image/jpeg")},
        data={"include_gradcam": "true"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["classification"]["severity"] == "moderate"
    assert body["classification"]["probabilities"]["moderate"] == 0.82
    assert body["classification"]["gradcam_png_base64"] == "cG5n"
    assert body["timing_ms"]["classification"] >= 0
    assert body["model_info"]["classification"]["name"] == "MobileNetV4-Conv-Medium"


def test_classify_enforces_user_rate_limit(authenticated_client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_CLASSIFY_PER_HOUR", 1)
    monkeypatch.setattr("app.routers.classification.get_classifier", lambda: FakeClassifier())
    files = {"image": ("photo.jpg", jpeg_bytes(), "image/jpeg")}

    first = authenticated_client.post("/api/v1/classify", files=files)
    second = authenticated_client.post("/api/v1/classify", files=files)

    assert first.status_code == 200
    assert first.headers["X-RateLimit-Limit"] == "1"
    assert second.status_code == 429
    assert second.json()["error"]["code"] == "RATE_LIMITED"


def test_classify_returns_explicit_error_when_weights_are_unavailable(
    authenticated_client, monkeypatch
):
    monkeypatch.setattr("app.routers.classification.get_classifier", lambda: None)

    response = authenticated_client.post(
        "/api/v1/classify",
        files={"image": ("photo.jpg", jpeg_bytes(), "image/jpeg")},
    )

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "MODEL_UNAVAILABLE"
