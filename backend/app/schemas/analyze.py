from typing import Dict, List, Optional

from pydantic import BaseModel

from app.schemas.classification import Classification, ModelInfoEntry
from app.schemas.detection import BBox


class AnalyzeLesion(BaseModel):
    idx: int
    bbox: BBox
    det_confidence: float


class AnalyzeSummary(BaseModel):
    total_lesions: int


class AnalyzeResponse(BaseModel):
    analysis_id: str
    is_guest: bool = False
    image: Dict[str, int]
    lesions: List[AnalyzeLesion]
    summary: AnalyzeSummary
    classification: Optional[Classification] = None
    timing_ms: Dict[str, int]
    model_info: Dict[str, ModelInfoEntry]
    disclaimer: str


class GradcamResponse(BaseModel):
    gradcam_png_base64: str
