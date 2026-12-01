from unittest.mock import patch

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.dependencies import get_current_user
from app.main import app
from app.models.chat_db import chat_repository
from app.models.scan_db import scan_repository
from app.services.chat_service import build_scan_context, chat_ai


client = TestClient(app)
USER = {"id": "user-123", "sub": "user-123"}
CONVERSATION = {
    "id": "b1111111-1111-4111-8111-111111111111",
    "user_id": "user-123",
    "scan_id": None,
    "title": "Skincare",
    "last_message_preview": "",
    "updated_at": "2026-01-01T00:00:00Z",
}


@pytest.fixture
def authenticated_client():
    app.dependency_overrides[get_current_user] = lambda: USER
    yield client
    app.dependency_overrides.pop(get_current_user, None)


def test_send_message_uses_history_and_returns_mobile_contract(
    authenticated_client, monkeypatch
):
    history = [
        {
            "id": "message-old",
            "role": "user",
            "content": "Apa rutinitas dasar?",
            "created_at": "2026-01-01T00:00:00Z",
        }
    ]
    monkeypatch.setattr(
        chat_repository, "get_conversation", lambda conversation_id, user_id: CONVERSATION
    )
    monkeypatch.setattr(
        chat_repository, "list_messages", lambda conversation_id, user_id: history
    )
    saved_user = {
        "id": "message-user",
        "role": "user",
        "content": "Boleh pakai sunscreen?",
        "created_at": "2026-01-01T00:01:00Z",
        "is_fallback": False,
    }
    saved_assistant = {
        "id": "message-assistant",
        "role": "assistant",
        "content": "Ya, gunakan tabir surya nonkomedogenik.",
        "created_at": "2026-01-01T00:01:01Z",
        "is_fallback": False,
    }
    stored_turns = []
    monkeypatch.setattr(
        chat_repository,
        "append_turn",
        lambda conversation_id, user_id, user_content, assistant_content: (
            stored_turns.append((user_content, assistant_content))
            or (saved_user, saved_assistant)
        ),
    )
    provider_call = {}

    def reply(content, messages, scan_summary):
        provider_call.update(content=content, messages=messages, scan_summary=scan_summary)
        return saved_assistant["content"]

    monkeypatch.setattr(chat_ai, "reply", reply)
    result = authenticated_client.post(
        "/api/v1/chat/conversations/b1111111-1111-4111-8111-111111111111/messages",
        json={"content": "  Boleh pakai sunscreen?  "},
    )

    assert result.status_code == 200
    body = result.json()
    assert body["user_message"]["content"] == "Boleh pakai sunscreen?"
    assert body["assistant_message"]["content"] == saved_assistant["content"]
    assert body["disclaimer"]
    assert provider_call["content"] == "Boleh pakai sunscreen?"
    assert provider_call["messages"] == [
        {"role": "user", "content": "Apa rutinitas dasar?"}
    ]
    assert stored_turns == [
        ("Boleh pakai sunscreen?", saved_assistant["content"])
    ]


def test_chat_does_not_generate_for_another_users_conversation(
    authenticated_client, monkeypatch
):
    monkeypatch.setattr(
        chat_repository, "get_conversation", lambda conversation_id, user_id: None
    )
    monkeypatch.setattr(
        chat_ai,
        "reply",
        lambda *args: pytest.fail("AI should not be called for an unowned conversation"),
    )

    result = authenticated_client.post(
        "/api/v1/chat/conversations/b2222222-2222-4222-8222-222222222222/messages",
        json={"content": "Help me"},
    )

    assert result.status_code == 404
    assert result.json()["error"]["code"] == "NOT_FOUND"


def test_recommendation_creates_a_scan_linked_conversation(
    authenticated_client, monkeypatch
):
    scan = {
        "id": "scan-123",
        "summary": {
            "total_lesions": 4,
            "severity": "mild",
            "severity_is_estimate": False,
            "severity_confidence": 0.44,
            "severity_is_low_confidence": True,
        },
        "created_at": "2026-01-01T00:00:00Z",
    }
    monkeypatch.setattr(
        scan_repository,
        "get_by_detection_id",
        lambda analysis_id, user_id: scan,
    )
    monkeypatch.setattr(
        chat_repository, "get_latest_for_scan", lambda scan_id, user_id: None
    )
    monkeypatch.setattr(
        chat_repository,
        "create_conversation",
        lambda user_id, scan_id, title: {"id": "b3333333-3333-4333-8333-333333333333"},
    )
    provider_call = {}

    def reply(content, history, scan_summary):
        provider_call.update(content=content, history=history, scan_summary=scan_summary)
        return "Mulai dengan pembersih lembut dan pelembap."

    monkeypatch.setattr(chat_ai, "reply", reply)
    monkeypatch.setattr(
        chat_repository,
        "append_assistant_message",
        lambda conversation_id, user_id, content: {
            "id": "message-recommendation",
            "role": "assistant",
            "content": content,
            "created_at": "2026-01-01T00:01:00Z",
            "is_fallback": False,
        },
    )

    result = authenticated_client.post(
        "/api/v1/chat/recommendation",
        json={"analysis_id": "a1111111-1111-4111-8111-111111111111"},
    )

    assert result.status_code == 200
    body = result.json()
    assert body["conversation_id"] == "b3333333-3333-4333-8333-333333333333"
    assert body["recommendation"] == "Mulai dengan pembersih lembut dan pelembap."
    assert body["can_follow_up"] is True
    assert provider_call["scan_summary"]["total_lesions"] == 4
    assert provider_call["scan_summary"]["severity_confidence"] == 0.44
    assert provider_call["scan_summary"]["severity_is_low_confidence"] is True
    assert provider_call["history"] == []


def test_chat_ai_requires_server_side_provider_key(monkeypatch):
    monkeypatch.setattr(get_settings(), "CHAT_AI_API_KEY", "")

    with pytest.raises(HTTPException) as exc_info:
        chat_ai.reply("question", [])

    assert exc_info.value.status_code == 503
    assert exc_info.value.detail["error"]["code"] == "CHAT_AI_NOT_CONFIGURED"


def test_chat_ai_calls_openai_compatible_provider(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "CHAT_AI_API_KEY", "test-key")
    monkeypatch.setattr(settings, "CHAT_AI_BASE_URL", "https://provider.example/v1/")
    monkeypatch.setattr(settings, "CHAT_AI_MODEL", "test-model")
    monkeypatch.setattr(settings, "CHAT_AI_TIMEOUT_S", 12.0)
    response = httpx.Response(
        200,
        json={"choices": [{"message": {"content": "  A helpful reply.  "}}]},
    )
    with patch("app.services.chat_service.httpx.post", return_value=response) as post:
        result = chat_ai.reply(
            "Question",
            [{"role": "user", "content": "Previous question"}],
            {
                "total_lesions": 4,
                "severity": "mild",
                "severity_confidence": 0.44,
                "severity_is_low_confidence": True,
            },
        )

    assert result == "A helpful reply."
    args, kwargs = post.call_args
    assert args == ("https://provider.example/v1/chat/completions",)
    assert kwargs["headers"]["Authorization"] == "Bearer test-key"
    assert kwargs["json"]["model"] == "test-model"
    system_prompt = kwargs["json"]["messages"][0]["content"]
    assert "Tingkat keparahan dari model AI: Ringan." in system_prompt
    assert "Keyakinan model: 44%." in system_prompt
    assert "penilaiannya kurang pasti" in system_prompt
    assert kwargs["json"]["messages"][-2] == {
        "role": "user",
        "content": "Previous question",
    }
    assert kwargs["timeout"] == 12.0


def test_scan_context_distinguishes_missing_scan_and_zero_lesions():
    assert "Tidak ada hasil analisis" in build_scan_context(None)
    assert "Jumlah jerawat terdeteksi: 0" in build_scan_context(
        {"total_lesions": 0, "severity": None}
    )
    assert "Tingkat keparahan tidak tersedia" in build_scan_context(
        {"total_lesions": 3, "severity": None}
    )


def test_scan_recommendation_lookup_is_scoped_to_user(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://project.example")
    monkeypatch.setattr(settings, "SUPABASE_SECRET_KEY", "test-server-key")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "")
    response = httpx.Response(
        200,
        json=[
            {
                "id": "scan-123",
                "user_id": "user-123",
                "detection_id": "analysis-123",
                "lesions": [],
                "summary": {"total_lesions": 0},
            }
        ],
    )
    with patch("app.models.scan_db.httpx.request", return_value=response) as request:
        result = scan_repository.get_by_detection_id("analysis-123", "user-123")

    assert result is not None
    assert result["id"] == "scan-123"
    assert request.call_args.kwargs["params"] == {
        "detection_id": "eq.analysis-123",
        "user_id": "eq.user-123",
        "select": "*",
        "limit": "1",
    }
