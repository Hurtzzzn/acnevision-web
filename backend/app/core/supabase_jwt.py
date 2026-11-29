"""
B1 — Validasi Token Supabase JWT.

Server model TIDAK memvalidasi Authorization: Bearer (hanya menandai is_guest=false).
Semua endpoint terproteksi wajib memvalidasi JWT Supabase di backend ini
sebelum meneruskan gambar ke server model.
"""
from functools import lru_cache
from typing import Any, Dict, Optional

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings
from app.core.logger import logger

settings = get_settings()
security_bearer = HTTPBearer(auto_error=False)

ASYMMETRIC_ALGORITHMS = {"ES256", "RS256"}


@lru_cache(maxsize=4)
def _jwks_client(jwks_url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(jwks_url, timeout=5)


def verify_supabase_jwt(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
) -> Dict[str, Any]:
    """
    FastAPI dependency untuk memvalidasi Bearer JWT dari Supabase Auth.

    Mengembalikan payload JWT (termasuk `sub` sebagai user_id) bila valid.
    Melempar HTTPException 401 jika header hilang, format salah, token
    kedaluwarsa, atau signature tidak valid.
    """
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "Token otentikasi diperlukan.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials.strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "Token otentikasi diperlukan.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        header = jwt.get_unverified_header(token)
        algorithm = header.get("alg")
        supabase_url = settings.SUPABASE_URL.rstrip("/")
        jwks_url = settings.SUPABASE_JWKS_URL or (
            f"{supabase_url}/auth/v1/.well-known/jwks.json" if supabase_url else ""
        )
        issuer = settings.SUPABASE_JWT_ISSUER or (
            f"{supabase_url}/auth/v1" if supabase_url else ""
        )
        if not jwks_url or not issuer:
            logger.error("SUPABASE JWKS/issuer belum dikonfigurasi; menolak permintaan terproteksi.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "AUTH_NOT_CONFIGURED",
                        "message": "Validasi token belum dikonfigurasi di server.",
                    }
                },
                headers={"WWW-Authenticate": "Bearer"},
            )
        if algorithm not in ASYMMETRIC_ALGORITHMS:
            raise jwt.InvalidAlgorithmError("Algoritma JWT tidak didukung.")

        try:
            signing_key = _jwks_client(jwks_url).get_signing_key_from_jwt(token).key
        except jwt.PyJWKClientConnectionError as exc:
            logger.exception("Gagal mengambil Supabase JWKS untuk validasi token.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "AUTH_VERIFICATION_UNAVAILABLE",
                        "message": "Layanan validasi token sementara tidak tersedia.",
                    }
                },
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

        payload = jwt.decode(
            token,
            signing_key,
            algorithms=[algorithm],
            audience=settings.SUPABASE_JWT_AUDIENCE,
            issuer=issuer,
            options={"require": ["exp", "sub", "iss", "aud"]},
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "TOKEN_EXPIRED",
                    "message": "Token telah kedaluwarsa.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.PyJWKClientError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "TOKEN_INVALID",
                    "message": "Token tidak valid atau kedaluwarsa.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "TOKEN_INVALID",
                    "message": "Token tidak valid atau kedaluwarsa.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "TOKEN_INVALID",
                    "message": "Token tidak memiliki identitas pengguna (sub).",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    return payload


def get_optional_supabase_jwt(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
) -> Optional[Dict[str, Any]]:
    """Allow a guest only when no bearer credentials were provided."""
    if credentials is None or not credentials.credentials:
        return None
    return verify_supabase_jwt(credentials)


def verify_supabase_admin(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
) -> Dict[str, Any]:
    """Require an active admin profile from Supabase in addition to a valid JWT."""
    payload = verify_supabase_jwt(credentials)
    from app.models.supabase_users import user_repository

    profile = user_repository.get_by_id(str(payload["sub"]))
    if not profile:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "USER_NOT_FOUND",
                    "message": "Profil pengguna Supabase tidak ditemukan.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )
    if profile.get("status") == "suspended":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": {
                    "code": "ACCOUNT_SUSPENDED",
                    "message": "Akun Anda sedang ditangguhkan.",
                }
            },
        )
    if profile.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": {
                    "code": "FORBIDDEN",
                    "message": "Akses ditolak. Memerlukan hak akses Admin.",
                }
            },
        )
    return {**payload, **profile, "id": str(payload["sub"]), "sub": str(payload["sub"])}
