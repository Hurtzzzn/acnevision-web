import threading
import time
from collections import deque

from fastapi import Request, Response, HTTPException, status

from app.core.config import get_settings


class RateLimiter:
    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._hits: dict[str, deque] = {}
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window_s: int) -> tuple[bool, int, int]:
        now = self._clock()
        with self._lock:
            hits = self._hits.setdefault(key, deque())
            while hits and now - hits[0] >= window_s:
                hits.popleft()
            if len(hits) >= limit:
                retry_after = max(1, int(window_s - (now - hits[0])) + 1)
                return False, 0, retry_after
            hits.append(now)
            return True, limit - len(hits), 0

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()


def client_ip(request: Request) -> str:
    header = get_settings().CLIENT_IP_HEADER
    forwarded = request.headers.get(header) if header else None
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def apply_rate_limit(
    request: Request,
    response: Response,
    key: str,
    limit: int,
    window_s: int,
) -> None:
    allowed, remaining, retry_after = request.app.state.limiter.hit(key, limit, window_s)
    headers = {
        "X-RateLimit-Limit": str(limit),
        "X-RateLimit-Remaining": str(remaining),
    }
    if not allowed:
        headers["Retry-After"] = str(retry_after)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "error": {
                    "code": "RATE_LIMITED",
                    "message": "Terlalu banyak permintaan. Coba lagi nanti.",
                    "details": {"retry_after_s": retry_after},
                }
            },
            headers=headers,
        )
    for name, value in headers.items():
        response.headers[name] = value
