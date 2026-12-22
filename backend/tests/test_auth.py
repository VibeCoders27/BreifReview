"""Mocked tests for Supabase authentication and optional/required auth dependencies."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from supabase_auth.errors import (
    AuthApiError,
    AuthInvalidJwtError,
    AuthRetryableError,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import analyzer  # noqa: E402
import auth  # noqa: E402
from main import app, auth_failure_handler  # noqa: E402

client = TestClient(app)


def _mock_groq_ok() -> MagicMock:
    payload = {
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Website",
                "value": "Bakery website",
                "status": "confirmed",
                "quote": "bakery website",
                "quoteSource": "request",
            }
        ],
        "checklist": [{"id": "c1", "text": "Build bakery website.", "pointId": "p1"}],
        "questions": [],
        "contradictions": [],
    }
    mock_client = MagicMock()
    mock_client.chat.completions.create.return_value = SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(content=json.dumps(payload)),
                finish_reason="stop",
            )
        ]
    )
    return mock_client


def _mock_supabase_user(user_id: str = "user-uuid-123", is_anonymous: bool = False) -> MagicMock:
    mock_sb = MagicMock()
    mock_sb.auth.get_user.return_value = SimpleNamespace(
        user=SimpleNamespace(id=user_id, is_anonymous=is_anonymous)
    )
    return mock_sb


def _mock_supabase_error(exc: Exception) -> MagicMock:
    mock_sb = MagicMock()
    mock_sb.auth.get_user.side_effect = exc
    return mock_sb


def test_analyze_without_token_skips_supabase_and_succeeds() -> None:
    with (
        patch.object(auth, "get_supabase_client") as mock_sb_factory,
        patch.object(analyzer, "create_groq_client", return_value=_mock_groq_ok()),
    ):
        response = client.post("/analyze", json={"request": "Build a bakery website."})

    assert response.status_code == 200
    mock_sb_factory.assert_not_called()


def test_analyze_with_valid_token_succeeds() -> None:
    mock_sb = _mock_supabase_user(user_id="11111111-1111-4111-8111-111111111111")
    with (
        patch.object(auth, "get_supabase_client", return_value=mock_sb),
        patch.object(analyzer, "create_groq_client", return_value=_mock_groq_ok()),
    ):
        response = client.post(
            "/analyze",
            json={"request": "Build a bakery website."},
            headers={"Authorization": "Bearer valid.jwt.token"},
        )

    assert response.status_code == 200
    mock_sb.auth.get_user.assert_called_once_with("valid.jwt.token")


@pytest.mark.parametrize(
    "header_value",
    [
        "",
        "   ",
        "Token some-token",
        "Bearer",
        "Bearer   ",
    ],
)
def test_analyze_with_malformed_authorization_header_returns_401(header_value: str) -> None:
    response = client.post(
        "/analyze",
        json={"request": "Build a bakery website."},
        headers={"Authorization": header_value},
    )

    assert response.status_code == 401
    body = response.json()
    assert set(body.keys()) == {"error"}
    assert body["error"]["code"] == "UNAUTHENTICATED"


@pytest.mark.parametrize(
    "exc",
    [
        AuthInvalidJwtError("invalid jwt"),
        AuthApiError("JWT expired", status=401, code="bad_jwt"),
        AuthApiError("Forbidden", status=403, code="forbidden"),
    ],
)
def test_analyze_with_invalid_or_expired_token_returns_401(exc: Exception) -> None:
    mock_sb = _mock_supabase_error(exc)
    with patch.object(auth, "get_supabase_client", return_value=mock_sb):
        response = client.post(
            "/analyze",
            json={"request": "Build a bakery website."},
            headers={"Authorization": "Bearer expired.jwt.token"},
        )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"


def test_analyze_with_anonymous_user_token_returns_401() -> None:
    mock_sb = _mock_supabase_user(user_id="anon-uuid", is_anonymous=True)
    with patch.object(auth, "get_supabase_client", return_value=mock_sb):
        response = client.post(
            "/analyze",
            json={"request": "Build a bakery website."},
            headers={"Authorization": "Bearer anon.jwt.token"},
        )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"


@pytest.mark.parametrize(
    "exc",
    [
        AuthRetryableError("upstream timeout", status=504),
        AuthApiError("Internal error", status=502, code="unexpected_failure"),
        httpx.ConnectError("connection refused"),
    ],
)
def test_analyze_when_supabase_auth_unavailable_returns_503(exc: Exception) -> None:
    mock_sb = _mock_supabase_error(exc)
    with patch.object(auth, "get_supabase_client", return_value=mock_sb):
        response = client.post(
            "/analyze",
            json={"request": "Build a bakery website."},
            headers={"Authorization": "Bearer valid.jwt.token"},
        )

    assert response.status_code == 503
    body = response.json()
    assert body["error"]["code"] == "AUTH_UNAVAILABLE"


def test_update_with_invalid_token_returns_401_without_calling_groq() -> None:
    brief = {
        "originalRequest": "Build a bakery website.",
        "replies": [],
        "points": [],
        "checklist": [],
        "questions": [],
        "contradictions": [],
    }
    mock_sb = _mock_supabase_error(AuthInvalidJwtError("invalid"))

    with (
        patch.object(auth, "get_supabase_client", return_value=mock_sb),
        patch.object(analyzer, "create_groq_client") as mock_groq_factory,
    ):
        response = client.post(
            "/update",
            json={"brief": brief, "reply": "Launch Friday."},
            headers={"Authorization": "Bearer bad.token"},
        )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"
    mock_groq_factory.assert_not_called()


def test_update_without_token_preserves_existing_behavior() -> None:
    brief = {
        "originalRequest": "Build a bakery website.",
        "replies": [],
        "points": [],
        "checklist": [],
        "questions": [],
        "contradictions": [],
    }
    with (
        patch.object(auth, "get_supabase_client") as mock_sb_factory,
        patch.object(analyzer, "create_groq_client", return_value=_mock_groq_ok()),
    ):
        response = client.post("/update", json={"brief": brief, "reply": "Add menu."})

    assert response.status_code == 200
    mock_sb_factory.assert_not_called()


def test_require_user_id_dependency_enforces_auth_and_ignores_spoofed_owner_id() -> None:
    test_app = FastAPI()
    test_app.add_exception_handler(auth.AuthFailure, auth_failure_handler)

    @test_app.post("/protected-check")
    def protected_check(
        _payload: dict,
        user_id: str = Depends(auth.require_user_id),
    ) -> dict[str, str]:
        return {"ownerId": user_id}

    test_client = TestClient(test_app)

    # 1. Missing Authorization header -> 401 UNAUTHENTICATED
    r_missing = test_client.post("/protected-check", json={"owner_id": "spoofed-id"})
    assert r_missing.status_code == 401
    assert r_missing.json()["error"]["code"] == "UNAUTHENTICATED"

    # 2. Valid token -> extracts verified Supabase user ID, ignoring body owner_id
    mock_sb = _mock_supabase_user(user_id="verified-user-999")
    with patch.object(auth, "get_supabase_client", return_value=mock_sb):
        r_ok = test_client.post(
            "/protected-check",
            json={"owner_id": "spoofed-id"},
            headers={"Authorization": "Bearer valid.token"},
        )
    assert r_ok.status_code == 200
    assert r_ok.json() == {"ownerId": "verified-user-999"}


def test_get_supabase_client_uses_server_secret_key_and_missing_config_returns_503(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    auth._cached_supabase_client.cache_clear()
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)

    response = client.post(
        "/analyze",
        json={"request": "Build a bakery website."},
        headers={"Authorization": "Bearer some.token"},
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "AUTH_UNAVAILABLE"

    monkeypatch.setenv("SUPABASE_URL", "https://proj.supabase.co")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_super_private")
    with patch.object(auth, "create_client", return_value=MagicMock()) as mock_create:
        auth.get_supabase_client()
    mock_create.assert_called_once_with("https://proj.supabase.co", "sb_secret_super_private")
    auth._cached_supabase_client.cache_clear()
