# BriefReady Back End

FastAPI and Groq backend for **BriefReady** — AI-powered project brief review.

This service strictly follows [the shared API contract](../contract/API.md) and matches the structure shown in [sample.json](../contract/sample.json).

## Prerequisites

- **Python** 3.14.2 (recommended; compatible with Python 3.11+)
- A private **Groq API key** for `openai/gpt-oss-120b`
- Git (optional, for version control)

## Technology Stack

- **FastAPI** — HTTP API framework, validation, and OpenAPI docs
- **Uvicorn** — ASGI server
- **Groq Python SDK** — LLM inference (`openai/gpt-oss-120b`, `reasoning_effort="low"`, `max_completion_tokens=8192`, `temperature=0`, JSON mode)
- **Pydantic** v2 — strict request/response schemas
- **python-dotenv** — environment variable loading from `backend/.env`
- **pytest** & **httpx** — automated testing and verification

## Folder Structure

```text
backend/
├── .venv/                   # Local Python virtual environment (gitignored)
├── .env                     # Private environment variables (gitignored)
├── .env.example             # Placeholder environment configuration
├── .gitignore               # Ignores .env, .venv/, caches; keeps .env.example visible
├── analyzer.py              # Groq integration, quote verification, brief rules
├── config.py                # Environment, CORS, logging, and rate-limit config
├── main.py                  # FastAPI app, /health, /analyze, /update, middleware
├── rate_limit.py            # Thread-safe sliding-window in-memory rate limiter
├── requirements.txt         # Pinned runtime and test dependencies
├── schemas.py               # Strict Pydantic models matching contract/API.md
├── tests/
│   ├── conftest.py          # Shared fixtures (resets rate limiter between tests)
│   ├── test_analyze.py      # Mocked tests for POST /analyze and shared rules
│   ├── test_update.py       # Mocked tests for POST /update and edit preservation
│   └── test_regressions.py  # Regression tests for audit & integration fixes
└── README.md                # Backend documentation
```

## Setup & Installation

1. Create or activate the virtual environment (Windows PowerShell):

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

2. Install dependencies from `requirements.txt`:

   ```powershell
   pip install -r requirements.txt
   ```

3. Configure environment variables by copying `backend/.env.example` to `backend/.env` (never commit `backend/.env`):

   ```env
   GROQ_API_KEY=your_groq_api_key_here
   FRONTEND_ORIGIN=http://localhost:5173
   ```

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `GROQ_API_KEY` | *(required)* | Private Groq API key (never logged or exposed) |
| `APP_ENV` | `development` | Set to `production` to disable automatic localhost CORS origins |
| `FRONTEND_ORIGIN` | *(empty)* | Allowed frontend origin(s), comma-separated; trailing slashes stripped; `*` rejected |
| `GROQ_TIMEOUT_SECONDS` | `60` | Timeout in seconds for Groq API calls |
| `LOG_LEVEL` | `INFO` | Logging level (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `RATE_LIMIT_ENABLED` | `true` | Enable/disable per-IP rate limiting on `/analyze` and `/update` |
| `RATE_LIMIT_REQUESTS` | `30` | Maximum requests per IP per window |
| `RATE_LIMIT_WINDOW_SECONDS` | `60` | Sliding rate-limit window duration in seconds |

## Running the Backend

From the repository root (`BreifReview/`):

```powershell
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --reload
```

Or from inside `backend/`:

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
```

- Base URL: `http://127.0.0.1:8000`
- Swagger UI: `http://127.0.0.1:8000/docs`
- OpenAPI JSON: `http://127.0.0.1:8000/openapi.json`

## API Endpoints

### `GET /health`

Lightweight health-check endpoint (exempt from rate limiting, no secrets, no Groq calls).

Response (`200 OK`):

```json
{
  "status": "ok"
}
```

### `POST /analyze`

Analyzes a client's initial project request and returns a structured brief matching [contract/API.md](../contract/API.md).

Request body:

```json
{
  "request": "Build a modern website for my bakery quickly."
}
```

Response (`200 OK`):

```json
{
  "brief": {
    "originalRequest": "Build a modern website for my bakery quickly.",
    "replies": [],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  }
}
```

### `POST /update`

Updates an existing brief with a client reply while preserving `originalRequest`, appending `reply` verbatim to `replies`, preserving every point with `editedByUser: true`, keeping IDs stable, reconciling answered questions (including vague deadlines), and blocking contradictory checklist actions.

Request body:

```json
{
  "brief": { "...existing Brief object..." },
  "reply": "The launch deadline is January 15, 2027, at 5 PM IST."
}
```

Response (`200 OK`):

```json
{
  "brief": { "...updated Brief object..." },
  "changes": [
    {
      "pointId": "p3",
      "oldValue": "To be confirmed",
      "newValue": "January 15, 2027, at 5 PM IST"
    }
  ]
}
```

### Error Responses

OpenAPI/Swagger accurately documents HTTP `400`, `429`, and `500` responses (no misleading `422` validation entries). All errors use the structured format:

```json
{
  "error": {
    "code": "TEXT_TOO_LONG",
    "message": "Please use 5,000 characters or fewer."
  }
}
```

| HTTP Status | Error Code | Meaning |
| --- | --- | --- |
| `400` | `INVALID_INPUT` | Missing, blank, malformed, or invalid input/brief |
| `400` | `TEXT_TOO_LONG` | Request or reply exceeds 5,000 Unicode characters |
| `429` | `RATE_LIMITED` | Per-IP rate limit exceeded (`Retry-After` header included) |
| `500` | `ANALYSIS_FAILED` | Groq API error, timeout, auth failure, or invalid AI response |

## Rate Limiting

- **Application-level rate limiting** protects `POST /analyze` and `POST /update` using a thread-safe in-memory sliding window (`RATE_LIMIT_REQUESTS` per `RATE_LIMIT_WINDOW_SECONDS` per client IP; respects first IP in `X-Forwarded-For`).
- `GET /health` is exempt from rate limiting.
- Note: rate limiting is separate from the **5,000-character request limit** (`TEXT_TOO_LONG`) and Groq provider `429` handling.
- In multi-worker deployments, use shared/edge rate limiting (reverse proxy, CDN, or Redis) in addition to per-process limits.

## CORS Configuration

- In `development` (default), `http://localhost:5173` and `http://127.0.0.1:5173` are allowed automatically alongside any origins in `FRONTEND_ORIGIN`.
- In `production` (`APP_ENV=production`), **only** explicitly configured `FRONTEND_ORIGIN` values are allowed; localhost origins are **not** added automatically.
- Wildcard `*` origins are rejected because `allow_credentials=True` is enabled.

## Running Automated Tests

Tests use mocked Groq responses and do not consume API credits.

From `backend/`:

```powershell
.\.venv\Scripts\python.exe -m pytest -v
```

From the repository root:

```powershell
.\backend\.venv\Scripts\python.exe -m pytest -v backend/tests
```

## Deployment Configuration

1. Install pinned dependencies:

   ```bash
   pip install -r backend/requirements.txt
   ```

2. Configure platform environment variables (never upload `backend/.env`):
   - `GROQ_API_KEY`
   - `APP_ENV=production`
   - `FRONTEND_ORIGIN=https://your-frontend.example.com`
   - Optional: `RATE_LIMIT_REQUESTS`, `RATE_LIMIT_WINDOW_SECONDS`, `GROQ_TIMEOUT_SECONDS`, `LOG_LEVEL`

3. Start without `--reload`:

   ```bash
   uvicorn main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000}
   ```

4. Configure platform health checks against `GET /health`.

## Troubleshooting

- **`ANALYSIS_FAILED: The analysis service is not configured.`** — Ensure `backend/.env` exists and `GROQ_API_KEY` is populated (restart the server after editing `.env`).
- **`HTTP 429 RATE_LIMITED`** — Wait for the `Retry-After` interval or raise `RATE_LIMIT_REQUESTS` / set `RATE_LIMIT_ENABLED=false` for local load testing.
- **CORS blocked in browser** — Confirm the frontend origin matches `FRONTEND_ORIGIN` exactly (no trailing slash) and check `APP_ENV`.
- **Port 8000 already in use** — Stop the existing process or pass `--port 8001` to Uvicorn.
- **PowerShell activation blocked** — Run `.venv\Scripts\python.exe` directly without activating, or set `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
