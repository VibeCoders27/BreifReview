"""Environment configuration for the BriefReady backend."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env", override=False)

MODEL_NAME = "openai/gpt-oss-120b"
MAX_TEXT_LENGTH = 5000
DEFAULT_FRONTEND_ORIGIN = "http://localhost:5173"
GROQ_TIMEOUT_SECONDS = float(os.getenv("GROQ_TIMEOUT_SECONDS", "60"))


def get_groq_api_key() -> str:
    """Return the configured Groq API key without logging or exposing it."""
    return os.getenv("GROQ_API_KEY", "").strip()


def get_allowed_origins() -> list[str]:
    """Return allowed CORS origins, including http://localhost:5173 and any configured origin."""
    raw = os.getenv("FRONTEND_ORIGIN", DEFAULT_FRONTEND_ORIGIN)
    origins: list[str] = []
    for item in raw.split(","):
        cleaned = item.strip().rstrip("/")
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    if DEFAULT_FRONTEND_ORIGIN not in origins:
        origins.append(DEFAULT_FRONTEND_ORIGIN)
    return origins
