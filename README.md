# BriefReady

**Turn messy client messages into structured, evidence-backed project briefs.**

[![React](https://img.shields.io/badge/Frontend-React%2019%20%7C%20TypeScript%20%7C%20Vite-61DAFB?logo=react&logoColor=white)](frontend/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%7C%20Pydantic%20v2-009688?logo=fastapi&logoColor=white)](backend/)
[![Groq](https://img.shields.io/badge/AI-Groq%20API-F55036)](backend/analyzer.py)
[![Tests](https://img.shields.io/badge/Tests-Pytest-0A9EDC?logo=pytest&logoColor=white)](backend/tests/)

BriefReady is an AI-powered project brief review web application. It analyzes unstructured client emails or chat messages, extracts confirmed requirements backed by exact client quotes, flags vague or missing details, detects contradictions, and generates an editable brief alongside an actionable checklist and clarification questions.

---

## Table of Contents

1. [Problem Statement](#problem-statement)
2. [Proposed Solution](#proposed-solution)
3. [Key Features](#key-features)
4. [Technology Stack](#technology-stack)
5. [System Architecture](#system-architecture)
6. [Project Folder Structure](#project-folder-structure)
7. [Installation and Setup](#installation-and-setup)
8. [API Documentation](#api-documentation)
9. [Testing](#testing)
10. [Environment Variables and Security](#environment-variables-and-security)
11. [Future Improvements](#future-improvements)
12. [Contributors](#contributors)
13. [License](#license)

---

## Problem Statement

Freelancers, agencies, and small development teams frequently receive project requests through scattered emails and chat messages. These messages often mix concrete requirements with vague wording (such as `"ASAP"` or `"modern"`), omit critical constraints like budget or final approval, and sometimes contradict themselves. Acting on assumptions leads to scope creep, rework, and client misunderstandings.

---

## Proposed Solution

BriefReady converts an unstructured client message into a structured, interactive project brief governed by a shared [API contract](contract/API.md):

- Every **confirmed** requirement must be supported by a verbatim quote verified against the client's original text or reply history.
- **Unclear** or vague statements and **missing** project details are separated from confirmed facts so assumptions are never treated as agreed scope.
- When the client sends follow-up replies, BriefReady updates unresolved points, reconciles answered questions, tracks exact value changes, and preserves manual edits made by the team.

---

## Key Features

- **Original Request Preservation & Exact Quotation:** Stores `originalRequest` and `replies` verbatim and calculates zero-based Unicode code-point offsets (`quoteStart`, `quoteEnd`) in Python so clicking any point in the UI highlights its exact source span (including emojis and non-ASCII text).
- **Confirmed, Unclear, and Missing Classification:** Separates clear deliverables (`confirmed`) from vague wording (`unclear` with `isVagueTerm: true`) and absent project details (`missing`).
- **Contradiction Detection:** Flags mutually exclusive requirements (such as requesting both a one-page layout and separate pages) with supporting quotes, affected point IDs, and a resolution question, while avoiding false positives on compatible requirements.
- **Deliverables Checklist Generation:** Generates deduplicated action items linked strictly to `confirmed` points.
- **Client Clarification Questions:** Produces prioritized questions (`priority >= 1`) for `unclear` and `missing` points and automatically resolves answered questions on follow-up replies.
- **Client Reply Processing (`POST /update`):** Appends each client reply in order, updates unresolved points using reply evidence (`quoteSource: "reply"`, `replyIndex`), maintains stable point IDs, and returns a `changes` list.
- **Manual Editing & Edit Preservation:** Allows users to edit points inline (`editedByUser: true`). Subsequent `/update` calls preserve manually edited points verbatim and block conflicting checklist items.
- **Checklist State Preservation:** Reconciles checked items and review markers in the frontend across brief updates when point values remain unchanged.
- **AI-Powered Analysis with Safety Guardrails:** Uses Groq (`openai/gpt-oss-120b`) in JSON mode while isolating client text as untrusted data, rejecting unverified/hallucinated quotes, and filtering prompt-injection directives.

---

## Technology Stack

| Layer | Technologies | Purpose |
| --- | --- | --- |
| **Frontend** | React 19, TypeScript (~5.8.3), Vite (6.3.5) | Interactive brief editor, evidence highlighting, action plan view |
| **Backend** | Python (3.14.2), FastAPI (0.168.3), Uvicorn (0.58.0) | REST API, CORS, logging middleware, rate limiting, OpenAPI docs |
| **AI Integration** | Groq Python SDK (1.7.0), `openai/gpt-oss-120b` | Structured brief extraction and reply reconciliation (`temperature=0`, JSON mode) |
| **Validation** | Pydantic v2 (2.14.4), `python-dotenv` (1.2.4) | Strict request/response schema validation and environment loading |
| **Testing & HTTP** | Pytest (9.2.0), HTTPX (0.29.0) | Automated unit/regression test suite and HTTP verification |
| **Contract** | Markdown & JSON ([API.md](contract/API.md), [sample.json](contract/sample.json)) | Shared source of truth between frontend and backend |

---

## System Architecture

The React frontend validates user input locally (1–5,000 characters), sends JSON requests to the FastAPI backend, and validates every response against the shared API contract. The backend enforces per-IP rate limits, wraps untrusted client text as JSON data for the Groq API, verifies every quote and offset in Python, enforces manual-edit and checklist consistency rules, and returns the validated brief.

```mermaid
flowchart LR
    User["User (Freelancer / Team)"] --> Frontend["React + TypeScript UI (Vite :5173)"]
    Frontend -->|"POST /analyze or POST /update (JSON)"| API["FastAPI Backend (:8000)"]
    API --> Guard["Rate Limiter & Pydantic Validation"]
    Guard --> Analyzer["Analyzer & Quote Verifier (Python)"]
    Analyzer <-->|"Prompt + Untrusted Data (JSON Mode)"| Groq["Groq API (openai/gpt-oss-120b)"]
    Analyzer -->|"Verified Brief + Offsets + Changes"| Frontend
```

---

## Project Folder Structure

```text
BreifReview/
├── contract/
│   ├── API.md                  # Shared API contract and evidence rules
│   ├── README.md               # Contract overview
│   └── sample.json             # Example /analyze response payload
├── backend/
│   ├── tests/
│   │   ├── conftest.py         # Shared pytest fixtures (rate-limiter reset)
│   │   ├── test_analyze.py     # Mocked tests for POST /analyze and validation
│   │   ├── test_regressions.py # Regression tests for manual edits, deadlines, security
│   │   └── test_update.py      # Mocked tests for POST /update and edit preservation
│   ├── .env.example            # Backend environment variable template
│   ├── .gitignore              # Excludes .env, .venv/, caches; keeps .env.example tracked
│   ├── README.md               # Backend-specific documentation
│   ├── analyzer.py             # Groq integration, quote verification, brief rules
│   ├── config.py               # Env loading, model, CORS, logging, rate-limit config
│   ├── main.py                 # FastAPI app, /health, /analyze, /update, middleware
│   ├── rate_limit.py           # In-memory sliding-window rate limiter
│   ├── requirements.txt        # Pinned Python dependencies
│   └── schemas.py              # Strict Pydantic models matching contract/API.md
├── frontend/
│   ├── src/
│   │   ├── actionState.ts      # Checklist and question state reconciliation
│   │   ├── api.ts              # Backend HTTP client and contract response validator
│   │   ├── App.tsx             # Main application, brief views, inline editing
│   │   ├── brief.ts            # Brief TypeScript types and Unicode quote helpers
│   │   ├── main.tsx            # React entry point
│   │   ├── ResultSections.tsx  # Checklist, questions, contradictions, reply form
│   │   └── styles.css          # Application styles
│   ├── .env.example            # Frontend environment variable template
│   ├── .gitignore              # Excludes node_modules, dist, local env files
│   ├── index.html              # HTML entry point
│   ├── package.json            # Frontend dependencies and npm scripts
│   ├── package-lock.json       # Locked npm dependency tree
│   ├── README.md               # Frontend-specific documentation
│   ├── tsconfig.json           # TypeScript compiler configuration
│   └── vite.config.ts          # Vite configuration
├── .gitignore                  # Root ignore rules (.env, .venv/, node_modules/, dist/)
└── README.md                   # Project documentation
```

---

## Installation and Setup

Run all commands in **Windows PowerShell**.

### Step A — Clone repository

```powershell
git clone https://github.com/VibeCoders27/BreifReview.git
cd BreifReview
```

### Step B — Backend setup

```powershell
python -m venv backend/.venv
.\backend\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
```

### Step C — Environment configuration

Create `backend/.env` from `backend/.env.example`:

```powershell
Copy-Item backend\.env.example backend\.env
```

Edit `backend/.env` and insert your private Groq API key (leave placeholder values out of version control):

```env
GROQ_API_KEY=your_groq_api_key_here
FRONTEND_ORIGIN=http://localhost:5173
```

Optional backend environment variables supported in `backend/config.py`:

| Variable | Default | Description |
| --- | --- | --- |
| `GROQ_API_KEY` | *(required)* | Private Groq API key used by the backend only |
| `APP_ENV` | `development` | Set to `production` to disable automatic localhost CORS origins |
| `FRONTEND_ORIGIN` | *(empty in prod)* | Comma-separated allowed frontend origins |
| `GROQ_TIMEOUT_SECONDS` | `60` | Timeout in seconds for Groq API requests |
| `LOG_LEVEL` | `INFO` | Application logging level (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `RATE_LIMIT_ENABLED` | `true` | Enable or disable per-IP rate limiting |
| `RATE_LIMIT_REQUESTS` | `30` | Maximum requests per IP within the rate-limit window |
| `RATE_LIMIT_WINDOW_SECONDS` | `60` | Sliding rate-limit window duration in seconds |

### Step D — Start backend

From the repository root:

```powershell
python -m uvicorn main:app --app-dir backend --reload
```

- **Backend API URL:** `http://127.0.0.1:8000`
- **Swagger UI Documentation:** `http://127.0.0.1:8000/docs`

### Step E — Frontend setup

Open a second PowerShell terminal in the repository root, configure `frontend/.env` from `frontend/.env.example`, and start Vite:

```powershell
cd frontend
Copy-Item .env.example .env
npm install
npm run dev
```

- **Frontend URL:** `http://localhost:5173`
- **API Connection:** Configured via `VITE_API_BASE_URL` in `frontend/.env` (defaults to `http://127.0.0.1:8000` in `frontend/.env.example`). The frontend never requires the Groq API key.

---

## API Documentation

All request and response payloads use `application/json`. Client `request` and `reply` strings must be non-empty and at most `5,000` Unicode characters. See [contract/API.md](contract/API.md) for the complete specification.

### `GET /health`

- **Purpose:** Lightweight health check for local verification and hosting probes (exempt from rate limiting, no secrets or AI calls).
- **Endpoint URL:** `http://127.0.0.1:8000/health`
- **Response (`200 OK`):**

```json
{
  "status": "ok"
}
```

### `POST /analyze`

- **Purpose:** Analyzes a client's initial project request and produces a structured draft brief.
- **Endpoint URL:** `http://127.0.0.1:8000/analyze`
- **Request Body:**

```json
{
  "request": "Build a modern website for my bakery quickly."
}
```

- **Response (`200 OK`):** Returns `{"brief": { originalRequest, replies, points, checklist, questions, contradictions }}` matching [contract/sample.json](contract/sample.json).
- **Error Responses:** `400` (`INVALID_INPUT`, `TEXT_TOO_LONG`), `429` (`RATE_LIMITED`), `500` (`ANALYSIS_FAILED`).

### `POST /update`

- **Purpose:** Updates an existing brief using a client reply while preserving `originalRequest`, appending `reply` verbatim to `replies`, preserving `editedByUser: true` points, keeping point IDs stable, and refreshing checklist, questions, and contradictions.
- **Endpoint URL:** `http://127.0.0.1:8000/update`
- **Request Body:**

```json
{
  "brief": {
    "originalRequest": "Build a modern website for my bakery quickly.",
    "replies": [],
    "points": [],
    "checklist": [],
    "questions": [],
    "contradictions": []
  },
  "reply": "The launch deadline is January 15, 2027, at 5 PM IST."
}
```

- **Response (`200 OK`):** Returns `{"brief": { ... }, "changes": [{ "pointId": "...", "oldValue": "...", "newValue": "..." }]}`.
- **Error Responses:** `400` (`INVALID_INPUT`, `TEXT_TOO_LONG`), `429` (`RATE_LIMITED`), `500` (`ANALYSIS_FAILED`).

### Error Response Format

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
| `400` | `INVALID_INPUT` | Missing, blank, malformed JSON, or invalid brief |
| `400` | `TEXT_TOO_LONG` | `request` or `reply` exceeds 5,000 Unicode characters |
| `429` | `RATE_LIMITED` | Per-IP rate limit exceeded (`Retry-After` header included) |
| `500` | `ANALYSIS_FAILED` | Groq API failure, timeout, authentication error, or invalid AI output |

---

## Testing

### Backend tests

Run the mocked Pytest suite from the repository root (does not consume Groq API credits):

```powershell
python -m pytest backend/tests -v
```

*(The previously verified backend test suite had 50 passing tests covering `/analyze`, `/update`, quote offsets, manual-edit conflict protection, deadline reconciliation, prompt-injection resistance, rate limiting, `/health`, and CORS.)*

### Frontend production build

Run TypeScript type-checking and the Vite production build from `frontend/`:

```powershell
cd frontend
npm run build
```

---

## Environment Variables and Security

- **API Key Confidentiality:** `GROQ_API_KEY` must remain private on the backend. Never expose it in frontend code, terminal logs, or API responses.
- **Git Hygiene:** `backend/.env` and `frontend/.env` are excluded via `.gitignore` and must never be committed. Use `backend/.env.example` and `frontend/.env.example` as templates only.
- **CORS Policy:** In `development` (`APP_ENV` unset or `development`), `http://localhost:5173` and `http://127.0.0.1:5173` are allowed alongside `FRONTEND_ORIGIN`. In `production` (`APP_ENV=production`), only explicitly configured non-wildcard `FRONTEND_ORIGIN` origins are permitted.
- **Rate Limiting:** `POST /analyze` and `POST /update` are protected by an in-memory per-IP sliding-window rate limiter (`RATE_LIMIT_REQUESTS` per `RATE_LIMIT_WINDOW_SECONDS`), separate from the 5,000-character input limit and Groq provider rate-limit handling.

---

## Future Improvements

- **Shared / Distributed Rate Limiting:** Replace or supplement the per-process in-memory rate limiter with Redis or reverse-proxy rate limiting for multi-worker deployments.
- **Persistent Brief Storage & Exports:** Add optional database persistence and export formats (Markdown/PDF/JSON) for sharing approved briefs with clients.
- **User Authentication & Workspaces:** Support multi-user accounts and saved project history.
- **End-to-End Browser Tests:** Add Playwright or Cypress tests covering the full React + FastAPI workflow.

---

## Contributors

| Team Member | Role / Responsibilities |
| --- | --- |
| *[Add Name]* | Backend Architecture, FastAPI, Groq AI Integration & Testing |
| *[Add Name]* | Frontend UI, React/TypeScript Implementation & Contract Integration |
| *[Add Name]* | API Contract Design, QA & Documentation |

---

## License

A license has not yet been specified for this repository.
