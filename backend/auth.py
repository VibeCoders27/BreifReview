"""Supabase authentication helpers and FastAPI dependencies."""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any, Optional

import httpx
from fastapi import Request
from supabase import Client, create_client
from supabase_auth.errors import (
    AuthApiError,
    AuthError as SupabaseAuthError,
    AuthInvalidCredentialsError,
    AuthInvalidJwtError,
    AuthRetryableError,
    AuthSessionMissingError,
)

from config import SupabaseConfigError, require_supabase_config

logger = logging.getLogger("briefready")


class AuthFailure(Exception):
    """Raised when authentication fails (401) or Supabase Auth is unavailable (503)."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


@lru_cache(maxsize=4)
def _cached_supabase_client(url: str, secret_key: str) -> Client:
    return create_client(url, secret_key)


def get_supabase_client() -> Client:
    """Return a Supabase client configured with the server-only secret key."""
    url, secret_key = require_supabase_config()
    return _cached_supabase_client(url, secret_key)


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    """Extract Bearer token from Authorization header.

    Returns None if no Authorization header is present.
    Raises AuthFailure(401) if the header is present but malformed.
    """
    if authorization is None:
        return None

    stripped = authorization.strip()
    if not stripped:
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Please sign in with a valid session.",
        )

    parts = stripped.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Please sign in with a valid session.",
        )

    return parts[1].strip()


def verify_access_token(token: str, client: Optional[Any] = None) -> str:
    """Verify a Supabase access token and return the authenticated user ID."""
    try:
        sb_client = client if client is not None else get_supabase_client()
    except SupabaseConfigError as exc:
        logger.warning("auth_error=SupabaseConfigError")
        raise AuthFailure(
            503,
            "AUTH_UNAVAILABLE",
            "Authentication service is temporarily unavailable.",
        ) from exc

    try:
        response = sb_client.auth.get_user(token)
    except (AuthRetryableError, httpx.HTTPError, TimeoutError, OSError) as exc:
        logger.warning("auth_error=%s", type(exc).__name__)
        raise AuthFailure(
            503,
            "AUTH_UNAVAILABLE",
            "Could not verify your session right now. Please try again.",
        ) from exc
    except (AuthInvalidJwtError, AuthInvalidCredentialsError, AuthSessionMissingError) as exc:
        logger.info("auth_rejected=%s", type(exc).__name__)
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Your session is invalid or expired. Please sign in again.",
        ) from exc
    except AuthApiError as exc:
        status = getattr(exc, "status", None)
        if isinstance(status, int) and (status >= 500 or status == 429 or status == 0):
            logger.warning("auth_error=AuthApiError status=%s", status)
            raise AuthFailure(
                503,
                "AUTH_UNAVAILABLE",
                "Could not verify your session right now. Please try again.",
            ) from exc
        logger.info("auth_rejected=AuthApiError status=%s", status)
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Your session is invalid or expired. Please sign in again.",
        ) from exc
    except SupabaseAuthError as exc:
        logger.info("auth_rejected=%s", type(exc).__name__)
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Your session is invalid or expired. Please sign in again.",
        ) from exc
    except Exception as exc:
        logger.warning("auth_unexpected_error=%s", type(exc).__name__)
        raise AuthFailure(
            503,
            "AUTH_UNAVAILABLE",
            "Could not verify your session right now. Please try again.",
        ) from exc

    user = getattr(response, "user", None)
    user_id = getattr(user, "id", None)
    is_anonymous = bool(getattr(user, "is_anonymous", False))

    if not isinstance(user_id, str) or not user_id.strip() or is_anonymous:
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Please sign in to access your saved projects.",
        )

    return user_id.strip()


def get_optional_user_id(request: Request) -> Optional[str]:
    """FastAPI dependency for endpoints with optional authentication (/analyze, /update)."""
    token = _extract_bearer_token(request.headers.get("authorization"))
    if token is None:
        return None
    return verify_access_token(token)


def require_user_id(request: Request) -> str:
    """FastAPI dependency for endpoints requiring a signed-in user (/projects)."""
    token = _extract_bearer_token(request.headers.get("authorization"))
    if token is None:
        raise AuthFailure(
            401,
            "UNAUTHENTICATED",
            "Please sign in to access your saved projects.",
        )
    return verify_access_token(token)
