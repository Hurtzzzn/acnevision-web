from fastapi.testclient import TestClient

from app.main import app
from app.models.supabase_users import user_repository


client = TestClient(app)


def test_authentication_is_owned_by_supabase_client():
    for path in ("/api/v1/auth/register", "/api/v1/auth/login", "/api/v1/auth/logout"):
        response = client.post(path)
        assert response.status_code == 404


def test_api_routes_are_only_mounted_under_versioned_prefix():
    assert client.get("/health").status_code == 404
    assert client.get("/api/v1/health").status_code == 200


def test_optional_detection_auth_rejects_suspended_profiles(monkeypatch):
    monkeypatch.setattr(
        "app.core.dependencies.verify_supabase_jwt",
        lambda credentials: {"sub": "suspended-user"},
    )
    monkeypatch.setattr(
        user_repository,
        "get_by_id",
        lambda user_id: {"id": user_id, "status": "suspended"},
    )

    response = client.post(
        "/api/v1/detect",
        files={"image": ("photo.jpg", b"image", "image/jpeg")},
        headers={"Authorization": "Bearer valid-token"},
    )

    assert response.status_code == 403
