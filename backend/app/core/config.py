from functools import lru_cache
from typing import Annotated, List, Union
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """
    Central application configuration loaded from environment variables and .env file.
    Follows 12-factor app methodology.
    """
    PROJECT_NAME: str = "AcneVision AI: Real-Time Acne Detection System"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    PORT: int = 8000
    HOST: str = "0.0.0.0"

    # CORS configuration
    CORS_ORIGINS: Annotated[List[str], NoDecode] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "https://localhost",
        "capacitor://localhost",
        "http://localhost",
    ]

    # AI/ML Inference Model Settings (Ultralytics YOLOv8 / YOLO11)
    MODEL_PATH: str = "weights/detection/best.pt"
    MODEL_NAME: str = "YOLOv8l (tile 2x2)"
    MODEL_VERSION: str = "E9-seed42"
    MODEL_CONFIDENCE_THRESHOLD: float = 0.21
    MODEL_IOU_THRESHOLD: float = 0.7
    MODEL_MAX_DETECTIONS: int = 1000
    MODEL_IMAGE_SIZE: int = 960
    MODEL_DEVICE: str = "auto"  # "auto", "cpu", "cuda", "mps"
    MODEL_HALF_PRECISION: bool = False
    MODEL_USE_SAHI: bool = False
    MODEL_SAHI_SLICE_SIZE: int = 1728
    MODEL_SAHI_OVERLAP: float = 0.2
    MAX_IMAGE_PIXELS: int = 60_000_000
    INFERENCE_MAX_WORKERS: int = 8
    TARGET_INFERENCE_LATENCY_MS: float = 100.0

    CLASSIFICATION_WEIGHTS: str = "weights/classification/mobilenetv4_conv_medium.pth"
    CLASSIFICATION_CONFIG: str = "weights/classification/models_config.json"
    CLASSIFICATION_MODEL_KEY: str = "mobilenetv4_conv_medium"
    CLASSIFICATION_VERSION: str = "protein-acne-3"
    CLASSIFICATION_LOW_CONFIDENCE_THRESHOLD: float = 0.60
    GRADCAM_MAX_SIDE: int = 1024
    ANALYSIS_CACHE_TTL_S: int = 1800
    ANALYSIS_CACHE_MAX_ITEMS: int = 100
    ANALYSIS_CACHE_MAX_SIDE: int = 2560

    # Security & UU PDP Compliance (Undang-Undang Pelindungan Data Pribadi)
    MAX_UPLOAD_SIZE_MB: int = 10
    ALLOWED_IMAGE_TYPES: Annotated[List[str], NoDecode] = ["image/jpeg", "image/png", "image/webp"]
    STORE_FACIAL_IMAGES_ON_DISK: bool = False  # Strictly keep in memory to protect biometric data

    @field_validator("CORS_ORIGINS", "ALLOWED_IMAGE_TYPES", mode="before")
    @classmethod
    def _split_csv_list(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str):
            return [item.strip() for item in v.split(",") if item.strip()]
        return v

    # External model service used by model administration
    ACNE_MODEL_URL: str = ""
    ACNE_MODEL_TIMEOUT_S: float = 60.0
    ACNE_MODEL_API_KEY: str = ""

    # OpenAI-compatible chat-completions provider
    CHAT_AI_BASE_URL: str = "https://api.openai.com/v1"
    CHAT_AI_API_KEY: str = ""
    CHAT_AI_MODEL: str = "gpt-4o-mini"
    CHAT_AI_TIMEOUT_S: float = 30.0

    CLIENT_IP_HEADER: str = "CF-Connecting-IP"
    RATE_LIMIT_ANALYZE_PER_HOUR: int = 60
    RATE_LIMIT_CLASSIFY_PER_HOUR: int = 60
    RATE_LIMIT_CHAT_PER_HOUR: int = 60
    RATE_LIMIT_DETECT_CAPTURE_GUEST_PER_HOUR: int = 20
    RATE_LIMIT_DETECT_CAPTURE_USER_PER_HOUR: int = 60
    RATE_LIMIT_DETECT_PREVIEW_GUEST_PER_HOUR: int = 240
    RATE_LIMIT_DETECT_PREVIEW_USER_PER_HOUR: int = 600

    # Supabase Configuration (B1, B4)
    SUPABASE_URL: str = ""
    SUPABASE_JWKS_URL: str = ""
    SUPABASE_JWT_ISSUER: str = ""
    SUPABASE_JWT_AUDIENCE: str = "authenticated"
    SUPABASE_PUBLISHABLE_KEY: str = ""
    SUPABASE_SECRET_KEY: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""

    @property
    def supabase_server_key(self) -> str:
        return self.SUPABASE_SECRET_KEY or self.SUPABASE_SERVICE_ROLE_KEY

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore"
    )

    @property
    def max_upload_size_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024


@lru_cache()
def get_settings() -> Settings:
    """Returns cached application settings instance."""
    return Settings()

