"""
Schemas untuk response deteksi yang digunakan aplikasi FastAPI.
"""
from typing import Any, Dict, List, Optional
from pydantic import BaseModel


class BBox(BaseModel):
    x1: float
    y1: float
    x2: float
    y2: float


class Lesion(BaseModel):
    idx: int
    bbox: BBox
    det_confidence: float
    label: str


class TimingMs(BaseModel):
    detection: float = 0


class DetectResponse(BaseModel):
    """Subset dari DetectResponse server model — hanya untuk kompatibilitas stream_service."""
    bounding_boxes: List[Any] = []
    confidence_scores: List[float] = []
    acne_count: int = 0
    lesions: List[Lesion] = []
    timing_ms: TimingMs = TimingMs()
