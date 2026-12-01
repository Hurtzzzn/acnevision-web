"""Supabase-backed storage for user-owned chat conversations and messages."""
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.logger import logger


settings = get_settings()


class ChatRepository:
    """Reads and writes chat data through Supabase PostgREST."""

    def _url(self, resource: str) -> str:
        if not settings.SUPABASE_URL or not settings.supabase_server_key:
            logger.error("Supabase chat storage is not configured.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_NOT_CONFIGURED",
                        "message": "Penyimpanan percakapan belum dikonfigurasi di server.",
                    }
                },
            )
        return f"{settings.SUPABASE_URL.rstrip('/')}/rest/v1/{resource}"

    def _request(
        self,
        method: str,
        resource: str,
        *,
        params: Optional[Dict[str, str]] = None,
        payload: Any = None,
        prefer: str = "return=representation",
    ) -> httpx.Response:
        server_key = settings.supabase_server_key
        try:
            response = httpx.request(
                method,
                self._url(resource),
                headers={
                    "apikey": server_key,
                    "Authorization": f"Bearer {server_key}",
                    "Content-Type": "application/json",
                    "Prefer": prefer,
                },
                params=params,
                json=payload,
                timeout=10.0,
            )
        except httpx.RequestError as exc:
            logger.exception("Supabase chat request failed")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "error": {
                        "code": "SUPABASE_UNAVAILABLE",
                        "message": "Layanan penyimpanan percakapan tidak dapat dihubungi.",
                    }
                },
            ) from exc

        if response.is_error:
            logger.error("Supabase chat request returned HTTP %s", response.status_code)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_CHAT_ERROR",
                        "message": "Supabase gagal memproses data percakapan.",
                    }
                },
            )
        return response

    @staticmethod
    def _rows(response: httpx.Response) -> List[Dict[str, Any]]:
        try:
            rows = response.json()
        except ValueError as exc:
            logger.exception("Supabase returned invalid chat JSON")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_CHAT_INVALID_RESPONSE",
                        "message": "Respons percakapan dari Supabase tidak valid.",
                    }
                },
            ) from exc
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            logger.error("Supabase returned a chat response with an unexpected shape.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_CHAT_INVALID_RESPONSE",
                        "message": "Respons percakapan dari Supabase tidak valid.",
                    }
                },
            )
        return rows

    @staticmethod
    def _one(rows: List[Dict[str, Any]], entity: str) -> Dict[str, Any]:
        if not rows:
            logger.error("Supabase accepted a chat write without returning the %s.", entity)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_CHAT_INVALID_RESPONSE",
                        "message": "Supabase tidak mengembalikan data percakapan yang tersimpan.",
                    }
                },
            )
        return rows[0]

    def create_conversation(
        self,
        user_id: str,
        scan_id: Optional[str],
        title: str,
    ) -> Dict[str, Any]:
        rows = self._rows(
            self._request(
                "POST",
                "chat_conversations",
                payload={
                    "user_id": user_id,
                    "scan_id": scan_id,
                    "title": title,
                    "last_message_preview": "",
                },
            )
        )
        return self._one(rows, "conversation")

    def get_conversation(self, conversation_id: str, user_id: str) -> Optional[Dict[str, Any]]:
        rows = self._rows(
            self._request(
                "GET",
                "chat_conversations",
                params={
                    "id": f"eq.{conversation_id}",
                    "user_id": f"eq.{user_id}",
                    "select": "*",
                    "limit": "1",
                },
                prefer="",
            )
        )
        return rows[0] if rows else None

    def get_latest_for_scan(self, scan_id: str, user_id: str) -> Optional[Dict[str, Any]]:
        rows = self._rows(
            self._request(
                "GET",
                "chat_conversations",
                params={
                    "scan_id": f"eq.{scan_id}",
                    "user_id": f"eq.{user_id}",
                    "select": "*",
                    "order": "updated_at.desc",
                    "limit": "1",
                },
                prefer="",
            )
        )
        return rows[0] if rows else None

    def list_conversations(
        self,
        user_id: str,
        page: int = 1,
        page_size: int = 50,
    ) -> Tuple[List[Dict[str, Any]], int]:
        offset = (page - 1) * page_size
        response = self._request(
            "GET",
            "chat_conversations",
            params={
                "user_id": f"eq.{user_id}",
                "select": "id,title,scan_id,last_message_preview,updated_at",
                "order": "updated_at.desc",
                "limit": str(page_size),
                "offset": str(offset),
            },
            prefer="count=exact",
        )
        rows = self._rows(response)
        content_range = response.headers.get("content-range", "")
        total_value = content_range.rsplit("/", 1)[-1] if "/" in content_range else ""
        if total_value == "*" and not rows:
            return rows, 0
        if not total_value.isdigit():
            logger.error("Supabase chat list omitted its exact row count.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_COUNT_MISSING",
                        "message": "Supabase tidak mengembalikan jumlah percakapan.",
                    }
                },
            )
        return rows, int(total_value)

    def list_messages(self, conversation_id: str, user_id: str) -> List[Dict[str, Any]]:
        rows = self._rows(
            self._request(
                "GET",
                "chat_messages",
                params={
                    "conversation_id": f"eq.{conversation_id}",
                    "user_id": f"eq.{user_id}",
                    "select": "id,role,content,is_fallback,created_at",
                    "order": "created_at.asc",
                    "limit": "500",
                },
                prefer="",
            )
        )
        return rows

    def append_turn(
        self,
        conversation_id: str,
        user_id: str,
        user_content: str,
        assistant_content: str,
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        timestamp = datetime.now(timezone.utc)
        user_message = self._message_row(
            conversation_id, user_id, "user", user_content, timestamp
        )
        assistant_message = self._message_row(
            conversation_id,
            user_id,
            "assistant",
            assistant_content,
            timestamp + timedelta(milliseconds=1),
        )
        rows = self._rows(
            self._request(
                "POST",
                "chat_messages",
                payload=[user_message, assistant_message],
            )
        )
        by_role = {row.get("role"): row for row in rows}
        if len(rows) != 2 or "user" not in by_role or "assistant" not in by_role:
            logger.error("Supabase returned an unexpected chat turn response.")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "code": "SUPABASE_CHAT_INVALID_RESPONSE",
                        "message": "Supabase tidak mengembalikan balasan percakapan yang valid.",
                    }
                },
            )
        self._touch_conversation(
            conversation_id, user_id, assistant_content, assistant_message["created_at"]
        )
        return by_role["user"], by_role["assistant"]

    def append_assistant_message(
        self,
        conversation_id: str,
        user_id: str,
        content: str,
    ) -> Dict[str, Any]:
        timestamp = datetime.now(timezone.utc)
        message = self._message_row(
            conversation_id, user_id, "assistant", content, timestamp
        )
        rows = self._rows(
            self._request("POST", "chat_messages", payload=[message])
        )
        saved = self._one(rows, "message")
        self._touch_conversation(
            conversation_id, user_id, content, message["created_at"]
        )
        return saved

    @staticmethod
    def _message_row(
        conversation_id: str,
        user_id: str,
        role: str,
        content: str,
        created_at: datetime,
    ) -> Dict[str, Any]:
        return {
            "id": str(uuid.uuid4()),
            "conversation_id": conversation_id,
            "user_id": user_id,
            "role": role,
            "content": content,
            "is_fallback": False,
            "created_at": created_at.isoformat(),
        }

    def _touch_conversation(
        self,
        conversation_id: str,
        user_id: str,
        preview: str,
        updated_at: str,
    ) -> None:
        self._request(
            "PATCH",
            "chat_conversations",
            params={
                "id": f"eq.{conversation_id}",
                "user_id": f"eq.{user_id}",
            },
            payload={
                "last_message_preview": preview[:80],
                "updated_at": updated_at,
            },
            prefer="return=minimal",
        )

    def delete_conversation(self, conversation_id: str, user_id: str) -> None:
        self._request(
            "DELETE",
            "chat_conversations",
            params={
                "id": f"eq.{conversation_id}",
                "user_id": f"eq.{user_id}",
            },
            prefer="return=minimal",
        )


chat_repository = ChatRepository()
