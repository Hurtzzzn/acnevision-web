from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from cryptography.hazmat.primitives.asymmetric import ec
import jwt
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.models.supabase_users import user_repository


client = TestClient(app)
TEST_USER_ID = "f19a10d8-6247-42c6-a329-abc123def456"
TEST_PRIVATE_KEY = ec.generate_private_key(ec.SECP256R1())


def profile(user_id=TEST_USER_ID, role="user", status="active", full_name="Test User"):
    return {
        "id": user_id,
        "email": "test@example.com",
        "full_name": full_name,
        "avatar_url": None,
        "role": role,
        "status": status,
        "created_at": "2026-01-01T00:00:00+00:00",
    }


def token(user_id=TEST_USER_ID, app_metadata=None):
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "sub": user_id,
            "aud": "authenticated",
            "iss": "https://project.example/auth/v1",
            "exp": int((now + timedelta(minutes=30)).timestamp()),
            "iat": int(now.timestamp()),
            "app_metadata": app_metadata or {},
        },
        TEST_PRIVATE_KEY,
        algorithm="ES256",
        headers={"kid": "supabase-test-key"},
    )


@pytest.fixture
def supabase_settings(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "SUPABASE_URL", "https://project.example")
    monkeypatch.setattr(settings, "SUPABASE_JWKS_URL", "")
    monkeypatch.setattr(settings, "SUPABASE_JWT_ISSUER", "")
    monkeypatch.setattr(settings, "SUPABASE_JWT_AUDIENCE", "authenticated")
    monkeypatch.setattr(settings, "SUPABASE_SECRET_KEY", "test-secret-key")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "")
    monkeypatch.setattr(
        "app.core.supabase_jwt.jwt.PyJWKClient",
        lambda url, timeout: SimpleNamespace(
            get_signing_key_from_jwt=lambda jwt_token: SimpleNamespace(
                key=TEST_PRIVATE_KEY.public_key()
            )
        ),
    )
    from app.core.supabase_jwt import _jwks_client

    _jwks_client.cache_clear()
    return settings


def test_login_is_performed_by_supabase_client():
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "test@example.com", "password": "correct-password"},
    )
    assert response.status_code == 404


def test_registration_is_performed_by_supabase_client():
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "test@example.com",
            "password": "correct-password",
            "full_name": "Test User",
        },
    )

    assert response.status_code == 404


def test_logout_is_performed_by_supabase_client():
    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 404


def test_hs256_access_token_is_rejected(monkeypatch, supabase_settings):
    now = datetime.now(timezone.utc)
    hs256_token = jwt.encode(
        {
            "sub": TEST_USER_ID,
            "aud": "authenticated",
            "iss": "https://project.example/auth/v1",
            "exp": int((now + timedelta(minutes=30)).timestamp()),
            "iat": int(now.timestamp()),
        },
        "legacy-test-signing-secret",
        algorithm="HS256",
    )

    response = client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {hs256_token}"},
    )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "TOKEN_INVALID"


def test_me_and_profile_updates_use_supabase_profile(monkeypatch, supabase_settings):
    current = profile()
    monkeypatch.setattr(user_repository, "get_by_id", lambda user_id: current)

    def update(user_id, **fields):
        return {**current, **fields}

    monkeypatch.setattr(user_repository, "update", update)
    headers = {"Authorization": f"Bearer {token()}"}

    response = client.get("/api/v1/me", headers=headers)
    assert response.status_code == 200
    assert response.json()["email"] == "test@example.com"

    response = client.patch(
        "/api/v1/me",
        headers=headers,
        json={"full_name": "Updated Name"},
    )
    assert response.status_code == 200
    assert response.json()["full_name"] == "Updated Name"


def test_me_accepts_es256_token_from_supabase_jwks(monkeypatch, supabase_settings):
    private_key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    es256_token = jwt.encode(
        {
            "sub": TEST_USER_ID,
            "aud": "authenticated",
            "iss": "https://project.example/auth/v1",
            "exp": int((now + timedelta(minutes=30)).timestamp()),
            "iat": int(now.timestamp()),
        },
        private_key,
        algorithm="ES256",
        headers={"kid": "supabase-test-key"},
    )
    jwks_urls = []
    jwks_client = SimpleNamespace(
        get_signing_key_from_jwt=lambda token: SimpleNamespace(key=private_key.public_key())
    )
    monkeypatch.setattr(
        "app.core.supabase_jwt.jwt.PyJWKClient",
        lambda url, timeout: jwks_urls.append(url) or jwks_client,
    )
    monkeypatch.setattr(user_repository, "get_by_id", lambda user_id: profile(user_id))

    response = client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {es256_token}"},
    )

    assert response.status_code == 200
    assert response.json()["id"] == TEST_USER_ID
    assert jwks_urls == [
        "https://project.example/auth/v1/.well-known/jwks.json"
    ]


def test_protected_openapi_routes_declare_bearer_auth():
    operation = app.openapi()["paths"]["/api/v1/detect"]["post"]

    assert operation["security"] == [{"HTTPBearer": []}]


def test_es256_token_with_invalid_signature_is_rejected(monkeypatch, supabase_settings):
    signing_key = ec.generate_private_key(ec.SECP256R1())
    other_key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    es256_token = jwt.encode(
        {
            "sub": TEST_USER_ID,
            "aud": "authenticated",
            "iss": "https://project.example/auth/v1",
            "exp": int((now + timedelta(minutes=30)).timestamp()),
            "iat": int(now.timestamp()),
        },
        signing_key,
        algorithm="ES256",
        headers={"kid": "supabase-test-key"},
    )
    jwks_client = SimpleNamespace(
        get_signing_key_from_jwt=lambda token: SimpleNamespace(key=other_key.public_key())
    )
    monkeypatch.setattr("app.core.supabase_jwt._jwks_client", lambda url: jwks_client)

    response = client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {es256_token}"},
    )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "TOKEN_INVALID"


def test_es256_jwks_connection_failure_returns_service_unavailable(
    monkeypatch, supabase_settings
):
    signing_key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    es256_token = jwt.encode(
        {
            "sub": TEST_USER_ID,
            "aud": "authenticated",
            "iss": "https://project.example/auth/v1",
            "exp": int((now + timedelta(minutes=30)).timestamp()),
            "iat": int(now.timestamp()),
        },
        signing_key,
        algorithm="ES256",
        headers={"kid": "supabase-test-key"},
    )

    def fail_to_fetch(token):
        raise jwt.PyJWKClientConnectionError("JWKS unavailable")

    monkeypatch.setattr(
        "app.core.supabase_jwt._jwks_client",
        lambda url: SimpleNamespace(get_signing_key_from_jwt=fail_to_fetch),
    )

    response = client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {es256_token}"},
    )

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "AUTH_VERIFICATION_UNAVAILABLE"


def test_admin_user_listing_uses_profile_role_and_blocks_regular_users(
    monkeypatch, supabase_settings
):
    monkeypatch.setattr(
        user_repository,
        "get_by_id",
        lambda user_id: profile(user_id, role="admin" if user_id == "admin-id" else "user"),
    )
    monkeypatch.setattr(
        user_repository,
        "list_all",
        lambda page, page_size: ([profile(role="user")], 1),
    )

    denied = client.get(
        "/api/v1/admin/users",
        headers={"Authorization": f"Bearer {token('regular-id')}"},
    )
    assert denied.status_code == 403

    allowed = client.get(
        "/api/v1/admin/users",
        headers={"Authorization": f"Bearer {token('admin-id')}"},
    )
    assert allowed.status_code == 200
    assert allowed.json()["total"] == 1


def test_suspended_profile_cannot_use_protected_routes(monkeypatch, supabase_settings):
    monkeypatch.setattr(
        user_repository,
        "get_by_id",
        lambda user_id: profile(user_id, status="suspended"),
    )
    response = client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {token()}"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "ACCOUNT_SUSPENDED"


def test_login_endpoint_is_not_exposed_by_backend():
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "test@example.com", "password": "wrong-password"},
    )
    assert response.status_code == 404
