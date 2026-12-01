from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class ChatConversationCreate(BaseModel):
    scan_id: Optional[str] = None
    title: Optional[str] = Field(default=None, max_length=80)

    @field_validator("title", mode="before")
    @classmethod
    def strip_title(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class ChatMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=1000)

    @field_validator("content", mode="before")
    @classmethod
    def strip_content(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class ChatRecommendationRequest(BaseModel):
    analysis_id: UUID


class ChatMessageResponse(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    content: str
    is_fallback: bool = False
    created_at: datetime


class ChatConversationResponse(BaseModel):
    conversation_id: str
    title: str
    scan_id: Optional[str] = None
    last_message_preview: str
    updated_at: datetime


class ChatConversationListResponse(BaseModel):
    items: List[ChatConversationResponse]
    page: int
    page_size: int
    total: int


class ChatMessagesResponse(BaseModel):
    conversation_id: str
    scan_summary: Optional[Dict[str, Any]] = None
    messages: List[ChatMessageResponse]


class ChatSendMessageResponse(BaseModel):
    user_message: ChatMessageResponse
    assistant_message: ChatMessageResponse
    disclaimer: str


class ChatRecommendationResponse(BaseModel):
    recommendation: str
    is_fallback: bool
    conversation_id: Optional[str]
    can_follow_up: bool
    disclaimer: str
