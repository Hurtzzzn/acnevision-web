from io import BytesIO
import threading
from unittest.mock import patch

import numpy as np
import pytest
from PIL import Image

from app.models.detection_model import AcneInferenceEngine, ModelUnavailableError
from app.utils.image_ops import InvalidImageError, decode_image_bytes


def engine_with_loaded_model():
    engine = AcneInferenceEngine.__new__(AcneInferenceEngine)
    engine.model = object()
    engine.sahi_model = None
    engine.device = "cpu"
    engine.lock = threading.Lock()
    return engine


def test_predict_sorts_confidence_and_normalizes_clipped_boxes():
    engine = engine_with_loaded_model()
    boxes = np.array([[10, 20, 30, 40], [-2, -1, 120, 240]], dtype=np.float32)
    scores = np.array([0.5, 0.9], dtype=np.float32)
    labels = ["Mild", "Jerawat"]

    with patch.object(engine, "_predict_plain", return_value=(boxes, scores, labels)):
        result = engine.predict(Image.new("RGB", (100, 200)))

    assert result["count"] == 2
    assert result["norm_boxes"] == [[0.0, 0.0, 1.0, 1.0], [0.1, 0.1, 0.3, 0.2]]
    assert result["confidences"] == [0.9, 0.5]
    assert result["labels"] == ["Jerawat", "Mild"]


def test_predict_uses_sahi_when_enabled_for_request():
    engine = engine_with_loaded_model()
    boxes = np.array([[10, 20, 30, 40]], dtype=np.float32)
    scores = np.array([0.8], dtype=np.float32)

    with patch.object(engine, "_predict_sahi", return_value=(boxes, scores, ["Jerawat"])) as predict_sahi:
        engine.predict(Image.new("RGB", (100, 200)), use_sahi=True)

    predict_sahi.assert_called_once()


def test_predict_does_not_succeed_without_model_weights():
    engine = engine_with_loaded_model()
    engine.model = None

    with pytest.raises(ModelUnavailableError):
        engine.predict(Image.new("RGB", (100, 200)))


def test_decode_image_applies_exif_orientation():
    image = Image.new("RGB", (2, 3))
    exif = image.getexif()
    exif[274] = 6
    content = BytesIO()
    image.save(content, format="JPEG", exif=exif)

    decoded, width, height = decode_image_bytes(content.getvalue(), max_pixels=10)

    assert decoded.mode == "RGB"
    assert (width, height) == (3, 2)


def test_decode_image_rejects_invalid_files_and_oversized_dimensions():
    with pytest.raises(InvalidImageError):
        decode_image_bytes(b"not an image")

    content = BytesIO()
    Image.new("RGB", (2, 2)).save(content, format="PNG")
    with pytest.raises(InvalidImageError):
        decode_image_bytes(content.getvalue(), max_pixels=3)
