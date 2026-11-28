from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_authentication_is_owned_by_supabase_client():
    for path in ("/api/v1/auth/register", "/api/v1/auth/login", "/api/v1/auth/logout"):
        response = client.post(path)
        assert response.status_code == 404
