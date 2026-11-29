"""
Detection service for internal frame processing using the local inference engine.
"""
from typing import Any, Dict
from io import BytesIO
from PIL import Image

from app.core.logger import logger
from app.models.detection_model import inference_engine


class DetectionService:
    async def detect_from_bytes(self, image_bytes: bytes, is_guest: bool = True) -> Any:
        """Jalankan inferensi pada byte image, kembalikan dict hasil."""
        try:
            img = Image.open(BytesIO(image_bytes)).convert("RGB")
        except Exception as e:
            raise ValueError(f"Gambar tidak valid: {e}")

        result = inference_engine.predict(img)

        # Bungkus ke objek sederhana yang cocok dengan field yang diakses stream_service
        class _Resp:
            pass

        resp = _Resp()
        resp.bounding_boxes = result.get("raw_boxes", [])
        resp.confidence_scores = result.get("confidences", [])
        resp.acne_count = result.get("count", 0)

        # Buat lesions list sederhana
        lesions = []
        for i, (box, conf, label) in enumerate(zip(
            result.get("raw_boxes", []),
            result.get("confidences", []),
            result.get("labels", []),
        )):
            class _Lesion:
                def model_dump(self):
                    return {
                        "idx": self.idx,
                        "bbox": {"x1": self.x1, "y1": self.y1, "x2": self.x2, "y2": self.y2},
                        "det_confidence": self.conf,
                        "label": self.label,
                    }
            l = _Lesion()
            l.idx = i
            l.x1, l.y1, l.x2, l.y2 = box
            l.conf = conf
            l.label = label
            lesions.append(l)

        resp.lesions = lesions

        class _Timing:
            detection = 0

        resp.timing_ms = _Timing()
        return resp


detection_service = DetectionService()
