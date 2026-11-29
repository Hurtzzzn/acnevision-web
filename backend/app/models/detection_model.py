import os
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

from app.core.config import get_settings
from app.core.logger import logger

settings = get_settings()


class ModelUnavailableError(RuntimeError):
    """Raised when detection is requested without loaded model weights."""


class AcneInferenceEngine:
    """YOLO inference wrapper with optional SAHI slicing for high-resolution captures."""

    def __init__(self):
        self.model = None
        self.sahi_model = None
        self.model_type = "unavailable"
        self.model_name = settings.MODEL_NAME
        self.version = settings.MODEL_VERSION
        self.device = self._pick_device(settings.MODEL_DEVICE)
        self.lock = threading.Lock()
        self._load_model()

    @staticmethod
    def _pick_device(setting: str) -> str:
        if setting == "auto":
            import torch

            return "cuda:0" if torch.cuda.is_available() else "cpu"
        if setting == "cuda":
            return "cuda:0"
        return setting

    @property
    def device_type(self) -> str:
        if self.device.startswith("cuda"):
            return "cuda"
        return "mps" if self.device == "mps" else "cpu"

    def _load_model(self) -> None:
        model_path = settings.MODEL_PATH
        if not os.path.isfile(model_path):
            logger.warning(
                "Detection weights not found at '%s'; local detection is unavailable.",
                model_path,
            )
            return

        from ultralytics import YOLO

        logger.info("Loading detector weights from '%s' on '%s'.", model_path, self.device)
        self.model = YOLO(model_path)
        self.model_type = os.path.splitext(model_path)[1].lower()
        self.model_name = settings.MODEL_NAME or os.path.basename(model_path)
        self.version = settings.MODEL_VERSION
        logger.info("Detector loaded: %s (%s).", self.model_name, self.model_type)

    def warmup(self) -> None:
        if self.model is None:
            logger.warning("Skipping detector warmup because local model weights are unavailable.")
            return

        dummy_image = Image.new(
            "RGB",
            (settings.MODEL_IMAGE_SIZE, settings.MODEL_IMAGE_SIZE),
            color=(128, 128, 128),
        )
        started = time.perf_counter()
        try:
            self.predict(dummy_image)
        except RuntimeError as exc:
            if self.device == "cpu":
                raise
            logger.warning("Detector warmup failed on %s (%s); retrying on CPU.", self.device, exc)
            self.device = "cpu"
            self.sahi_model = None
            self.predict(dummy_image)
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        logger.info("Detector warmup completed in %.2f ms.", elapsed_ms)

    def _ensure_sahi(self) -> None:
        if self.sahi_model is not None:
            return

        from sahi import AutoDetectionModel

        self.sahi_model = AutoDetectionModel.from_pretrained(
            model_type="ultralytics",
            model_path=settings.MODEL_PATH,
            confidence_threshold=settings.MODEL_CONFIDENCE_THRESHOLD,
            image_size=settings.MODEL_IMAGE_SIZE,
            device=self.device,
        )

    def _predict_plain(self, bgr: np.ndarray) -> Tuple[np.ndarray, np.ndarray, List[str]]:
        results = self.model.predict(
            bgr,
            conf=settings.MODEL_CONFIDENCE_THRESHOLD,
            iou=settings.MODEL_IOU_THRESHOLD,
            imgsz=settings.MODEL_IMAGE_SIZE,
            max_det=settings.MODEL_MAX_DETECTIONS,
            device=self.device,
            half=settings.MODEL_HALF_PRECISION and self.device_type == "cuda",
            verbose=False,
        )
        result = results[0]
        boxes = result.boxes.xyxy.cpu().numpy()
        scores = result.boxes.conf.cpu().numpy()
        class_ids = result.boxes.cls.cpu().numpy().astype(int)
        labels = [result.names.get(class_id, "Jerawat") for class_id in class_ids]
        return boxes, scores, labels

    def _predict_sahi(self, rgb: np.ndarray) -> Tuple[np.ndarray, np.ndarray, List[str]]:
        from sahi.predict import get_sliced_prediction

        self._ensure_sahi()
        result = get_sliced_prediction(
            rgb,
            self.sahi_model,
            slice_height=settings.MODEL_SAHI_SLICE_SIZE,
            slice_width=settings.MODEL_SAHI_SLICE_SIZE,
            overlap_height_ratio=settings.MODEL_SAHI_OVERLAP,
            overlap_width_ratio=settings.MODEL_SAHI_OVERLAP,
            postprocess_type="NMS",
            postprocess_match_metric="IOU",
            postprocess_match_threshold=0.5,
            verbose=0,
        )
        predictions = result.object_prediction_list
        boxes = np.array(
            [prediction.bbox.to_xyxy() for prediction in predictions],
            dtype=np.float32,
        ).reshape(-1, 4)
        scores = np.array(
            [prediction.score.value for prediction in predictions],
            dtype=np.float32,
        )
        labels = [
            prediction.category.name if prediction.category.name else "Jerawat"
            for prediction in predictions
        ]
        return boxes, scores, labels

    def predict(
        self,
        image: Image.Image,
        use_sahi: Optional[bool] = None,
    ) -> Dict[str, Any]:
        if self.model is None:
            raise ModelUnavailableError("Local detection weights are not loaded.")

        rgb = np.asarray(image.convert("RGB"))
        height, width = rgb.shape[:2]
        if width <= 0 or height <= 0:
            raise ValueError("Image dimensions must be positive.")

        use_sahi_for_request = settings.MODEL_USE_SAHI if use_sahi is None else use_sahi
        with self.lock:
            if use_sahi_for_request:
                boxes, scores, labels = self._predict_sahi(rgb)
            else:
                bgr = np.ascontiguousarray(rgb[:, :, ::-1])
                boxes, scores, labels = self._predict_plain(bgr)

        order = np.argsort(-scores) if len(scores) else []
        raw_boxes: List[List[float]] = []
        norm_boxes: List[List[float]] = []
        confidences: List[float] = []
        ordered_labels: List[str] = []
        for index in order:
            x1, y1, x2, y2 = boxes[index]
            raw_boxes.append(
                [
                    round(float(x1), 1),
                    round(float(y1), 1),
                    round(float(x2), 1),
                    round(float(y2), 1),
                ]
            )
            norm_boxes.append(
                [
                    max(0.0, min(1.0, float(x1) / width)),
                    max(0.0, min(1.0, float(y1) / height)),
                    max(0.0, min(1.0, float(x2) / width)),
                    max(0.0, min(1.0, float(y2) / height)),
                ]
            )
            confidences.append(round(float(scores[index]), 4))
            ordered_labels.append(labels[index] if labels[index] else "Jerawat")

        return {
            "raw_boxes": raw_boxes,
            "norm_boxes": norm_boxes,
            "confidences": confidences,
            "labels": ordered_labels,
            "count": len(raw_boxes),
        }


inference_engine = AcneInferenceEngine()
