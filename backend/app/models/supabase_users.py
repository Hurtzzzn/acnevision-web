"""Supabase-backed user profile repository."""
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logger import logger


settings = get_settings()


class SupabaseUserRepository:
    """Reads and updates profiles through Supabase PostgREST using server credentials."""

    def _url(self) -> str:
        if not settings.SUPABASE_URL or not settings.supabase_server_key:
            logger.error("Supabase profile storage is not configured.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_NOT_CONFIGURED",
                        "message": "Penyimpanan pengguna belum dikonfigurasi di server.",
                    }
                },
            )
        return f"{settings.SUPABASE_URL.rstrip('/')}/rest/v1/profiles"

    def _headers(self, prefer: str = "return=representation") -> Dict[str, str]:
        server_key = settings.supabase_server_key
        return {
            "apikey": server_key,
            "Authorization": f"Bearer {server_key}",
            "Content-Type": "application/json",
            "Prefer": prefer,
        }

    def _request(
        self,
        method: str,
        *,
        params: Optional[Dict[str, str]] = None,
        payload: Optional[Dict[str, Any]] = None,
        prefer: str = "return=representation",
    ) -> httpx.Response:
        try:
            response = httpx.request(
                method,
                self._url(),
                headers=self._headers(prefer),
                params=params,
                json=payload,
                timeout=10.0,
            )
        except httpx.RequestError as exc:
            logger.exception("Supabase profile request failed")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_UNAVAILABLE",
                        "message": "Layanan profil Supabase tidak dapat dihubungi.",
                    }
                },
            ) from exc

        if response.is_error:
            logger.error("Supabase profile request returned HTTP %s", response.status_code)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_PROFILE_ERROR",
                        "message": "Layanan profil Supabase gagal memproses permintaan.",
                    }
                },
            )
        return response

    @staticmethod
    def _rows(response: httpx.Response) -> List[Dict[str, Any]]:
        try:
            rows = response.json()
        except ValueError as exc:
            logger.exception("Supabase returned invalid profile JSON")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_PROFILE_INVALID_RESPONSE",
                        "message": "Respons profil Supabase tidak valid.",
                    }
                },
            ) from exc
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            logger.error("Supabase returned a profile response with an unexpected shape.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_PROFILE_INVALID_RESPONSE",
                        "message": "Respons profil Supabase tidak valid.",
                    }
                },
            )
        return rows

    def get_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        response = self._request(
            "GET",
            params={"id": f"eq.{user_id}", "select": "*", "limit": "1"},
            prefer="",
        )
        rows = self._rows(response)
        return rows[0] if rows else None

    def list_all(self, page: int = 1, page_size: int = 20) -> Tuple[List[Dict[str, Any]], int]:
        offset = (page - 1) * page_size
        response = self._request(
            "GET",
            params={
                "select": "*",
                "order": "created_at.desc",
                "limit": str(page_size),
                "offset": str(offset),
            },
            prefer="count=exact",
        )
        rows = self._rows(response)
        content_range = response.headers.get("content-range", "")
        total_value = content_range.rsplit("/", 1)[-1] if "/" in content_range else ""
        if not total_value.isdigit():
            logger.error("Supabase profile list omitted its exact row count.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_COUNT_MISSING",
                        "message": "Supabase tidak mengembalikan jumlah pengguna.",
                    }
                },
            )
        return rows, int(total_value)

    def update(self, user_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
        allowed_fields = {"full_name", "avatar_url", "role", "status"}
        invalid_fields = set(fields) - allowed_fields
        if invalid_fields:
            raise ValueError(f"Unsupported profile fields: {', '.join(sorted(invalid_fields))}")
        if not fields:
            return self.get_by_id(user_id)

        response = self._request(
            "PATCH",
            params={"id": f"eq.{user_id}", "select": "*"},
            payload=fields,
        )
        rows = self._rows(response)
        return rows[0] if rows else None


user_repository = SupabaseUserRepository()
