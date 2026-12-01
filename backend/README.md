# AcneVision AI: Real-Time Acne Detection System (Backend)

FastAPI backend for **AcneVision AI**. User credentials are managed by Supabase Auth, profiles are loaded from Supabase Postgres, and detection/classification models run in this backend.

---

## 🚀 Key Architectural Features

- **Inference**: `/api/v1/detect` runs the YOLO detector; `/api/v1/classify` runs MobileNetV4-Conv-Medium; `/api/v1/analyze` combines both models and supports Grad-CAM.
- **User identity**: The client signs up and logs in through Supabase Auth; protected profile, scan, and admin routes validate Supabase JWTs. User profile records are stored in `public.profiles`.
- **Scan persistence**: scan results and history are stored in Supabase Postgres through its REST API. There is no local database fallback; configure Supabase before starting protected scan workflows.
- **Model assets**: model weights are external runtime files and are never committed. Classification is unavailable with HTTP 503 until its weights are configured.

---

## Backend compliance report: `INSTRUKSI_FRONTEND_BACKEND.md` (2026-11-26)

**Overall: PARTIAL — integration sign-off is still required.** Backend user authentication and profiles now use Supabase, but mocked tests do not prove a live Supabase project, model tunnel, or mobile end-to-end integration.

| Item | Status | Findings |
|---|---|---|
| **B1 — Supabase JWT** | **Implemented, integration unverified** | [`supabase_jwt.py`](./app/core/supabase_jwt.py) validates RS256/ES256 signatures through Supabase JWKS, plus `iss`, `aud`, `exp`, and `sub`. All protected profile, user-admin, scan, and model-admin routes load role/status from `public.profiles`. |
| **B2 — `/detect`** | **Implemented, integration unverified** | [`detection.py`](./app/routers/detection.py) runs the local detector, validates optional Supabase credentials, and applies separate capture/preview limits. Model weights are not included. |
| **B3 — `/classify` and `/analyze`** | **Implemented, integration unverified** | `/classify` and `/analyze` use the configured MobileNetV4 weights and produce real class probabilities; `/analyze/{analysis_id}/gradcam` serves a user-scoped, memory-cached Grad-CAM for up to 30 minutes. Weights must be provisioned outside Git. |
| **B4 — Scan persistence** | **Partial — web schema parity pending** | [`scan_db.py`](./app/models/scan_db.py) stores scan results in Supabase `scans` with lesions as JSON; it does not yet use the web backend's separate `lesions`/`inference_logs` tables or private `scan-images` storage workflow. |
| **B5 — Hayashi severity** | **Implemented** | The backend thresholds match the instruction: zero → `null`, 1–5 → `mild`, 6–20 → `moderate`, 21–50 → `severe`, and >50 → `very_severe`. |
| **B6 — Other endpoints** | **Partial** | `/scans`, `/scans/{id}`, `/scans/trend`, Supabase-backed `/me`/user-admin routes, and authenticated AI chat routes exist. `/me/stats` is based on the user's Supabase scan history. `/admin/stats/usage`, `/admin/stats/model`, and `/admin/audit-logs` still return hard-coded sample data. |
| **B7 — Model statistics** | **Partial** | `/api/v1/admin/model-stats` reads the model name and weight hash from the model server's `/health` and returns the documented fixed evaluation metrics. However, the separate legacy `/api/v1/admin/stats/model` endpoint still returns fabricated static metrics and a different model name. |
| **B8 — Stable model URL** | **Partial** | `ACNE_MODEL_URL` is configurable, and admin-only `PUT /api/v1/admin/model-url` accepts an HTTPS URL. The override is in process memory and is lost on restart; a named tunnel or persisted configuration/webhook is still needed for a stable demo/production URL. |

### Verification evidence and remaining handoff

- Run backend tests from `backend/`: `.\venv\Scripts\python.exe -m pytest -q`. Auth tests mock Supabase Auth and PostgREST; scan repository tests mock Supabase PostgREST.
- Tests do not exercise a live Supabase project, model tunnel, or mobile end-to-end flow.
- Before sign-off: configure Supabase and apply the SQL schema; verify with a real Supabase user/token and model URL; replace the remaining sample admin telemetry; and decide whether to persist the B8 URL override.

---

## 👥 User Accounts

Users register and sign in through Supabase Auth. The database trigger creates each corresponding `public.profiles` row. To grant administrator access, update the profile from the trusted Supabase SQL editor; do not allow clients to modify `role` or `status`:

```sql
UPDATE public.profiles SET role = 'admin' WHERE email = 'admin@example.com';
```

Existing local `acnevision_users.db` files are no longer read by the backend.
Their scan records are not automatically migrated; back up or migrate any
needed data to Supabase before removing those files.

---

## 🔑 Authentication & Account Endpoints

The client performs signup, login, and logout directly through Supabase Auth.
The backend does not expose `/auth/register`, `/auth/login`, or `/auth/logout`;
send the current Supabase access token as `Authorization: Bearer <token>` to
protected API routes.

- **`GET /api/v1/me`**: Get current authenticated user profile (`id`, `email`, `full_name`, `role`, `status`, `created_at`).
- **`PATCH /api/v1/me`**: Update current user's profile (`full_name`, `avatar_url`).
- **`GET /api/v1/me/stats`**: Aggregate user scan history and latest Hayashi severity metrics.
- **`GET /api/v1/admin/users`**: (Admin only) Paginated list of registered users.
- **`PATCH /api/v1/admin/users/{user_id}`**: (Admin only) Modify user role or suspend/activate account.

## 🧠 Classification and analysis

- **`POST /api/v1/classify`**: Login required; accepts `image` and optional
  `include_gradcam` multipart fields. Returns severity, confidence,
  probabilities, and classification model information.
- **`POST /api/v1/analyze`**: Login required; accepts `image`, `source`,
  `input_method`, and optional `include_gradcam`. Runs detection first, then
  classifies when lesions are found. Response includes `analysis_id`.
- **`GET /api/v1/analyze/{analysis_id}/gradcam`**: Login required; returns
  Grad-CAM generated during analysis or on demand. The image is held in a
  bounded in-memory cache for 30 minutes and is available only to its owner.

The mobile app should send its current Supabase access token with each request.
For long-running requests, refresh the token through the Supabase SDK and retry
only after receiving HTTP 401.

## 💬 AI chat

The authenticated chat API uses Supabase to persist each user's conversations
and messages, and calls Gemini through Google's Interactions API. Set
`GEMINI_API_KEY` in `backend/.env`; the key must remain server-side and must
never be added to the mobile app or committed. The default model is
`gemini-4-hydrogen`; override it with `GEMINI_MODEL` if needed. Requests use
stateless interactions because conversation history is persisted in Supabase.
Apply the chat tables in
`supabase_schema.sql` before using these endpoints. Scan-based recommendations
include classifier severity, lesion count, and available confidence metadata;
low-confidence results are explicitly qualified in the assistant prompt.

- `POST /api/v1/chat/recommendation` (`analysis_id`): create a scan-based
  recommendation and conversation.
- `GET /api/v1/chat/conversations?page=1`: list the signed-in user's chats.
- `POST /api/v1/chat/conversations` (`scan_id`, optional `title`): create a chat.
- `GET /api/v1/chat/conversations/{id}/messages`: load a chat and its scan summary.
- `POST /api/v1/chat/conversations/{id}/messages` (`content`): generate and
  store an assistant reply.
- `DELETE /api/v1/chat/conversations/{id}`: delete the conversation and messages.

Chat generation is limited by `RATE_LIMIT_CHAT_PER_HOUR` per user. If provider
configuration is missing or the provider is unavailable, the API returns an
explicit error instead of presenting a fabricated answer as AI output.

---

## 📁 Directory Structure

```text
backend/
├── app/
│   ├── core/
│   │   ├── config.py
│   │   ├── dependencies.py
│   │   ├── image_cache.py
│   │   ├── supabase_jwt.py
│   │   ├── logger.py
│   │   └── security.py
│   ├── models/
│   │   ├── classification_model.py
│   │   ├── detection_model.py
│   │   ├── scan_db.py
│   │   └── supabase_users.py
│   ├── schemas/
│   │   ├── analyze.py
│   │   ├── classification.py
│   │   ├── common.py
│   │   ├── detection.py
│   │   └── user.py
│   ├── services/
│   │   ├── auth_service.py
│   │   ├── detection_service.py
│   │   ├── gradcam.py
│   │   └── stream_service.py
│   ├── routers/
│   │   ├── api.py
│   │   ├── auth.py
│   │   ├── users.py
│   │   ├── detection.py
│   │   ├── classification.py
│   │   ├── stream.py
│   │   └── health.py
│   ├── utils/
│   │   ├── grading.py
│   │   └── image_ops.py
│   └── main.py
├── tests/
│   ├── test_auth.py
│   ├── test_classification.py
│   └── test_backend_b1_b8.py
├── weights/
│   └── README.md
├── .env.example
├── supabase_schema.sql
├── Dockerfile
├── docker-compose.yml
└── requirements.txt
```

---

## 🛠️ Quickstart & Local Setup

### 1. Prerequisites
- Python 3.10+ (Python 3.11 recommended)
- `pip` or `conda`

### 2. Create Virtual Environment & Install Dependencies
```bash
cd backend
python -m venv venv

# Windows (PowerShell)
.\venv\Scripts\Activate.ps1

# Linux / macOS
source venv/bin/activate

pip install --upgrade pip
pip install -r requirements.txt
```

### 3. Configure Environment
```bash
cp .env.example .env
```

### 4. Run the Development Server
```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

- **Interactive Swagger Documentation**: [http://localhost:8000/docs](http://localhost:8000/docs)
- **ReDoc Documentation**: [http://localhost:8000/redoc](http://localhost:8000/redoc)
- **Health Check**: [http://localhost:8000/api/v1/health](http://localhost:8000/api/v1/health)

---

## 🔗 Connecting with the Existing Mobile Frontend

In `d:\git\acnevision-mobile`:

1. Copy `.env.example` to `.env` (if not already done):
   ```bash
   cp .env.example .env
   ```
   Set `SUPABASE_URL`, `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`,
   `SUPABASE_JWT_AUDIENCE`, and `SUPABASE_SECRET_KEY` in `backend/.env`, then apply `supabase_schema.sql`
   in the Supabase SQL editor. Docker Compose loads this same `.env` file.
2. Set `VITE_USE_MOCK=false` to route real traffic to the FastAPI backend for local browser development:
   ```env
   VITE_USE_MOCK=false
   VITE_API_BASE_URL=http://localhost:8000/api/v1
   ```
3. Start the frontend:
   ```bash
   npm run dev
   ```
The mobile app must be able to reach the configured backend URL. `localhost` works only when the browser and backend are on the same machine; for an APK, configure a reachable HTTPS backend URL.

## Model configuration and Supabase scan history

`/api/v1/detect` and `/api/v1/analyze` run the configured local model weights.
`ACNE_MODEL_URL` is used for model administration and health reporting. Set
these values in `backend/.env`:

```env
ACNE_MODEL_URL=https://<current-tunnel-or-stable-domain>/api/v1
ACNE_MODEL_TIMEOUT_S=60
CLASSIFICATION_WEIGHTS=weights/classification/mobilenetv4_conv_medium.pth
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_JWKS_URL=https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json
SUPABASE_JWT_ISSUER=https://<project-ref>.supabase.co/auth/v1
SUPABASE_JWT_AUDIENCE=authenticated
SUPABASE_SECRET_KEY=<server-only-secret-key>
```

Apply [`supabase_schema.sql`](./supabase_schema.sql) in the Supabase SQL editor
to create the `profiles` and `scans` tables, the profile creation trigger,
user-scoped RLS policies, and the admin scan-statistics function. Supabase client SDKs handle signup, login, and token
refresh; the backend verifies access tokens using the public JWKS endpoint and
uses `SUPABASE_SECRET_KEY` only for server-side profile and scan operations.
Never ship this server key in the mobile app.

The classification weight file is not tracked by Git; set `CLASSIFICATION_WEIGHTS`
to the separately supplied checkpoint. Cloudflare quick-tunnel URLs change when the model server restarts. Ask the
model team for the current URL before a test, or use the admin-only
`PUT /api/v1/admin/model-url` endpoint to update it for the current backend
process. A named tunnel or stable hosted endpoint is recommended for demos and
production. Admin-only model statistics are read from the model server's
`/health`; an unavailable health service returns an explicit gateway error.
Grant backend administrator access by setting `public.profiles.role='admin'`
from a trusted administrative channel. The API checks the profile in Supabase;
profile role/status fields cannot be changed by a user through the client.

### Detection rate limits

`POST /api/v1/detect` uses separate one-hour quotas for `capture` and `preview`:
guest quotas are 20 and 240 requests per client IP; authenticated quotas are 60
and 600 requests per user. `POST /api/v1/analyze` and `/api/v1/classify` are each limited to 60 requests
per authenticated user per hour. A limited response is HTTP 429 with
`error.code=RATE_LIMITED` and a `Retry-After` header. The limits are in-memory
per backend process and can be overridden with the `RATE_LIMIT_*` variables in
`.env`. Uploads are limited to 10 MiB and JPEG, PNG, or WEBP; image EXIF
orientation is applied during decoding. Bbox values remain normalized to the
0–1 image range, matching the web backend response.

Mobile request example:

```bash
curl -X POST "$VITE_API_BASE_URL/detect" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -F "image=@acne-photo.jpg;type=image/jpeg" \
  -F "source=mobile" \
  -F "input_method=camera" \
  -F "mode=capture"
```

Authenticated classification and analysis examples:

```bash
curl -X POST "$VITE_API_BASE_URL/classify" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -F "image=@acne-photo.jpg;type=image/jpeg" \
  -F "include_gradcam=true"

curl -X POST "$VITE_API_BASE_URL/analyze" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -F "image=@acne-photo.jpg;type=image/jpeg" \
  -F "source=mobile" \
  -F "input_method=camera" \
  -F "include_gradcam=false"

curl "$VITE_API_BASE_URL/analyze/$ANALYSIS_ID/gradcam" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN"
```

Set `CLASSIFICATION_WEIGHTS` to the separately supplied
`mobilenetv4_conv_medium.pth` file. The model metadata/configuration is tracked
at `weights/classification/models_config.json`; the weights are intentionally excluded.

