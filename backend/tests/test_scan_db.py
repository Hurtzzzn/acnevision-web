from unittest.mock import patch

import httpx
import pytest
from fastapi import HTTPException

from app.models.scan_db import ScanRepository, settings


@pytest.fixture
def configured_supabase(monkeypatch):
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://project.example")
    monkeypatch.setattr(settings, "SUPABASE_SECRET_KEY", "server-test-key")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "")


def test_save_posts_scan_to_supabase(configured_supabase):
    saved = {
        "id": "scan-123",
        "user_id": "user-123",
        "detection_id": "detection-123",
        "image_width": 100,
        "image_height": 200,
        "lesions": [],
        "summary": {"total_lesions": 0},
        "model_version": "model-v1",
        "original_filename": "photo.jpg",
        "created_at": "2026-01-01T00:00:00Z",
    }
    response = httpx.Response(201, json=[saved])
    detection_result = {
        "detection_id": "detection-123",
        "image": {"width": 100, "height": 200},
        "lesions": [],
        "summary": {"total_lesions": 0},
        "model_info": {"detection": {"version": "model-v1"}},
    }

    with patch("app.models.scan_db.httpx.request", return_value=response) as request:
        result = ScanRepository().save("user-123", detection_result, "photo.jpg")

    assert result == saved
    args, kwargs = request.call_args
    assert args == ("POST", "https://project.example/rest/v1/scans")
    assert kwargs["headers"]["Authorization"] == "Bearer server-test-key"
    assert kwargs["json"]["user_id"] == "user-123"
    assert kwargs["json"]["lesions"] == []


def test_list_by_user_requires_supabase_exact_count(configured_supabase):
    response = httpx.Response(
        200,
        json=[{"id": "scan-123", "lesions": [], "summary": {}}],
        headers={"content-range": "0-0/4"},
    )
    with patch("app.models.scan_db.httpx.request", return_value=response):
        scans, total = ScanRepository().list_by_user("user-123", page=2, page_size=1)

    assert scans == [{"id": "scan-123", "lesions": [], "summary": {}}]
    assert total == 4


def test_all_stats_uses_supabase_rpc(configured_supabase):
    response = httpx.Response(
        200,
        json=[{"total_scans": 12, "unique_users": 5}],
    )
    with patch("app.models.scan_db.httpx.request", return_value=response) as request:
        result = ScanRepository().all_stats()

    assert result == {"total_scans": 12, "unique_users": 5}
    args, kwargs = request.call_args
    assert args == ("POST", "https://project.example/rest/v1/rpc/get_scan_stats")
    assert kwargs["json"] == {}


def test_scan_access_fails_explicitly_without_supabase(monkeypatch):
    monkeypatch.setattr(settings, "SUPABASE_URL", "")
    monkeypatch.setattr(settings, "SUPABASE_SECRET_KEY", "")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "")

    with patch("app.models.scan_db.httpx.request") as request:
        with pytest.raises(HTTPException) as exc_info:
            ScanRepository().list_by_user("user-123")

    assert exc_info.value.status_code == 503
    assert exc_info.value.detail["error"]["code"] == "SUPABASE_NOT_CONFIGURED"
    request.assert_not_called()
