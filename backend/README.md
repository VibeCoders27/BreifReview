# BriefReady Back End

FastAPI, Groq AI, and Supabase PostgreSQL backend for **BriefReady** — AI-powered project brief review, editing, and versioned project storage.

This service strictly implements [the shared API contract](../contract/API.md) and matches the example payloads in [sample.json](../contract/sample.json) and [sample-projects.json](../contract/sample-projects.json).

---

## 1. Overview & Architecture

The backend provides two complementary capabilities:

1. **Stateless AI Brief Analysis (`/analyze`, `/update`):** Accepts an unstructured client request and/or extracted document/email `sources` (and follow-up replies), calls Groq (`openai/gpt-oss-120b`), verifies every quote and zero-based Unicode code-point offset in Python (including NFC-safe Devanagari/emoji mapping), detects vague terms and cross-source contradictions, generates briefs in the requested `outputLanguage` (ISO 639-1), reconciles answered questions, and enforces manual-edit (`editedByUser: true`) consistency. Works for both guest users (no token) and signed-in users (optional Bearer token).
2. **Authenticated Project & Version Storage (`/projects/**`):** Verifies Supabase Auth JWTs on the server, isolates projects by verified `owner_id`, stores immutable brief + `ActionState` snapshots in PostgreSQL, and saves new versions atomically via the `public.save_brief_version` RPC function with optimistic concurrency (`baseVersionId`).

---

## 2. Technology Stack & Dependencies

Pinned in [requirements.txt](requirements.txt):

| Package | Version | Purpose |
| --- | --- | --- |
| **Python** | 3.14.2 | Runtime (compatible with Python 3.11+) |
| **FastAPI** | `0.168.3` | HTTP API framework, validation, OpenAPI/Swagger |
| **Uvicorn** | `0.58.0` | ASGI server |
| **Groq Python SDK** | `1.7.0` | LLM inference (`openai/gpt-oss-120b`, `reasoning_effort="low"`, `max_completion_tokens=8192`, `temperature=0`, JSON mode) |
| **Supabase Python SDK** | `2.34.3` | Server-side Supabase Auth JWT verification and PostgREST/RPC database access |
| **Pydantic** | `2.14.4` | Strict request/response schema validation |
| **python-dotenv** | `1.2.4` | Loads `backend/.env` |
| **HTTPX** | `0.28.1` | HTTP client (aligned with `supabase==2.34.3`) |
| **Pytest** | `9.2.0` | Automated unit and regression testing |

---

## 3. Folder & File Structure

```text
backend/
├── .venv/                       # Local Python virtual environment (gitignored)
├── .env                         # Private environment variables (gitignored, never commit)
├── .env.example                 # Placeholder environment template
├── .gitignore                   # Ignores .env, .venv/, caches; keeps .env.example tracked
├── supabase/
│   └── schema.sql               # PostgreSQL tables, indexes, RLS, and save_brief_version()
├── tests/
│   ├── conftest.py              # Shared fixtures (resets rate limiter between tests)
│   ├── test_analyze.py          # Mocked tests for POST /analyze and quote/offset rules
│   ├── test_auth.py             # Mocked tests for Supabase JWT auth (optional & required)
│   ├── test_projects.py         # Mocked tests for /projects CRUD and version listing/reads
│   ├── test_regressions.py      # Regression tests for edits, deadlines, security, CORS, rate limits
│   ├── test_save_brief.py       # Mocked tests for PUT /projects/{projectId}/brief & ActionState
│   └── test_update.py           # Mocked tests for POST /update and edit preservation
├── analyzer.py                  # Groq integration, quote verification, brief rules
├── auth.py                      # Supabase Auth token verification & FastAPI dependencies
├── config.py                    # Env loading, Groq/Supabase/CORS/logging/rate-limit config
├── main.py                      # FastAPI app, routes, middleware, CORS, error handlers
├── rate_limit.py                # Thread-safe in-memory sliding-window rate limiter
├── requirements.txt             # Pinned Python dependencies
├── schemas.py                   # Strict Pydantic models matching contract/API.md
└── README.md                    # Backend documentation
```

---

## 4. Prerequisites & Local Setup

### Prerequisites
- **Python** 3.14.2 (or 3.11+)
- A private **Groq API key** (`GROQ_API_KEY`)
- A **Supabase project** with [supabase/schema.sql](supabase/schema.sql) executed (required for authentication and `/projects` endpoints; `/analyze` and `/update` work without Supabase configured when no `Authorization` header is sent)
- **Windows PowerShell** (commands below use PowerShell syntax)

### Virtual Environment & Dependency Installation

From `backend/` (or using `backend/.venv` from the repository root):

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### Environment Variables (`backend/.env`)

Copy `backend/.env.example` to `backend/.env` and fill in your private credentials (never commit `backend/.env` or place secret keys in frontend files):

```powershell
Copy-Item .env.example .env
```

> **Note:** Frontend environment variables (`VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) are configured separately in `frontend/.env`. Never place `GROQ_API_KEY` or `SUPABASE_SECRET_KEY` in any `VITE_` variable.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GROQ_API_KEY` | *(required for AI)* | Private Groq API key for `/analyze` and `/update` |
| `SUPABASE_URL` | *(required for auth/projects)* | Supabase project URL |
| `SUPABASE_SECRET_KEY` | *(required for auth/projects)* | Server-only privileged Supabase secret key (`service_role`) |
| `APP_ENV` | `development` | Set to `production` to disable automatic localhost CORS origins |
| `FRONTEND_ORIGIN` | *(empty)* | Comma-separated allowed frontend origin(s); trailing slashes stripped; `*` rejected |
| `GROQ_TIMEOUT_SECONDS` | `60` | Timeout in seconds for Groq API requests |
| `LOG_LEVEL` | `INFO` | Logging level (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `RATE_LIMIT_ENABLED` | `true` | Enable or disable per-IP rate limiting on API endpoints |
| `RATE_LIMIT_REQUESTS` | `30` | Maximum requests per IP within the sliding window |
| `RATE_LIMIT_WINDOW_SECONDS` | `60` | Sliding rate-limit window duration in seconds |
| `TRUSTED_PROXY_IPS` | *(empty)* | Comma-separated trusted reverse-proxy IPs allowed to supply `X-Forwarded-For` |

---

## 5. Starting the Server & Core URLs

From the repository root (`BreifReview/`):

```powershell
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --reload
```

Or from inside `backend/`:

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
```

- **Server Base URL:** `http://127.0.0.1:8000`
- **Swagger UI:** `http://127.0.0.1:8000/docs`
- **OpenAPI JSON:** `http://127.0.0.1:8000/openapi.json`
- **Health Check:** `http://127.0.0.1:8000/health`

---

## 6. Implemented API Endpoints

All JSON endpoints use `application/json`. CORS allows `GET`, `POST`, `PATCH`, `PUT`, `DELETE`, `OPTIONS` and `Content-Type`, `Authorization`, `Accept`, `X-Request-ID`.

### System & AI Analysis

| Method & Path | Auth | Success Status | Purpose |
| --- | --- | --- | --- |
| `GET /health` | None (exempt from rate limit) | `200 OK` | Returns `{"status": "ok"}` with no secrets or AI calls (documented in `contract/API.md`) |
| `POST /analyze` | Optional (`Bearer` token) | `200 OK` | Analyzes `request` (≤ 5,000 chars), optional `sources` (≤ 5 sources, ≤ 10,000 chars each, ≤ 25,000 combined), and optional `outputLanguage` (lowercase ISO 639-1, default `en`) |
| `POST /update` | Optional (`Bearer` token) | `200 OK` | Updates `{"brief": Brief, "reply": "..."}` (interprets replies in any language, outputs in `brief.outputLanguage`, preserves `sources` & manual checklist items) |

### Multi-Source, Multilingual & Backward Compatibility Rules

- **Legacy compatibility:** Sending only `{"request": "..."}` returns the legacy brief shape (without `sources`, `outputLanguage`, `sourceId`, or `quoteReferences`) and defaults to English (`en`). Old saved versions without these fields load and round-trip unchanged.
- **Multi-source requests:** Supply `request`, a non-empty `sources` array (`id`, `name`, `kind` in `pasted | pdf | docx | email | text`, `text`), or both. An empty `sources: []` is treated as omitted. For sources-only requests, `originalRequest` is set to the first source's exact text as a display copy (not double-counted against limits or re-analyzed as separate evidence).
- **Multilingual briefs:** `outputLanguage` accepts any lowercase 2-letter ISO 639-1 code (e.g. `en`, `hi`, `mr`). Point titles/values, checklist items, questions, and contradiction explanations/questions are generated in `outputLanguage`, while `status`, `category`, `"To be confirmed"`, and verbatim evidence `quote` strings stay in their original form/language.

### Project Management & Version History

All `/projects` routes require `Authorization: Bearer <access_token>` and apply per-IP rate limiting.

| Method & Path | Success Status | Request Body | Response Body |
| --- | --- | --- | --- |
| `POST /projects` | `201 Created` | `{"name": string, "clientName"?: string \| null}` | `{"project": Project}` |
| `GET /projects` | `200 OK` | — | `{"projects": Project[]}` (sorted `updatedAt desc`, `id asc`) |
| `GET /projects/{projectId}` | `200 OK` | — | `{"project": Project, "currentBrief": SavedBriefVersion \| null}` |
| `PATCH /projects/{projectId}` | `200 OK` | `{"name"?: string, "clientName"?: string \| null}` (≥1 field) | `{"project": Project}` |
| `DELETE /projects/{projectId}` | `204 No Content` | — | Empty body (cascades all versions atomically) |
| `PUT /projects/{projectId}/brief` | `200 OK` | `{"baseVersionId": string \| null, "brief": Brief, "actionState": ActionState}` | `{"project": Project, "currentBrief": SavedBriefVersion}` |
| `GET /projects/{projectId}/versions` | `200 OK` | — | `{"currentVersionId": string \| null, "versions": VersionSummary[]}` (newest first) |
| `GET /projects/{projectId}/versions/{versionId}` | `200 OK` | — | `{"version": SavedBriefVersion}` |

---

## 7. Authentication & Authorization Flow

- **Token Verification ([auth.py](auth.py)):** FastAPI extracts the `Bearer` token from `Authorization` and verifies it with `sb_client.auth.get_user(token)` using `SUPABASE_SECRET_KEY`.
- **Verified Identity:** `owner_id` is taken exclusively from the verified `response.user.id` — never from request bodies or query parameters. Anonymous users (`is_anonymous=True`) are rejected with `401 UNAUTHENTICATED`.
- **Optional Auth (`/analyze`, `/update`):** Requests without an `Authorization` header proceed as guest requests with zero Supabase calls. Requests supplying an invalid, expired, malformed, or anonymous token receive `401 UNAUTHENTICATED`.
- **Ownership Isolation:** Every `/projects` query and RPC filters by `owner_id = user_id`. Accessing another user's project or a non-UUID `projectId` returns `404 PROJECT_NOT_FOUND` with no metadata leakage.
- **Outage Handling:** Missing Supabase config, timeouts, network failures, or 5xx/429 auth errors return `503 AUTH_UNAVAILABLE`.

---

## 8. Supabase Schema, RLS & Atomic Versioning

Defined in [supabase/schema.sql](supabase/schema.sql):

- **`public.projects`:** Stores `id`, `owner_id` (`REFERENCES auth.users(id) ON DELETE CASCADE`), trimmed `name` (1–120 chars), optional trimmed `client_name` (1–120 chars), `created_at`, `updated_at`, and `current_version_id`. Indexed on `(owner_id, updated_at desc, id asc)`.
- **`public.brief_versions`:** Stores immutable snapshots (`id`, `project_id` with `ON DELETE CASCADE`, positive `version_number`, `created_at`, `brief` JSONB, `action_state` JSONB). Enforces `UNIQUE (project_id, version_number)` and `UNIQUE (project_id, id)`. Indexed on `(project_id, version_number desc)`.
- **Cross-Project FK Guard:** `fk_projects_current_version` on `(id, current_version_id) -> brief_versions(project_id, id) DEFERRABLE INITIALLY DEFERRED` prevents a project from ever referencing another project's version.
- **Row Level Security (RLS):** RLS is enabled on both tables. Direct privileges are revoked from `public`, `anon`, and `authenticated`, backed by explicit restrictive deny policies. `service_role` has `SELECT, INSERT, UPDATE, DELETE` on `projects` and `SELECT, INSERT, DELETE` (no `UPDATE`) on `brief_versions` to enforce snapshot immutability.
- **Atomic Version Saving (`public.save_brief_version`):**
  1. Locks the owned project row (`FOR UPDATE`). Returns `'not_found'` (`404`) if missing or owned by another user.
  2. If the submitted `brief` and `action_state` match the current saved version, returns `'unchanged'` with the existing version (safe idempotent retries).
  3. If `baseVersionId` does not match `current_version_id` for a changed snapshot, returns `'conflict'` (`409 VERSION_CONFLICT`).
  4. Otherwise inserts the next sequential `version_number` and updates `projects.current_version_id` and `updated_at` in one transaction (`'created'`).

---

## 9. Error Responses & HTTP Status Codes

OpenAPI/Swagger documents the exact runtime error responses (auto-generated `422` schemas are removed). Every error uses:

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "A newer version of this brief was already saved. Reload and try again."
  }
}
```

| HTTP Status | Error Code | Meaning |
| --- | --- | --- |
| `400` | `INVALID_INPUT` | Missing, blank, malformed JSON, duplicate source IDs, invalid source kinds, invalid brief/`ActionState`, or invalid project metadata |
| `400` | `TEXT_TOO_LONG` | `request`/`reply` > 5,000 chars, `sources` > 5 items, a source's `text` > 10,000 chars, or combined text > 25,000 chars |
| `400` | `INVALID_OUTPUT_LANGUAGE` | Explicitly supplied `outputLanguage` is null, blank, or not a valid lowercase two-letter ISO 639-1 code |
| `401` | `UNAUTHENTICATED` | Missing, malformed, expired, invalid, or anonymous authentication token |
| `404` | `PROJECT_NOT_FOUND` | Project does not exist or belongs to another user |
| `404` | `VERSION_NOT_FOUND` | Version does not exist within the owned project |
| `409` | `VERSION_CONFLICT` | Stale `baseVersionId` on a changed snapshot; reload and resolve before saving |
| `429` | `RATE_LIMITED` | Per-IP rate limit exceeded (`Retry-After` header included) |
| `500` | `ANALYSIS_FAILED` | Groq API failure, timeout, or invalid AI response |
| `500` | `STORAGE_FAILED` | Supabase database/RPC failure or missing storage configuration |
| `503` | `AUTH_UNAVAILABLE` | Supabase Auth unreachable or unconfigured |

---

## 10. Running Tests & Checking Dependencies

Automated tests use mocked Groq and Supabase clients and do not consume API credits or require live credentials.

From the repository root:

```powershell
.\backend\.venv\Scripts\python.exe -m pytest -v backend/tests
.\backend\.venv\Scripts\python.exe -m pip check
```

---

## 11. Current Limitations

- **Live Supabase Integration Verified:** Automated tests (`111/111`) use mocked Groq and Supabase clients so they run offline without consuming API credits. Live end-to-end integration against Supabase has also been verified for Auth JWT verification, `projects` CRUD, `save_brief_version` RPC (Version 1, Version 2, version history, idempotent retry, `409 VERSION_CONFLICT`, and cascade delete), and cross-user ownership isolation.
- **In-Memory Rate Limiter:** `SlidingWindowRateLimiter` stores per-IP windows in process memory; multi-worker production deployments should pair it with edge/proxy or Redis-backed rate limiting.
- **Test Client Warning:** `fastapi.testclient` currently emits a harmless `StarletteDeprecationWarning` regarding `httpx` vs `httpx2`.
