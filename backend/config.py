"""Environment configuration for the BriefReady backend."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env", override=False)

MODEL_NAME = "openai/gpt-oss-120b"
MAX_TEXT_LENGTH = 5000
MAX_SOURCES = 5
MAX_SOURCE_TEXT_LENGTH = 10000
MAX_COMBINED_ANALYSIS_LENGTH = 25000
DEFAULT_DEV_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")
PRODUCTION_ENV_NAMES = frozenset({"production", "prod"})
GROQ_TIMEOUT_SECONDS = float(os.getenv("GROQ_TIMEOUT_SECONDS", "60"))


def get_app_env() -> str:
    """Return the normalized runtime environment name (default: development)."""
    return os.getenv("APP_ENV", os.getenv("ENVIRONMENT", "development")).strip().lower() or "development"


def is_production() -> bool:
    """Return True when running in a production environment."""
    return get_app_env() in PRODUCTION_ENV_NAMES


def get_log_level() -> str:
    """Return the configured logging level."""
    return os.getenv("LOG_LEVEL", "INFO").strip().upper() or "INFO"


def get_groq_api_key() -> str:
    """Return the configured Groq API key without logging or exposing it."""
    return os.getenv("GROQ_API_KEY", "").strip()


class SupabaseConfigError(RuntimeError):
    """Raised when required Supabase configuration is missing."""


def get_supabase_url() -> str:
    """Return the configured Supabase project URL without trailing slashes."""
    return os.getenv("SUPABASE_URL", "").strip().rstrip("/")


def get_supabase_secret_key() -> str:
    """Return the configured server-only Supabase secret key without logging or exposing it."""
    return os.getenv("SUPABASE_SECRET_KEY", "").strip()


def is_supabase_configured() -> bool:
    """Return True when both Supabase URL and secret key are configured."""
    return bool(get_supabase_url() and get_supabase_secret_key())


def require_supabase_config() -> tuple[str, str]:
    """Return (supabase_url, supabase_secret_key) or raise SupabaseConfigError."""
    url = get_supabase_url()
    secret_key = get_supabase_secret_key()
    if not url or not secret_key:
        raise SupabaseConfigError("Supabase storage is not configured.")
    return url, secret_key


def get_allowed_origins() -> list[str]:
    """Return allowed CORS origins without wildcards.

    In development, localhost Vite origins are included automatically.
    In production, only explicitly configured non-wildcard FRONTEND_ORIGIN values are allowed.
    """
    raw = os.getenv("FRONTEND_ORIGIN", "")
    origins: list[str] = []
    for item in raw.split(","):
        cleaned = item.strip().rstrip("/")
        if cleaned and cleaned != "*" and cleaned not in origins:
            origins.append(cleaned)

    if not is_production():
        for dev_origin in DEFAULT_DEV_ORIGINS:
            if dev_origin not in origins:
                origins.append(dev_origin)

    return origins


def is_rate_limit_enabled() -> bool:
    """Return whether application-level API rate limiting is enabled."""
    return os.getenv("RATE_LIMIT_ENABLED", "true").strip().lower() not in ("0", "false", "no", "off")


def get_rate_limit_requests() -> int:
    """Return maximum allowed API requests per IP per rate-limit window."""
    raw = os.getenv("RATE_LIMIT_REQUESTS", "30").strip()
    try:
        return max(1, int(raw))
    except ValueError:
        return 30


def get_rate_limit_window_seconds() -> int:
    """Return the sliding rate-limit window duration in seconds."""
    raw = os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60").strip()
    try:
        return max(1, int(raw))
    except ValueError:
        return 60


def get_trusted_proxy_ips() -> frozenset[str]:
    """Return configured trusted reverse-proxy IPs whose X-Forwarded-For header may be read."""
    raw = os.getenv("TRUSTED_PROXY_IPS", "")
    return frozenset(ip.strip() for ip in raw.split(",") if ip.strip())
