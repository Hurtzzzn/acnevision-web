import json
import logging
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Tuple

import numpy as np
import timm
import torch
import torch.nn as nn
from PIL import Image

from app.core.config import get_settings

logger = logging.getLogger("acnevision")


class AcneNet(nn.Module):
    def __init__(self, backbone: nn.Module, feature_count: int, num_classes: int, hidden_size: int):
        super().__init__()
        self.backbone = backbone
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.flatten = nn.Flatten()
        self.dense = nn.Linear(feature_count, hidden_size)
        self.relu = nn.ReLU(inplace=False)
        self.dropout = nn.Dropout(0.5)
        self.classifier = nn.Linear(hidden_size, num_classes)
        self.count_head = nn.Linear(hidden_size, 1)

    def features(self, inputs: torch.Tensor) -> torch.Tensor:
        pooled = self.flatten(self.pool(self.backbone(inputs)))
        return self.dropout(self.relu(self.dense(pooled)))

    def forward(self, inputs: torch.Tensor) -> torch.Tensor:
        return self.classifier(self.features(inputs))


@dataclass
class LetterboxInfo:
    new_width: int
    new_height: int
    offset_x: int
    offset_y: int


@dataclass
class ClassificationResult:
    severity: str
    confidence: float
    probabilities: dict[str, float]
    is_low_confidence: bool


class SeverityClassifier:
    def __init__(self, weights_path: str, config_path: str, model_key: str):
        with open(config_path, encoding="utf-8") as config_file:
            config = json.load(config_file)
        entry = config["models"][model_key]
        if entry["is_torchvision"]:
            raise NotImplementedError("This classifier currently supports timm models only.")

        self.classes: list[str] = config["classes"]
        self.image_size: int = config["img_size"]
        self.pad_fill: Tuple[int, int, int] = tuple(config["pad_fill_rgb"])
        self.mean: list[float] = config["imagenet_mean"]
        self.std: list[float] = config["imagenet_std"]
        self.name: str = entry["display_name"]
        self.version = get_settings().CLASSIFICATION_VERSION
        self.low_confidence_threshold = get_settings().CLASSIFICATION_LOW_CONFIDENCE_THRESHOLD
        self.lock = threading.Lock()

        backbone = timm.create_model(entry["timm_tag"], pretrained=False, num_classes=0, global_pool="")
        with torch.inference_mode():
            feature_count = int(
                backbone.eval()(torch.randn(1, 3, self.image_size, self.image_size)).shape[1]
            )
        hidden_size = int(config["head"]["hidden"])
        model = AcneNet(backbone, feature_count, len(self.classes), hidden_size)
        state = torch.load(weights_path, map_location="cpu", weights_only=True)
        model.load_state_dict(state, strict=True)
        model.eval()
        for module in model.modules():
            if isinstance(module, nn.ReLU):
                module.inplace = False

        self.device = self._resolve_device(get_settings().MODEL_DEVICE)
        self.model = model
        try:
            self._move_to_device(self.device)
        except (RuntimeError, ValueError) as exc:
            logger.warning("Device %s unavailable for classifier (%s); using CPU.", self.device, exc)
            self._move_to_device(torch.device("cpu"))

    @staticmethod
    def _resolve_device(setting: str) -> torch.device:
        if setting == "auto":
            return torch.device("cuda" if torch.cuda.is_available() else "cpu")
        return torch.device(setting)

    def _move_to_device(self, device: torch.device) -> None:
        self.model.to(device)
        with torch.inference_mode():
            self.model(torch.zeros(1, 3, self.image_size, self.image_size, device=device))
        self.device = device

    def backbone_module(self) -> nn.Module:
        return self.model.backbone

    def preprocess(self, image: Image.Image) -> tuple[torch.Tensor, LetterboxInfo]:
        width, height = image.size
        scale = self.image_size / max(width, height)
        new_width = max(1, round(width * scale))
        new_height = max(1, round(height * scale))
        resized = image.resize((new_width, new_height), Image.Resampling.BICUBIC)
        offset_x = (self.image_size - new_width) // 2
        offset_y = (self.image_size - new_height) // 2
        canvas = Image.new("RGB", (self.image_size, self.image_size), self.pad_fill)
        canvas.paste(resized, (offset_x, offset_y))

        array = np.asarray(canvas, dtype=np.float32) / 255.0
        normalized = (array - np.asarray(self.mean, dtype=np.float32)) / np.asarray(
            self.std, dtype=np.float32
        )
        tensor = torch.from_numpy(normalized.transpose(2, 0, 1).copy()).unsqueeze(0)
        return tensor, LetterboxInfo(new_width, new_height, offset_x, offset_y)

    def predict(self, image: Image.Image) -> ClassificationResult:
        tensor, _ = self.preprocess(image)
        with self.lock, torch.inference_mode():
            logits = self.model(tensor.to(self.device))
            probabilities = torch.softmax(logits, dim=1)[0].cpu().tolist()

        index = max(range(len(probabilities)), key=probabilities.__getitem__)
        confidence = float(probabilities[index])
        return ClassificationResult(
            severity=self.classes[index],
            confidence=confidence,
            probabilities={
                name: float(probability)
                for name, probability in zip(self.classes, probabilities)
            },
            is_low_confidence=confidence < self.low_confidence_threshold,
        )


_classifier: SeverityClassifier | None = None
_classifier_lock = threading.Lock()


def get_classifier() -> SeverityClassifier | None:
    global _classifier
    if _classifier is not None:
        return _classifier

    settings = get_settings()
    if not Path(settings.CLASSIFICATION_WEIGHTS).is_file():
        return None

    with _classifier_lock:
        if _classifier is None:
            _classifier = SeverityClassifier(
                settings.CLASSIFICATION_WEIGHTS,
                settings.CLASSIFICATION_CONFIG,
                settings.CLASSIFICATION_MODEL_KEY,
            )
    return _classifier
