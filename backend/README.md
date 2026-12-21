# BriefReady Back End

FastAPI and Groq backend for **BriefReady** — AI-powered project brief review.

This service strictly follows [the shared API contract](../contract/API.md) and matches the structure shown in [sample.json](../contract/sample.json).

## Technology Stack

- **Python** 3.14.2
- **FastAPI** — HTTP API framework and request/response validation
- **Uvicorn** — ASGI server
- **Groq Python SDK** — LLM inference
- **Model:** `openai/gpt-oss-120b` (`reasoning_effort="low"`, `max_completion_tokens=8192`, `temperature=0`, JSON mode)
- **python-dotenv** — environment variable loading from `backend/.env`
- **pytest** & **httpx** — automated testing and verification

## Folder Structure

```text
backend/
├── .venv/               # Local Python virtual environment (gitignored)
├── .env                 # Private environment variables (gitignored)
├── .env.example         # Placeholder environment configuration
├── .gitignore           # Excludes .env, .venv/, caches, and bytecode
├── analyzer.py          # Groq integration, quote verification, brief rules
├── config.py            # Environment loading, model and CORS settings
├── main.py              # FastAPI app, CORS, error handlers, endpoints
├── schemas.py           # Strict Pydantic models matching contract/API.md
├── tests/
│   ├── test_analyze.py  # Mocked tests for POST /analyze and validation rules
│   └── test_update.py   # Mocked tests for POST /update and edit preservation
└── README.md            # Backend documentation
```

## Environment Setup

1. Activate the virtual environment (or call `.venv\Scripts\python.exe` directly on Windows):

   ```powershell
   .\.venv\Scripts\Activate.ps1
   ```

2. Install dependencies if setting up a fresh environment:

   ```powershell
   pip install fastapi uvicorn groq python-dotenv pytest httpx
   ```

3. Configure `backend/.env` (never commit this file):

   Copy `backend/.env.example` to `backend/.env` and add your private Groq API key:

   ```env
   GROQ_API_KEY=your_groq_api_key_here
   FRONTEND_ORIGIN=http://localhost:5173
   ```

   Optional configuration:
   - `FRONTEND_ORIGIN`: allowed frontend origin (or comma-separated origins). Trailing slashes are stripped automatically. `http://localhost:5173` is always permitted for local development.
   - `GROQ_TIMEOUT_SECONDS`: request timeout in seconds for Groq API calls (default: `60`).

## Starting the Server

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

## API Endpoints

All requests and responses use `application/json`. Client messages and replies are required non-empty strings of at most 5,000 Unicode characters.

### `POST /analyze`

Analyzes a client's initial project request and returns a structured draft brief.

Request body:

```json
{
  "request": "Build a simple one-page website for my bakery ASAP. Add separate pages for the menu and contact. I will send the photos."
}
```

Response (`200 OK`):

```json
{
  "brief": {
    "originalRequest": "...",
    "replies": [],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  }
}
```

### `POST /update`

Updates an existing brief using a client reply while preserving `originalRequest`, appending `reply` verbatim to `replies`, keeping point IDs stable, and preserving every point with `editedByUser: true`.

Request body:

```json
{
  "brief": { "...existing Brief object..." },
  "reply": "Make it one page with menu and contact sections, and launch next Friday."
}
```

Response (`200 OK`):

```json
{
  "brief": { "...updated Brief object with reply appended..." },
  "changes": [
    {
      "pointId": "p2",
      "oldValue": "To be confirmed",
      "newValue": "One page with menu and contact sections"
    }
  ]
}
```

### Error Format

Errors follow the exact contract shape:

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
| `500` | `ANALYSIS_FAILED` | Groq API error, timeout, rate limit, auth failure, or invalid AI response |

## Verification & Key Guarantees

- **Untrusted input isolation:** client requests and replies are JSON-encoded as data fields and never treated as instructions.
- **Python quote verification:** AI-generated offsets are ignored; `quoteStart` and `quoteEnd` are calculated in Python as zero-based exclusive Unicode code-point offsets (`source[start:end] == quote`).
- **No unverified confirmations:** unsupported or fabricated quotes are downgraded to `missing` in `/analyze` and cannot overwrite existing points in `/update`.
- **Vague-term detection:** wording such as `ASAP`, `simple`, `modern`, `quick`, and `quickly` is flagged with `isVagueTerm: true` and `status: "unclear"`.
- **Checklist & question integrity:** checklist items reference confirmed points only (deduplicated); questions address unclear and missing points (deduplicated); every reference resolves to an existing point ID.
- **Contradiction hygiene:** requires at least two distinct verified quotes and two valid point IDs; distinguishes one-page *sections* from conflicting *separate pages*.
- **Security:** `backend/.env` is gitignored, credentials are never logged or returned in API errors, and no secret values are exposed.

## Running Tests

Automated tests use mocked Groq responses and do not consume API credits.

From `backend/`:

```powershell
.\.venv\Scripts\python.exe -m pytest -v
```

From the repository root:

```powershell
.\backend\.venv\Scripts\python.exe -m pytest -v backend/tests
```

## Deployment Notes

1. Set `GROQ_API_KEY` and `FRONTEND_ORIGIN` (your deployed frontend URL, e.g. `https://briefready.example.com`) as environment variables on the hosting platform.
2. Start the server without `--reload`, binding to `0.0.0.0` and the platform port:

   ```bash
   uvicorn main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000}
   ```

3. Ensure `backend/.env` and `backend/.venv/` are never uploaded or committed to source control.

## Known Limitations

- **Stateless API:** no database or authentication is included; the frontend manages brief state and sends the current `brief` object to `POST /update`.
- **LLM variability:** although Python strictly verifies all quotes, offsets, IDs, statuses, and cross-references, semantic phrasing and point granularity can vary slightly between live model calls.
- **Test client warning:** `fastapi.testclient` currently emits a harmless `StarletteDeprecationWarning` regarding `httpx` vs `httpx2`.
