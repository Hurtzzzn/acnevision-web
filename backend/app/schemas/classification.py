from typing import Dict

from pydantic import BaseModel


class Classification(BaseModel):
    severity: str
    confidence: float
    probabilities: Dict[str, float]
    is_low_confidence: bool
    gradcam_png_base64: str | None = None


class ModelInfoEntry(BaseModel):
    name: str
    version: str


class ClassifyResponse(BaseModel):
    classification: Classification
    timing_ms: Dict[str, int]
    model_info: Dict[str, ModelInfoEntry]
