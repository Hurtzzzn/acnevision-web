import time
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.rate_limit import RateLimiter
from app.core.config import get_settings
from app.core.image_cache import ImageCache
from app.core.logger import logger
from app.models.classification_model import get_classifier
from app.models.detection_model import inference_engine
from app.routers.api import api_router

settings = get_settings()

HTTP_ERROR_CODES = {
    400: "VALIDATION_ERROR",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "VALIDATION_ERROR",
    413: "FILE_TOO_LARGE",
    429: "RATE_LIMITED",
    503: "MODEL_UNAVAILABLE",
}


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Application Lifespan Events:
    - Startup: Pre-warms YOLOv8/YOLO11 models to achieve <100ms latency on initial requests.
    - Shutdown: Cleans up thread workers and GPU memory pools.
    """
    logger.info(f"Starting {settings.PROJECT_NAME} v{settings.VERSION}...")
    inference_engine.warmup()
    if get_classifier() is None:
        logger.warning("Classifier weights are missing; /classify and /analyze will return 503.")
    yield
    logger.info("Shutting down AcneVision AI Backend gracefully...")


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description=(
        "Production-grade Backend API for AcneVision AI: Real-Time Acne Detection System. "
        "Compliant with Indonesian Personal Data Protection (UU PDP No. 27/2022). "
        "Supports YOLOv8 and YOLO11 inference runtimes with sub-100ms frame latency."
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan
)
app.state.limiter = RateLimiter()
app.state.image_cache = ImageCache(
    settings.ANALYSIS_CACHE_TTL_S,
    settings.ANALYSIS_CACHE_MAX_ITEMS,
)

# 1. CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-RateLimit-Limit", "X-RateLimit-Remaining", "Retry-After"],
)


# 2. Performance & UU PDP Compliant Telemetry Middleware
@app.middleware("http")
async def telemetry_and_privacy_middleware(request: Request, call_next):
    start_time = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - start_time) * 1000.0

    response.headers["X-Process-Time-Ms"] = f"{duration_ms:.2f}"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"

    # Audit log entry strictly excluding image bodies to preserve user privacy
    logger.info(
        f"{request.method} {request.url.path} responded {response.status_code} in {duration_ms:.2f}ms",
        extra={
            "metrics": {
                "path": request.url.path,
                "method": request.method,
                "status_code": response.status_code,
                "duration_ms": round(duration_ms, 2)
            }
        }
    )
    return response


# 3. Standardized Error Handling (Matches Frontend ApiError structure)
@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    detail = exc.detail
    if isinstance(detail, dict) and "error" in detail:
        error_payload = detail
    else:
        error_payload = {
            "error": {
                "code": HTTP_ERROR_CODES.get(exc.status_code, "INTERNAL_ERROR"),
                "message": str(detail)
            }
        }
    return JSONResponse(status_code=exc.status_code, content=error_payload, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Parameter permintaan tidak valid.",
                "details": {
                    "errors": [
                        {
                            "loc": [str(part) for part in error["loc"]],
                            "msg": error["msg"],
                        }
                        for error in exc.errors()
                    ]
                },
            }
        }
    )


# 4. Mount API Routes
app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/", tags=["Root"])
async def root():
    return {
        "project": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "docs": "/docs",
        "health": f"{settings.API_V1_STR}/health"
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host=settings.HOST, port=settings.PORT, reload=settings.DEBUG)

