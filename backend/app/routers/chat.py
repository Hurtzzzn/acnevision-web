from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.dependencies import get_current_user
from app.core.rate_limit import apply_rate_limit
from app.models.chat_db import chat_repository
from app.models.scan_db import scan_repository
from app.schemas.chat import (
    ChatConversationCreate,
    ChatConversationListResponse,
    ChatConversationResponse,
    ChatMessageCreate,
    ChatMessagesResponse,
    ChatRecommendationRequest,
    ChatRecommendationResponse,
    ChatSendMessageResponse,
)
from app.services.chat_service import RECOMMENDATION_REQUEST, chat_ai


router = APIRouter(prefix="/chat", tags=["AI Chat"])

DISCLAIMER = (
    "Hasil ini merupakan analisis AI dan bukan diagnosis medis. "
    "Konsultasikan ke dokter kulit untuk penanganan yang tepat."
)


def _apply_chat_rate_limit(request: Request, response: Response, user: Dict[str, Any]) -> None:
    apply_rate_limit(
        request,
        response,
        f"chat:user:{user['sub']}",
        get_settings().RATE_LIMIT_CHAT_PER_HOUR,
        3600,
    )


def _conversation_response(row: Dict[str, Any]) -> ChatConversationResponse:
    return ChatConversationResponse(
        conversation_id=str(row["id"]),
        title=row["title"],
        scan_id=row.get("scan_id"),
        last_message_preview=row.get("last_message_preview") or "",
        updated_at=row["updated_at"],
    )


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={
            "error": {
                "code": "NOT_FOUND",
                "message": "Percakapan tidak ditemukan.",
            }
        },
    )


def _scan_context(scan: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not scan:
        return None
    summary = scan.get("summary") or {}
    return {
        "total_lesions": summary.get("total_lesions", 0),
        "severity": summary.get("severity"),
        "severity_is_estimate": summary.get("severity_is_estimate", False),
        "severity_confidence": summary.get("severity_confidence"),
        "severity_is_low_confidence": summary.get("severity_is_low_confidence", False),
        "created_at": scan.get("created_at"),
    }


def _history_for_provider(messages: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    return [
        {"role": item["role"], "content": item["content"]}
        for item in messages[-20:]
        if item.get("role") in {"user", "assistant"}
        and isinstance(item.get("content"), str)
    ]


@router.post(
    "/recommendation",
    response_model=ChatRecommendationResponse,
    summary="Generate an AI recommendation from an analysis",
)
async def recommend(
    payload: ChatRecommendationRequest,
    request: Request,
    response: Response,
    user: Dict[str, Any] = Depends(get_current_user),
) -> ChatRecommendationResponse:
    _apply_chat_rate_limit(request, response, user)
    scan = await run_in_threadpool(
        scan_repository.get_by_detection_id,
        str(payload.analysis_id),
        user["sub"],
    )
    if not scan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "NOT_FOUND",
                    "message": "Hasil pemindaian tidak ditemukan.",
                }
            },
        )

    conversation = await run_in_threadpool(
        chat_repository.get_latest_for_scan,
        scan["id"],
        user["sub"],
    )
    if conversation:
        existing_messages = await run_in_threadpool(
            chat_repository.list_messages,
            str(conversation["id"]),
            user["sub"],
        )
        if existing_messages and existing_messages[-1].get("role") == "assistant":
            latest_assistant = existing_messages[-1]
            return ChatRecommendationResponse(
                recommendation=latest_assistant["content"],
                is_fallback=bool(latest_assistant.get("is_fallback", False)),
                conversation_id=str(conversation["id"]),
                can_follow_up=True,
                disclaimer=DISCLAIMER,
            )
    else:
        conversation = await run_in_threadpool(
            chat_repository.create_conversation,
            user["sub"],
            scan["id"],
            "Konsultasi hasil pemindaian",
        )

    recommendation = await run_in_threadpool(
        chat_ai.reply,
        RECOMMENDATION_REQUEST,
        [],
        _scan_context(scan),
    )
    assistant_message = await run_in_threadpool(
        chat_repository.append_assistant_message,
        str(conversation["id"]),
        user["sub"],
        recommendation,
    )
    return ChatRecommendationResponse(
        recommendation=assistant_message["content"],
        is_fallback=bool(assistant_message.get("is_fallback", False)),
        conversation_id=str(conversation["id"]),
        can_follow_up=True,
        disclaimer=DISCLAIMER,
    )


@router.get(
    "/conversations",
    response_model=ChatConversationListResponse,
    summary="List the current user's chat conversations",
)
async def list_conversations(
    page: int = Query(1, ge=1),
    user: Dict[str, Any] = Depends(get_current_user),
) -> ChatConversationListResponse:
    rows, total = await run_in_threadpool(
        chat_repository.list_conversations,
        user["sub"],
        page=page,
        page_size=50,
    )
    return ChatConversationListResponse(
        items=[_conversation_response(row) for row in rows],
        page=page,
        page_size=50,
        total=total,
    )


@router.post(
    "/conversations",
    status_code=status.HTTP_201_CREATED,
    summary="Create a chat conversation",
)
async def create_conversation(
    payload: ChatConversationCreate,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, str]:
    if payload.scan_id:
        scan = await run_in_threadpool(
            scan_repository.get_by_id,
            payload.scan_id,
            user["sub"],
        )
        if not scan:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "error": {
                        "code": "NOT_FOUND",
                        "message": "Hasil pemindaian tidak ditemukan.",
                    }
                },
            )
    row = await run_in_threadpool(
        chat_repository.create_conversation,
        user["sub"],
        payload.scan_id,
        payload.title or "Konsultasi baru",
    )
    return {"conversation_id": str(row["id"])}


@router.get(
    "/conversations/{conversation_id}/messages",
    response_model=ChatMessagesResponse,
    summary="Get conversation messages",
)
async def get_messages(
    conversation_id: UUID,
    user: Dict[str, Any] = Depends(get_current_user),
) -> ChatMessagesResponse:
    conversation_key = str(conversation_id)
    conversation = await run_in_threadpool(
        chat_repository.get_conversation,
        conversation_key,
        user["sub"],
    )
    if not conversation:
        raise _not_found()

    messages = await run_in_threadpool(
        chat_repository.list_messages,
        conversation_key,
        user["sub"],
    )
    scan = None
    if conversation.get("scan_id"):
        scan = await run_in_threadpool(
            scan_repository.get_by_id,
            str(conversation["scan_id"]),
            user["sub"],
        )
    return ChatMessagesResponse(
        conversation_id=conversation_key,
        scan_summary=_scan_context(scan),
        messages=messages,
    )


@router.post(
    "/conversations/{conversation_id}/messages",
    response_model=ChatSendMessageResponse,
    summary="Send a message to the AI assistant",
)
async def send_message(
    conversation_id: UUID,
    payload: ChatMessageCreate,
    request: Request,
    response: Response,
    user: Dict[str, Any] = Depends(get_current_user),
) -> ChatSendMessageResponse:
    _apply_chat_rate_limit(request, response, user)
    conversation_key = str(conversation_id)
    conversation = await run_in_threadpool(
        chat_repository.get_conversation,
        conversation_key,
        user["sub"],
    )
    if not conversation:
        raise _not_found()

    history_rows = await run_in_threadpool(
        chat_repository.list_messages,
        conversation_key,
        user["sub"],
    )
    scan = None
    if conversation.get("scan_id"):
        scan = await run_in_threadpool(
            scan_repository.get_by_id,
            str(conversation["scan_id"]),
            user["sub"],
        )
    assistant_content = await run_in_threadpool(
        chat_ai.reply,
        payload.content,
        _history_for_provider(history_rows),
        _scan_context(scan),
    )
    user_message, assistant_message = await run_in_threadpool(
        chat_repository.append_turn,
        conversation_key,
        user["sub"],
        payload.content,
        assistant_content,
    )
    return ChatSendMessageResponse(
        user_message=user_message,
        assistant_message=assistant_message,
        disclaimer=DISCLAIMER,
    )


@router.delete(
    "/conversations/{conversation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a chat conversation",
)
async def delete_conversation(
    conversation_id: UUID,
    user: Dict[str, Any] = Depends(get_current_user),
) -> Response:
    conversation_key = str(conversation_id)
    conversation = await run_in_threadpool(
        chat_repository.get_conversation,
        conversation_key,
        user["sub"],
    )
    if not conversation:
        raise _not_found()
    await run_in_threadpool(
        chat_repository.delete_conversation,
        conversation_key,
        user["sub"],
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
