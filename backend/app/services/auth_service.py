from typing import Any, Dict

import httpx
from fastapi import HTTPException, status
from fastapi.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.logger import logger
from app.models.scan_db import scan_repository
from app.models.supabase_users import user_repository
from app.schemas.user import (
    UserRegisterRequest,
    UserLoginRequest,
    UserResponse,
    TokenResponse,
    UserStatsResponse,
    UserStatsTotals,
    UserStatsRecentItem,
)


settings = get_settings()


class AuthService:
    """Uses Supabase Auth for credentials and Supabase profiles for user data."""

    def to_user_response(self, user_dict: Dict[str, Any]) -> UserResponse:
        return UserResponse(
            id=user_dict["id"],
            email=user_dict["email"],
            full_name=user_dict.get("full_name"),
            avatar_url=user_dict.get("avatar_url"),
            role=user_dict.get("role", "user"),
            status=user_dict.get("status", "active"),
            created_at=user_dict.get("created_at", ""),
        )

    def _auth_request(
        self,
        path: str,
        payload: Dict[str, Any],
        access_token: str = "",
    ) -> Dict[str, Any]:
        if not settings.SUPABASE_URL or not settings.SUPABASE_ANON_KEY:
            logger.error("Supabase Auth is not configured.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_NOT_CONFIGURED",
                        "message": "Autentikasi Supabase belum dikonfigurasi di server.",
                    }
                },
            )

        try:
            headers = {
                "apikey": settings.SUPABASE_ANON_KEY,
                "Content-Type": "application/json",
            }
            if access_token:
                headers["Authorization"] = f"Bearer {access_token}"
            response = httpx.post(
                f"{settings.SUPABASE_URL.rstrip('/')}/auth/v1/{path}",
                headers=headers,
                json=payload,
                timeout=10.0,
            )
        except httpx.RequestError as exc:
            logger.exception("Supabase Auth request failed")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_UNAVAILABLE",
                        "message": "Layanan autentikasi Supabase tidak dapat dihubungi.",
                    }
                },
            ) from exc

        try:
            data = response.json()
        except ValueError:
            data = {}
        if not isinstance(data, dict):
            data = {}

        if response.is_error:
            message = str(data.get("msg") or data.get("message") or data.get("error_description") or "")
            code = str(data.get("code") or "")
            normalized_message = message.lower()
            if code == "user_already_exists" or "already registered" in normalized_message:
                status_code, error_code, public_message = (
                    status.HTTP_400_BAD_REQUEST,
                    "EMAIL_ALREADY_EXISTS",
                    "Email sudah terdaftar.",
                )
            elif "invalid login credentials" in normalized_message:
                status_code, error_code, public_message = (
                    status.HTTP_401_UNAUTHORIZED,
                    "INVALID_CREDENTIALS",
                    "Email atau kata sandi salah.",
                )
            elif response.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
                status_code, error_code, public_message = (
                    status.HTTP_429_TOO_MANY_REQUESTS,
                    "AUTH_RATE_LIMITED",
                    "Terlalu banyak percobaan. Coba lagi nanti.",
                )
            elif response.status_code < 500:
                status_code, error_code, public_message = (
                    status.HTTP_400_BAD_REQUEST,
                    "SUPABASE_AUTH_REJECTED",
                    message or "Supabase menolak permintaan autentikasi.",
                )
            else:
                logger.error("Supabase Auth returned HTTP %s", response.status_code)
                status_code, error_code, public_message = (
                    status.HTTP_502_BAD_GATEWAY,
                    "SUPABASE_AUTH_ERROR",
                    "Layanan autentikasi Supabase gagal memproses permintaan.",
                )
            raise HTTPException(
                status_code=status_code,
                detail={"error": {"code": error_code, "message": public_message}},
            )

        return data

    def logout(self, access_token: str) -> None:
        self._auth_request("logout", {}, access_token=access_token)

    def _profile_for_auth_user(self, auth_user: Dict[str, Any]) -> UserResponse:
        user_id = auth_user.get("id")
        if not user_id:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_AUTH_INVALID_RESPONSE",
                        "message": "Respons Supabase tidak menyertakan ID pengguna.",
                    }
                },
            )
        profile = user_repository.get_by_id(str(user_id))
        if profile is None:
            logger.error("Supabase profile is missing for authenticated user %s", user_id)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "USER_PROFILE_NOT_READY",
                        "message": "Profil belum tersedia. Pastikan trigger profiles Supabase sudah diterapkan.",
                    }
                },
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
        return self.to_user_response(profile)

    def register(self, req: UserRegisterRequest) -> TokenResponse:
        data = self._auth_request(
            "signup",
            {
                "email": str(req.email),
                "password": req.password,
                "data": {"full_name": req.full_name.strip()},
            },
        )
        auth_user = data.get("user") if isinstance(data.get("user"), dict) else data
        user_res = self._profile_for_auth_user(auth_user)
        access_token = data.get("access_token")
        return TokenResponse(
            access_token=access_token,
            token_type="bearer",
            user=user_res,
            requires_email_confirmation=not bool(access_token),
        )

    def authenticate(self, req: UserLoginRequest) -> TokenResponse:
        data = self._auth_request(
            "token?grant_type=password",
            {"email": req.email, "password": req.password},
        )
        auth_user = data.get("user")
        if not isinstance(auth_user, dict) or not data.get("access_token"):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_AUTH_INVALID_RESPONSE",
                        "message": "Respons login Supabase tidak lengkap.",
                    }
                },
            )
        return TokenResponse(
            access_token=data["access_token"],
            token_type="bearer",
            user=self._profile_for_auth_user(auth_user),
        )

    async def get_user_stats(self, user: Dict[str, Any]) -> UserStatsResponse:
        """Builds profile statistics from the authenticated user's scan history."""
        items, total = await run_in_threadpool(
            scan_repository.list_by_user, str(user["id"]), page=1, page_size=5
        )
        latest_summary = items[0].get("summary", {}) if items else {}
        return UserStatsResponse(
            totals=UserStatsTotals(
                analyses=total,
                total_lesions=latest_summary.get("total_lesions", 0),
                latest_severity=latest_summary.get("severity"),
            ),
            recent=[
                UserStatsRecentItem(
                    scan_id=item["id"],
                    created_at=item["created_at"],
                    thumbnail_url=None,
                    total_lesions=(item.get("summary") or {}).get("total_lesions", 0),
                    severity=(item.get("summary") or {}).get("severity"),
                )
                for item in items
            ]
        )


auth_service = AuthService()

