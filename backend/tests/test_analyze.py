"""Comprehensive mocked tests for POST /analyze and shared rules."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient
from groq import (
    APIConnectionError,
    APITimeoutError,
    AuthenticationError,
    RateLimitError,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import analyzer  # noqa: E402
from config import MAX_TEXT_LENGTH, MODEL_NAME, get_allowed_origins  # noqa: E402
from main import app  # noqa: E402

client = TestClient(app)


def _make_mock_completion(payload: dict | str, finish_reason: str = "stop") -> SimpleNamespace:
    content = payload if isinstance(payload, str) else json.dumps(payload)
    message = SimpleNamespace(content=content)
    choice = SimpleNamespace(message=message, finish_reason=finish_reason)
    return SimpleNamespace(choices=[choice])


def _make_mock_groq_client(response: SimpleNamespace | Exception) -> MagicMock:
    mock_client = MagicMock()
    if isinstance(response, Exception):
        mock_client.chat.completions.create.side_effect = response
    else:
        mock_client.chat.completions.create.return_value = response
    return mock_client


def _http_response(status_code: int) -> httpx.Response:
    request = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    return httpx.Response(status_code=status_code, request=request, json={"error": {"message": "secret-key-leak"}})


def _sample_request_text() -> str:
    return (
        "Build a simple one-page website for my bakery ASAP. "
        "Add separate pages for the menu and contact. I will send the photos."
    )


def _sample_model_payload() -> dict:
    return {
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Website",
                "value": "A website for the client's bakery",
                "status": "confirmed",
                "quote": "website for my bakery",
                "quoteStart": 0,  # Wrong hint; Python must recompute.
                "quoteEnd": 5,
                "isVagueTerm": False,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": True,  # Backend must force False.
            },
            {
                "id": "p2",
                "category": "constraint",
                "title": "One-page layout",
                "value": "One-page layout",
                "status": "confirmed",  # Downgraded due to contradiction.
                "quote": "one-page",
                "isVagueTerm": False,
                "quoteSource": "request",
            },
            {
                "id": "p3",
                "category": "constraint",
                "title": "Separate-page layout",
                "value": "To be confirmed",
                "status": "unclear",
                "quote": "Add separate pages for the menu and contact",
                "isVagueTerm": False,
                "quoteSource": "request",
            },
            {
                "id": "p4",
                "category": "constraint",
                "title": "Design simplicity",
                "value": "Simple design",
                "status": "confirmed",  # Must become unclear (vague).
                "quote": "simple",
                "isVagueTerm": False,
                "quoteSource": "request",
            },
            {
                "id": "p5",
                "category": "date",
                "title": "Deadline",
                "value": "To be confirmed",
                "status": "unclear",
                "quote": "ASAP",
                "isVagueTerm": True,
                "quoteSource": "request",
            },
            {
                "id": "p6",
                "category": "budget",
                "title": "Project budget",
                "value": "To be confirmed",
                "status": "missing",
                "quote": None,
                "isVagueTerm": False,
                "quoteSource": None,
            },
            {
                "id": "p7",
                "category": "feature",
                "title": "Hallucinated mobile app",
                "value": "Build an iOS app",
                "status": "confirmed",  # Unverified quote -> missing.
                "quote": "build an iOS app",
                "isVagueTerm": False,
                "quoteSource": "request",
            },
        ],
        "checklist": [
            {"id": "c1", "text": "Build a website for the bakery.", "pointId": "p1"},
            {"id": "c1b", "text": "build a website for the bakery", "pointId": "p1"},  # Duplicate dropped.
            {"id": "c2", "text": "Use simple design.", "pointId": "p4"},  # Dropped (unclear).
            {"id": "c3", "text": "Build iOS app.", "pointId": "p7"},  # Dropped (missing).
            {"id": "c4", "text": "Invalid item.", "pointId": "p999"},  # Dropped (unknown ID).
        ],
        "questions": [
            {
                "id": "q1",
                "text": "Should the menu and contact be sections or separate pages?",
                "pointId": "p2",
                "priority": 1,
            },
            {
                "id": "q1b",
                "text": "should the menu and contact be sections or separate pages",
                "pointId": "p2",
                "priority": 2,
            },  # Duplicate dropped.
            {
                "id": "q2",
                "text": "What is the latest acceptable launch date?",
                "pointId": "p5",
                "priority": 2,
            },
            {
                "id": "q3",
                "text": "What is your budget?",
                "pointId": "p6",
                "priority": 2,
            },
            {
                "id": "q4",
                "text": "Invalid question pointing nowhere.",
                "pointId": "does-not-exist",
                "priority": 3,
            },
        ],
        "contradictions": [
            {
                "id": "x1",
                "explanation": "One-page conflicts with separate menu and contact pages.",
                "quotes": ["one-page", "Add separate pages for the menu and contact"],
                "pointIds": ["p2", "p3"],
                "question": "Should the site be one page or multiple pages?",
            },
            {
                "id": "x2",
                "explanation": "False alarm with fabricated quote.",
                "quotes": ["one-page", "not in request"],
                "pointIds": ["p2", "p3"],
                "question": "Should not appear.",
            },
        ],
    }


def test_analyze_valid_detailed_and_contradictory_request() -> None:
    request_text = _sample_request_text()
    mock_groq = _make_mock_groq_client(_make_mock_completion(_sample_model_payload()))

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post(
            "/analyze",
            json={"request": request_text},
            headers={"Origin": "http://localhost:5173"},
        )

    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"

    create_kwargs = mock_groq.chat.completions.create.call_args.kwargs
    assert create_kwargs["model"] == MODEL_NAME
    assert create_kwargs["reasoning_effort"] == "low"
    assert create_kwargs["max_completion_tokens"] == 8192
    assert json.loads(create_kwargs["messages"][1]["content"]) == {"clientRequest": request_text}

    body = response.json()
    assert set(body.keys()) == {"brief"}
    brief = body["brief"]
    assert brief["originalRequest"] == request_text
    assert brief["replies"] == []

    points_by_id = {p["id"]: p for p in brief["points"]}
    p1 = points_by_id["p1"]
    assert p1["status"] == "confirmed"
    assert p1["quoteStart"] == 24
    assert p1["quoteEnd"] == 45
    assert request_text[p1["quoteStart"]:p1["quoteEnd"]] == p1["quote"]
    assert p1["quoteSource"] == "request"
    assert p1["replyIndex"] is None
    assert p1["editedByUser"] is False

    # Contradicted point downgraded to unclear
    assert points_by_id["p2"]["status"] == "unclear"
    assert points_by_id["p2"]["value"] == "To be confirmed"

    # Vague points flagged
    assert points_by_id["p4"]["isVagueTerm"] is True
    assert points_by_id["p4"]["status"] == "unclear"
    assert points_by_id["p5"]["isVagueTerm"] is True
    assert points_by_id["p5"]["status"] == "unclear"

    # Unverified quote downgraded to missing
    p7 = points_by_id["p7"]
    assert p7["status"] == "missing"
    assert p7["value"] == "To be confirmed"
    assert p7["quote"] is None
    assert p7["quoteStart"] is None
    assert p7["quoteEnd"] is None
    assert p7["quoteSource"] is None
    assert p7["replyIndex"] is None

    # Checklist deduplicated and confirmed-only
    assert [item["pointId"] for item in brief["checklist"]] == ["p1"]
    assert len(brief["checklist"]) == 1

    # Questions deduplicated, valid, and cover downgraded p4 and p7
    question_point_ids = {q["pointId"] for q in brief["questions"]}
    assert question_point_ids.issubset(set(points_by_id.keys()))
    assert {"p2", "p4", "p5", "p6", "p7"}.issubset(question_point_ids)
    assert len([q for q in brief["questions"] if q["pointId"] == "p2"]) == 1
    assert all(q["priority"] >= 1 for q in brief["questions"])

    # Only verified contradiction survives
    assert len(brief["contradictions"]) == 1
    assert brief["contradictions"][0]["id"] == "x1"


def test_analyze_vague_terms_detection() -> None:
    request_text = "I need a modern site built quickly and ASAP with simple branding."
    mock_payload = {
        "points": [
            {"id": "p1", "category": "constraint", "title": "Style", "value": "Modern", "status": "confirmed", "quote": "modern", "quoteSource": "request"},
            {"id": "p2", "category": "date", "title": "Speed", "value": "Quickly", "status": "confirmed", "quote": "quickly", "quoteSource": "request"},
            {"id": "p3", "category": "date", "title": "Urgency", "value": "ASAP", "status": "confirmed", "quote": "ASAP", "quoteSource": "request"},
            {"id": "p4", "category": "constraint", "title": "Branding", "value": "Simple", "status": "confirmed", "quote": "simple", "quoteSource": "request"},
        ],
        "checklist": [],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(_make_mock_completion(mock_payload))

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/analyze", json={"request": request_text})

    assert response.status_code == 200
    points = response.json()["brief"]["points"]
    assert all(p["isVagueTerm"] is True for p in points)
    assert all(p["status"] == "unclear" for p in points)
    assert all(p["value"] == "To be confirmed" for p in points)
    assert len(response.json()["brief"]["questions"]) == 4


def test_analyze_one_page_with_sections_has_no_false_contradiction() -> None:
    request_text = "Build a one-page bakery site with a menu section and a contact section."
    mock_payload = {
        "points": [
            {"id": "p1", "category": "constraint", "title": "Layout", "value": "One-page layout", "status": "confirmed", "quote": "one-page", "quoteSource": "request"},
            {"id": "p2", "category": "feature", "title": "Menu section", "value": "Menu section on the page", "status": "confirmed", "quote": "menu section", "quoteSource": "request"},
            {"id": "p3", "category": "feature", "title": "Contact section", "value": "Contact section on the page", "status": "confirmed", "quote": "contact section", "quoteSource": "request"},
        ],
        "checklist": [
            {"id": "c1", "text": "Build a one-page site.", "pointId": "p1"},
            {"id": "c2", "text": "Add a menu section.", "pointId": "p2"},
            {"id": "c3", "text": "Add a contact section.", "pointId": "p3"},
        ],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(_make_mock_completion(mock_payload))

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/analyze", json={"request": request_text})

    assert response.status_code == 200
    brief = response.json()["brief"]
    assert brief["contradictions"] == []
    assert all(p["status"] == "confirmed" for p in brief["points"])
    assert len(brief["checklist"]) == 3


def test_analyze_unicode_code_point_offsets_and_emojis() -> None:
    request_text = "Build a 🎂 bakery site for Café Été by Friday."
    quote = "Café Été"
    mock_payload = {
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Bakery site",
                "value": "Bakery site for Café Été",
                "status": "confirmed",
                "quote": quote,
                "quoteStart": 0,
                "quoteEnd": 1,
                "isVagueTerm": False,
                "quoteSource": "request",
            }
        ],
        "checklist": [{"id": "c1", "text": "Build site for Café Été.", "pointId": "p1"}],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(_make_mock_completion(mock_payload))

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/analyze", json={"request": request_text})

    assert response.status_code == 200
    point = response.json()["brief"]["points"][0]
    start, end = point["quoteStart"], point["quoteEnd"]
    assert request_text[start:end] == quote
    assert start == 26
    assert end == 34


def test_repeated_words_offset_selection() -> None:
    source = "Add a menu page and also update the menu page for dinner."
    # First occurrence starts at 6; second occurrence starts at 36.
    first = analyzer.find_quote_offsets(source, "menu page")
    second = analyzer.find_quote_offsets(source, "menu page", hint_start=35)
    assert first == (6, 15)
    assert second == (36, 45)
    assert source[first[0]:first[1]] == "menu page"
    assert source[second[0]:second[1]] == "menu page"


@pytest.mark.parametrize(
    "payload",
    [
        {"request": ""},
        {"request": "   \n\t  "},
        {},
        {"request": None},
        {"request": 123},
    ],
)
def test_analyze_invalid_or_empty_request(payload: dict) -> None:
    response = client.post("/analyze", json=payload)

    assert response.status_code == 400
    body = response.json()
    assert set(body.keys()) == {"error"}
    assert body["error"]["code"] == "INVALID_INPUT"
    assert body["error"]["message"]


def test_analyze_malformed_json_returns_invalid_input() -> None:
    response = client.post(
        "/analyze",
        content="{not valid json",
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_INPUT"


def test_analyze_request_exceeding_max_length() -> None:
    too_long = "a" * (MAX_TEXT_LENGTH + 1)
    response = client.post("/analyze", json={"request": too_long})

    assert response.status_code == 400
    body = response.json()
    assert set(body.keys()) == {"error"}
    assert body["error"]["code"] == "TEXT_TOO_LONG"
    assert body["error"]["message"] == "Please use 5,000 characters or fewer."


def test_analyze_request_at_exact_max_length_is_accepted() -> None:
    exact_max = "a" * MAX_TEXT_LENGTH
    mock_payload = {
        "points": [
            {
                "id": "p1",
                "category": "other",
                "title": "Project request",
                "value": "To be confirmed",
                "status": "missing",
                "quote": None,
                "quoteSource": None,
            }
        ],
        "checklist": [],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(_make_mock_completion(mock_payload))

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/analyze", json={"request": exact_max})

    assert response.status_code == 200
    assert len(response.json()["brief"]["originalRequest"]) == MAX_TEXT_LENGTH


@pytest.mark.parametrize(
    "exc,expected_snippet",
    [
        (APIConnectionError(request=MagicMock()), "Could not connect"),
        (APITimeoutError(request=MagicMock()), "timed out"),
        (AuthenticationError("bad key", response=_http_response(401), body={"error": {"message": "secret"}}), "authentication failed"),
        (RateLimitError("slow down", response=_http_response(429), body={"error": {"message": "secret"}}), "temporarily busy"),
    ],
)
def test_analyze_groq_api_failures_are_sanitized(exc: Exception, expected_snippet: str) -> None:
    mock_groq = _make_mock_groq_client(exc)

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/analyze", json={"request": "Build a bakery website."})

    assert response.status_code == 500
    body = response.json()
    assert set(body.keys()) == {"error"}
    assert body["error"]["code"] == "ANALYSIS_FAILED"
    assert expected_snippet in body["error"]["message"]
    assert "secret" not in body["error"]["message"]


@pytest.mark.parametrize(
    "raw_content,finish_reason",
    [
        ("not json at all", "stop"),
        ("[]", "stop"),
        ("", "stop"),
        ('{"points": "not-a-list"}', "stop"),
        ('{"points": []', "length"),
    ],
)
def test_analyze_malformed_or_truncated_model_responses(raw_content: str, finish_reason: str) -> None:
    mock_groq = _make_mock_groq_client(_make_mock_completion(raw_content, finish_reason=finish_reason))

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/analyze", json={"request": "Build a bakery website."})

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "ANALYSIS_FAILED"


def test_configurable_production_cors_origin(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FRONTEND_ORIGIN", "https://briefready.example.com/")
    origins = get_allowed_origins()
    assert "https://briefready.example.com" in origins
    assert "http://localhost:5173" in origins
