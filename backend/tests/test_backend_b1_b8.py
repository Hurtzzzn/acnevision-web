"""
Pengujian Backend AcneVision (B1–B8 & Daftar Periksa Serah Terima #7, #8).

Dapat dijalankan dengan:
    venv\\Scripts\\python.exe -m unittest tests/test_backend_b1_b8.py -v
atau pytest jika tersedia.
"""
import uuid
import unittest
from io import BytesIO
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from cryptography.hazmat.primitives.asymmetric import ec
import jwt
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import get_settings
from app.main import app
from app.models.detection_model import inference_engine
from app.models.supabase_users import user_repository
from app.routers import detection as detection_router
from app.routers.detection import hayashi_severity


TEST_JWT_SECRET = "test-marker-not-used-as-a-signing-key"
TEST_PRIVATE_KEY = ec.generate_private_key(ec.SECP256R1())
SAMPLE_PREDICTION = {
    "raw_boxes": [[10.0, 20.0, 30.0, 40.0], [60.0, 80.0, 90.0, 160.0]],
    "norm_boxes": [[0.1, 0.1, 0.3, 0.2], [0.6, 0.4, 0.9, 0.8]],
    "confidences": [0.91, 0.78],
    "labels": ["Jerawat", "Jerawat"],
    "count": 2,
}


def make_supabase_token(
    sub: str = "user-uuid-123",
    secret: str = TEST_JWT_SECRET,
    audience: str = "authenticated",
    expired: bool = False,
    app_metadata=None,
    include_exp: bool = True,
) -> str:
    now = datetime.now(timezone.utc)
    exp = now - timedelta(minutes=5) if expired else now + timedelta(minutes=30)
    payload = {
        "sub": sub,
        "aud": audience,
        "role": "authenticated",
        "app_metadata": app_metadata or {},
        "iat": int(now.timestamp()),
    }
    if include_exp:
        payload["exp"] = int(exp.timestamp())
    signing_key = TEST_PRIVATE_KEY
    if secret != TEST_JWT_SECRET:
        signing_key = ec.generate_private_key(ec.SECP256R1())
    payload["iss"] = "https://project.example/auth/v1"
    return jwt.encode(
        payload,
        signing_key,
        algorithm="ES256",
        headers={"kid": "supabase-test-key"},
    )


def make_jpeg(size=(100, 200)):
    output = BytesIO()
    Image.new("RGB", size, color=(128, 128, 128)).save(output, format="JPEG")
    return output.getvalue()


class InMemoryScanRepository:
    """Test double for route behavior; PostgREST is tested separately."""

    def __init__(self):
        self.scans = []

    def save(self, user_id, detection_result, original_filename=None):
        image = detection_result["image"]
        row = {
            "id": f"scan-{uuid.uuid4().hex[:12]}",
            "user_id": user_id,
            "detection_id": detection_result["detection_id"],
            "image_width": image["width"],
            "image_height": image["height"],
            "lesions": detection_result["lesions"],
            "summary": detection_result["summary"],
            "model_version": detection_result["model_info"]["detection"]["version"],
            "original_filename": original_filename,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        self.scans.append(row)
        return row

    def list_by_user(self, user_id, page=1, page_size=20):
        rows = sorted(
            (row for row in self.scans if row["user_id"] == user_id),
            key=lambda row: row["created_at"],
            reverse=True,
        )
        offset = (page - 1) * page_size
        return rows[offset : offset + page_size], len(rows)

    def get_by_id(self, scan_id, user_id):
        return next(
            (
                row for row in self.scans
                if row["id"] == scan_id and row["user_id"] == user_id
            ),
            None,
        )

    def trend_by_user(self, user_id, limit=30):
        rows, _ = self.list_by_user(user_id, page=1, page_size=limit)
        return [
            {
                "scan_id": row["id"],
                "created_at": row["created_at"],
                "total_lesions": row["summary"].get("total_lesions", 0),
                "severity": row["summary"].get("severity"),
            }
            for row in rows
        ]

    def all_stats(self):
        return {
            "total_scans": len(self.scans),
            "unique_users": len({row["user_id"] for row in self.scans}),
        }


class TestBackendB1ToB8(unittest.TestCase):
    def setUp(self):
        self.test_repo = InMemoryScanRepository()

        self.settings = get_settings()
        self._orig_url = self.settings.ACNE_MODEL_URL
        self._orig_sb_url = self.settings.SUPABASE_URL
        self._orig_jwks_url = self.settings.SUPABASE_JWKS_URL
        self._orig_jwt_issuer = self.settings.SUPABASE_JWT_ISSUER
        self._orig_secret_key = self.settings.SUPABASE_SECRET_KEY
        self._orig_sb_key = self.settings.SUPABASE_SERVICE_ROLE_KEY
        self._orig_runtime_url = detection_router._runtime_model_url

        self.settings.ACNE_MODEL_URL = "https://mock-model.example/api/v1"
        self.settings.SUPABASE_URL = "https://project.example"
        self.settings.SUPABASE_JWKS_URL = ""
        self.settings.SUPABASE_JWT_ISSUER = ""
        self.settings.SUPABASE_SECRET_KEY = ""
        self.settings.SUPABASE_SERVICE_ROLE_KEY = ""
        detection_router._runtime_model_url = None
        app.state.image_cache.clear()
        self.jwks_patcher = patch(
            "app.core.supabase_jwt._jwks_client",
            return_value=SimpleNamespace(
                get_signing_key_from_jwt=lambda token: SimpleNamespace(
                    key=TEST_PRIVATE_KEY.public_key()
                )
            ),
        )
        self.jwks_patcher.start()

        self.repo_patcher = patch.object(detection_router, "scan_repository", self.test_repo)
        self.repo_patcher.start()
        self.profile_patcher = patch.object(
            user_repository,
            "get_by_id",
            side_effect=lambda user_id: {
                "id": user_id,
                "email": f"{user_id}@example.com",
                "full_name": "Test User",
                "avatar_url": None,
                "role": "admin" if user_id.startswith("admin-") else "user",
                "status": "active",
                "created_at": "2026-01-01T00:00:00Z",
            },
        )
        self.profile_patcher.start()
        self.client = TestClient(app)

    def tearDown(self):
        self.repo_patcher.stop()
        self.profile_patcher.stop()
        self.jwks_patcher.stop()
        self.settings.ACNE_MODEL_URL = self._orig_url
        self.settings.SUPABASE_URL = self._orig_sb_url
        self.settings.SUPABASE_JWKS_URL = self._orig_jwks_url
        self.settings.SUPABASE_JWT_ISSUER = self._orig_jwt_issuer
        self.settings.SUPABASE_SECRET_KEY = self._orig_secret_key
        self.settings.SUPABASE_SERVICE_ROLE_KEY = self._orig_sb_key
        detection_router._runtime_model_url = self._orig_runtime_url

    # ------------------------------------------------------------------
    # B1 & Pengujian #7: Validasi Token Supabase
    # ------------------------------------------------------------------
    def test_b1_rejects_fake_tokens_without_calling_model(self):
        invalid_headers = [
            {"Authorization": "Bearer not-a-jwt"},
            {"Authorization": f"Bearer {make_supabase_token(secret='wrong-secret-key-32-bytes-long!!')}"},
            {"Authorization": f"Bearer {make_supabase_token(audience='anon')}"},
            {"Authorization": f"Bearer {make_supabase_token(expired=True)}"},
            {"Authorization": f"Bearer {make_supabase_token(include_exp=False)}"},
        ]

        with patch.object(inference_engine, "predict") as mock_predict:
            for hdr in invalid_headers:
                res = self.client.post(
                    "/api/v1/detect",
                    files={"image": ("face.jpg", make_jpeg(), "image/jpeg")},
                    headers=hdr,
                )
                self.assertEqual(res.status_code, 401, f"Expected 401 for headers={hdr}, got {res.status_code}")
                self.assertIn("error", res.json())
            mock_predict.assert_not_called()

    def test_b1_guest_detection_requires_no_token_and_is_not_persisted(self):
        with patch.object(inference_engine, "model", object()):
            with patch.object(inference_engine, "predict", return_value={
                "raw_boxes": [],
                "norm_boxes": [],
                "confidences": [],
                "labels": [],
                "count": 0,
            }):
                with patch.object(self.test_repo, "save") as mock_save:
                    response = self.client.post(
                        "/api/v1/detect",
                        files={"image": ("face.jpg", make_jpeg(), "image/jpeg")},
                    )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["is_guest"])
        self.assertIsNotNone(response.json()["upgrade"])
        mock_save.assert_not_called()

    # ------------------------------------------------------------------
    # B2 & B4 & Pengujian #8: /detect + Simpan Scan + GET /scans/{id}
    # ------------------------------------------------------------------
    def test_b2_b4_b6_local_detect_saves_normalized_bboxes_and_retrieves_history(self):
        token = make_supabase_token(sub="user-abc-001")
        with patch.object(inference_engine, "model", object()):
            with patch.object(inference_engine, "predict", return_value=SAMPLE_PREDICTION):
                response = self.client.post(
                    "/api/v1/detect",
                    files={"image": ("selfie.jpg", make_jpeg(), "image/jpeg")},
                    headers={"Authorization": f"Bearer {token}"},
                )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertFalse(body["is_guest"])
        self.assertIsNone(body["upgrade"])
        self.assertEqual(body["image"], {"width": 100, "height": 200})
        self.assertEqual(body["summary"]["total_lesions"], 2)
        self.assertEqual(
            body["lesions"][0]["bbox"],
            {"x1": 0.1, "y1": 0.1, "x2": 0.3, "y2": 0.2},
        )
        self.assertEqual(body["lesions"][0]["det_confidence"], 0.91)

        # B6 / Pengujian #8: GET /scans & GET /scans/{id} & GET /scans/trend
        list_res = self.client.get("/api/v1/scans", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(list_res.status_code, 200)
        list_data = list_res.json()
        self.assertEqual(list_data["total"], 1)
        saved_scan = list_data["items"][0]
        self.assertEqual(saved_scan["detection_id"], body["detection_id"])
        self.assertEqual(saved_scan["model_version"], inference_engine.version)
        self.assertEqual(saved_scan["lesions"], body["lesions"])
        self.assertEqual(saved_scan["image_width"], 100)
        self.assertEqual(saved_scan["image_height"], 200)

        detail_res = self.client.get(
            f"/api/v1/scans/{saved_scan['id']}",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(detail_res.status_code, 200)
        self.assertEqual(detail_res.json()["lesions"], body["lesions"])

        trend_res = self.client.get("/api/v1/scans/trend", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(trend_res.status_code, 200)
        self.assertEqual(trend_res.json()["total"], 1)
        self.assertEqual(trend_res.json()["items"][0]["total_lesions"], 2)

    def test_b2_returns_model_unavailable_instead_of_simulated_results(self):
        with patch.object(inference_engine, "model", None):
            res = self.client.post(
                "/api/v1/detect",
                files={"image": ("selfie.jpg", make_jpeg(), "image/jpeg")},
            )

        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.json()["error"]["code"], "MODEL_UNAVAILABLE")

    def test_analyze_returns_model_unavailable_when_classifier_weights_are_missing(self):
        token = make_supabase_token(sub="user-abc-002")
        with patch("app.routers.detection.get_classifier", return_value=None):
            res = self.client.post(
                "/api/v1/analyze",
                files={"image": ("selfie.jpg", make_jpeg(), "image/jpeg")},
                headers={"Authorization": f"Bearer {token}"},
            )

        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.json()["error"]["code"], "MODEL_UNAVAILABLE")

    def test_b4_does_not_report_success_when_scan_persistence_fails(self):
        token = make_supabase_token()
        with patch.object(inference_engine, "model", object()):
            with patch.object(inference_engine, "predict", return_value=SAMPLE_PREDICTION):
                with patch.object(self.test_repo, "save", side_effect=RuntimeError("database unavailable")):
                    res = self.client.post(
                        "/api/v1/detect",
                        files={"image": ("selfie.jpg", make_jpeg(), "image/jpeg")},
                        headers={"Authorization": f"Bearer {token}"},
                    )

        self.assertEqual(res.status_code, 503)
        self.assertEqual(res.json()["error"]["code"], "SCAN_SAVE_FAILED")

    def test_b3_analyze_returns_detected_lesions_and_real_classification(self):
        token = make_supabase_token(sub="user-abc-003")
        classifier = SimpleNamespace(
            name="MobileNetV4-Conv-Medium",
            version="protein-acne-3",
            predict=lambda image: SimpleNamespace(
                severity="moderate",
                confidence=0.82,
                probabilities={
                    "mild": 0.08,
                    "moderate": 0.82,
                    "severe": 0.08,
                    "very_severe": 0.02,
                },
                is_low_confidence=False,
            ),
        )
        with patch.object(inference_engine, "model", object()):
            with patch.object(inference_engine, "predict", return_value=SAMPLE_PREDICTION):
                with patch("app.routers.detection.get_classifier", return_value=classifier):
                    response = self.client.post(
                        "/api/v1/analyze",
                        files={"image": ("selfie.jpg", make_jpeg(), "image/jpeg")},
                        headers={"Authorization": f"Bearer {token}"},
                    )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["analysis_id"])
        self.assertEqual(body["summary"]["total_lesions"], 2)
        self.assertEqual(body["lesions"][0]["bbox"]["x1"], 0.1)
        self.assertEqual(body["classification"]["severity"], "moderate")
        self.assertEqual(body["classification"]["probabilities"]["moderate"], 0.82)
        self.assertEqual(body["model_info"]["classification"]["version"], "protein-acne-3")
        self.assertNotIn("detection_id", body)
        saved_summary = self.test_repo.scans[-1]["summary"]
        self.assertEqual(saved_summary["severity_confidence"], 0.82)
        self.assertFalse(saved_summary["severity_is_low_confidence"])

        with patch("app.routers.detection.get_classifier", return_value=classifier):
            with patch(
                "app.routers.detection.gradcam_overlay_png_base64",
                return_value="cG5n",
            ) as make_gradcam:
                gradcam_response = self.client.get(
                    f"/api/v1/analyze/{body['analysis_id']}/gradcam",
                    headers={"Authorization": f"Bearer {token}"},
                )
                cached_response = self.client.get(
                    f"/api/v1/analyze/{body['analysis_id']}/gradcam",
                    headers={"Authorization": f"Bearer {token}"},
                )
        self.assertEqual(gradcam_response.status_code, 200)
        self.assertEqual(gradcam_response.json()["gradcam_png_base64"], "cG5n")
        self.assertEqual(cached_response.status_code, 200)
        make_gradcam.assert_called_once()

        other_user = make_supabase_token(sub="user-abc-other")
        not_owned = self.client.get(
            f"/api/v1/analyze/{body['analysis_id']}/gradcam",
            headers={"Authorization": f"Bearer {other_user}"},
        )
        self.assertEqual(not_owned.status_code, 404)

    # ------------------------------------------------------------------
    # B5: Ambang Hayashi
    # ------------------------------------------------------------------
    def test_b5_hayashi_severity_thresholds(self):
        self.assertIsNone(hayashi_severity(0))
        self.assertEqual(hayashi_severity(1), "mild")
        self.assertEqual(hayashi_severity(5), "mild")
        self.assertEqual(hayashi_severity(6), "moderate")
        self.assertEqual(hayashi_severity(20), "moderate")
        self.assertEqual(hayashi_severity(21), "severe")
        self.assertEqual(hayashi_severity(50), "severe")
        self.assertEqual(hayashi_severity(51), "very_severe")
        self.assertEqual(hayashi_severity(300), "very_severe")

    # ------------------------------------------------------------------
    # B7 & B8: /admin/model-stats dan /admin/model-url
    # ------------------------------------------------------------------
    def test_b7_admin_model_stats_fetches_health(self):
        token = make_supabase_token(sub="admin-001", app_metadata={"role": "admin"})
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "status": "ok",
            "model": {
                "name": "AcneVision YOLOv8l tile 2x2 (E9)",
                "weights_sha256": "305dda97",
            },
        }

        mock_http_instance = AsyncMock()
        mock_http_instance.get.return_value = mock_resp
        mock_http_instance.__aenter__.return_value = mock_http_instance
        mock_http_instance.__aexit__.return_value = None

        with patch("app.routers.detection.httpx.AsyncClient", return_value=mock_http_instance):
            res = self.client.get("/api/v1/admin/model-stats", headers={"Authorization": f"Bearer {token}"})

        self.assertEqual(res.status_code, 200)
        det = res.json()["active_models"]["detection"]
        self.assertEqual(det["name"], "AcneVision YOLOv8l tile 2x2 (E9)")
        self.assertEqual(det["weights_sha256"], "305dda97")
        self.assertEqual(det["metrics"]["f1"], 0.583)

    def test_b8_dynamic_model_url_override(self):
        token = make_supabase_token(sub="admin-001", app_metadata={"role": "admin"})
        put_res = self.client.put(
            "/api/v1/admin/model-url",
            json={"model_url": "https://new-tunnel.trycloudflare.com/api/v1/"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(put_res.status_code, 200)
        self.assertEqual(put_res.json()["model_url"], "https://new-tunnel.trycloudflare.com/api/v1")

        get_res = self.client.get("/api/v1/admin/model-url", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(get_res.status_code, 200)
        self.assertEqual(get_res.json()["model_url"], "https://new-tunnel.trycloudflare.com/api/v1")
        self.assertEqual(get_res.json()["source"], "runtime")

    def test_b7_and_b8_require_server_controlled_admin_claim(self):
        token = make_supabase_token(sub="user-ordinary")
        headers = {"Authorization": f"Bearer {token}"}

        stats_res = self.client.get("/api/v1/admin/model-stats", headers=headers)
        update_res = self.client.put(
            "/api/v1/admin/model-url",
            json={"model_url": "https://new-model.example/api/v1"},
            headers=headers,
        )

        self.assertEqual(stats_res.status_code, 403)
        self.assertEqual(update_res.status_code, 403)

    def test_b8_rejects_non_https_model_url(self):
        token = make_supabase_token(sub="admin-001", app_metadata={"role": "admin"})
        res = self.client.put(
            "/api/v1/admin/model-url",
            json={"model_url": "http://127.0.0.1:8000/api/v1"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"]["code"], "INVALID_URL")


if __name__ == "__main__":
    unittest.main()
