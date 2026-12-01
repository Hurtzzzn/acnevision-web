"""Supabase-backed repository for scan history."""
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logger import logger


settings = get_settings()


class ScanRepository:
    """Reads and writes scan history through Supabase PostgREST."""

    def _url(self, resource: str = "scans") -> str:
        if not settings.SUPABASE_URL or not settings.supabase_server_key:
            logger.error("Supabase scan storage is not configured.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_NOT_CONFIGURED",
                        "message": "Penyimpanan scan Supabase belum dikonfigurasi di server.",
                    }
                },
            )
        return f"{settings.SUPABASE_URL.rstrip('/')}/rest/v1/{resource}"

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
        resource: str = "scans",
        params: Optional[Dict[str, str]] = None,
        payload: Optional[Dict[str, Any]] = None,
        prefer: str = "return=representation",
    ) -> httpx.Response:
        try:
            response = httpx.request(
                method,
                self._url(resource),
                headers=self._headers(prefer),
                params=params,
                json=payload,
                timeout=10.0,
            )
        except httpx.RequestError as exc:
            logger.exception("Supabase scan request failed")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_UNAVAILABLE",
                        "message": "Layanan penyimpanan scan Supabase tidak dapat dihubungi.",
                    }
                },
            ) from exc

        if response.is_error:
            logger.error("Supabase scan request returned HTTP %s", response.status_code)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_SCAN_ERROR",
                        "message": "Layanan Supabase gagal memproses data scan.",
                    }
                },
            )
        return response

    @staticmethod
    def _rows(response: httpx.Response) -> List[Dict[str, Any]]:
        try:
            rows = response.json()
        except ValueError as exc:
            logger.exception("Supabase returned invalid scan JSON")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_SCAN_INVALID_RESPONSE",
                        "message": "Respons data scan dari Supabase tidak valid.",
                    }
                },
            ) from exc
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            logger.error("Supabase returned a scan response with an unexpected shape.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_SCAN_INVALID_RESPONSE",
                        "message": "Respons data scan dari Supabase tidak valid.",
                    }
                },
            )
        return rows

    @staticmethod
    def _total(response: httpx.Response, row_count: int) -> int:
        content_range = response.headers.get("content-range", "")
        total_value = content_range.rsplit("/", 1)[-1] if "/" in content_range else ""
        if total_value.isdigit():
            return int(total_value)
        if total_value == "*" and row_count == 0:
            return 0
        logger.error("Supabase scan response omitted its exact row count.")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "error": {
                    "code": "SUPABASE_COUNT_MISSING",
                    "message": "Supabase tidak mengembalikan jumlah data scan.",
                }
            },
        )

    def save(
        self,
        user_id: str,
        detection_result: Dict[str, Any],
        original_filename: Optional[str] = None,
    ) -> Dict[str, Any]:
        scan_id = f"scan-{uuid.uuid4().hex[:12]}"
        now = datetime.now(timezone.utc).isoformat()
        image = detection_result["image"]
        row = {
            "id": scan_id,
            "user_id": user_id,
            "detection_id": detection_result["detection_id"],
            "image_width": image["width"],
            "image_height": image["height"],
            "lesions": detection_result["lesions"],
            "summary": detection_result["summary"],
            "model_version": detection_result["model_info"]["detection"]["version"],
            "original_filename": original_filename,
            "created_at": now,
        }
        rows = self._rows(self._request("POST", payload=row))
        if not rows:
            logger.error("Supabase accepted a scan write without returning the inserted row.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_SCAN_INVALID_RESPONSE",
                        "message": "Supabase tidak mengembalikan scan yang tersimpan.",
                    }
                },
            )
        logger.info(
            "Scan saved to Supabase: %s (user=%s, detection_id=%s)",
            scan_id,
            user_id,
            row["detection_id"],
        )
        return self._row_to_dict(rows[0])

    def get_by_id(self, scan_id: str, user_id: str) -> Optional[Dict[str, Any]]:
        response = self._request(
            "GET",
            params={
                "id": f"eq.{scan_id}",
                "user_id": f"eq.{user_id}",
                "select": "*",
                "limit": "1",
            },
            prefer="",
        )
        rows = self._rows(response)
        return self._row_to_dict(rows[0]) if rows else None

    def get_by_detection_id(self, detection_id: str, user_id: str) -> Optional[Dict[str, Any]]:
        response = self._request(
            "GET",
            params={
                "detection_id": f"eq.{detection_id}",
                "user_id": f"eq.{user_id}",
                "select": "*",
                "limit": "1",
            },
            prefer="",
        )
        rows = self._rows(response)
        return self._row_to_dict(rows[0]) if rows else None

    def list_by_user(
        self,
        user_id: str,
        page: int = 1,
        page_size: int = 20,
    ) -> Tuple[List[Dict[str, Any]], int]:
        offset = (page - 1) * page_size
        response = self._request(
            "GET",
            params={
                "user_id": f"eq.{user_id}",
                "select": "*",
                "order": "created_at.desc",
                "limit": str(page_size),
                "offset": str(offset),
            },
            prefer="count=exact",
        )
        rows = self._rows(response)
        return [self._row_to_dict(row) for row in rows], self._total(response, len(rows))

    def trend_by_user(self, user_id: str, limit: int = 30) -> List[Dict[str, Any]]:
        response = self._request(
            "GET",
            params={
                "user_id": f"eq.{user_id}",
                "select": "id,created_at,summary",
                "order": "created_at.desc",
                "limit": str(limit),
            },
            prefer="",
        )
        rows = self._rows(response)
        return [
            {
                "scan_id": row["id"],
                "created_at": row["created_at"],
                "total_lesions": (row.get("summary") or {}).get("total_lesions", 0),
                "severity": (row.get("summary") or {}).get("severity"),
            }
            for row in rows
        ]

    def stats_by_user(self, user_id: str) -> Dict[str, Any]:
        items, total = self.list_by_user(user_id, page=1, page_size=1)
        latest_summary = items[0].get("summary", {}) if items else {}
        return {
            "total_scans": total,
            "total_lesions_latest": latest_summary.get("total_lesions", 0),
            "latest_severity": latest_summary.get("severity"),
        }

    def all_stats(self) -> Dict[str, Any]:
        response = self._request(
            "POST",
            resource="rpc/get_scan_stats",
            payload={},
            prefer="",
        )
        rows = self._rows(response)
        if len(rows) != 1:
            logger.error("Supabase scan statistics returned an unexpected number of rows.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_SCAN_INVALID_RESPONSE",
                        "message": "Respons statistik scan dari Supabase tidak valid.",
                    }
                },
            )
        try:
            return {
                "total_scans": int(rows[0]["total_scans"]),
                "unique_users": int(rows[0]["unique_users"]),
            }
        except (KeyError, TypeError, ValueError) as exc:
            logger.exception("Supabase scan statistics omitted required values.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_SCAN_INVALID_RESPONSE",
                        "message": "Respons statistik scan dari Supabase tidak valid.",
                    }
                },
            ) from exc

    @staticmethod
    def _row_to_dict(row: Dict[str, Any]) -> Dict[str, Any]:
        result = dict(row)
        for field in ("lesions", "summary"):
            if isinstance(result.get(field), str):
                try:
                    result[field] = json.loads(result[field])
                except ValueError as exc:
                    logger.exception("Supabase returned invalid JSON in scan field %s", field)
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail={
                            "error": {
                                "code": "SUPABASE_SCAN_INVALID_RESPONSE",
                                "message": "Data scan dari Supabase tidak valid.",
                            }
                        },
                    ) from exc
        return result


scan_repository = ScanRepository()
