"""Comprehensive mocked tests for POST /update."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import analyzer  # noqa: E402
from config import MAX_TEXT_LENGTH  # noqa: E402
from main import app  # noqa: E402

client = TestClient(app)


def _make_mock_completion(payload: dict) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(content=json.dumps(payload)),
                finish_reason="stop",
            )
        ]
    )


def _make_mock_groq_client(payload: dict) -> MagicMock:
    mock_client = MagicMock()
    mock_client.chat.completions.create.return_value = _make_mock_completion(payload)
    return mock_client


def _base_brief() -> dict:
    return {
        "originalRequest": "Build a one-page website for my bakery ASAP. Add separate pages for the menu and contact.",
        "replies": [],
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Website",
                "value": "A website for the client's bakery",
                "status": "confirmed",
                "quote": "website for my bakery",
                "quoteStart": 17,
                "quoteEnd": 38,
                "isVagueTerm": False,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": False,
            },
            {
                "id": "p2",
                "category": "constraint",
                "title": "Layout",
                "value": "To be confirmed",
                "status": "unclear",
                "quote": "one-page",
                "quoteStart": 8,
                "quoteEnd": 16,
                "isVagueTerm": False,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": False,
            },
            {
                "id": "p3",
                "category": "constraint",
                "title": "Separate-page layout",
                "value": "To be confirmed",
                "status": "unclear",
                "quote": "Add separate pages for the menu and contact",
                "quoteStart": 45,
                "quoteEnd": 88,
                "isVagueTerm": False,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": False,
            },
            {
                "id": "p4",
                "category": "date",
                "title": "Deadline",
                "value": "To be confirmed",
                "status": "unclear",
                "quote": "ASAP",
                "quoteStart": 39,
                "quoteEnd": 43,
                "isVagueTerm": True,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": False,
            },
            {
                "id": "p5",
                "category": "budget",
                "title": "Budget",
                "value": "$2,000 fixed (manual)",
                "status": "confirmed",
                "quote": None,
                "quoteStart": None,
                "quoteEnd": None,
                "isVagueTerm": False,
                "quoteSource": None,
                "replyIndex": None,
                "editedByUser": True,
            },
        ],
        "checklist": [
            {"id": "c1", "text": "Build a website for the bakery.", "pointId": "p1"},
            {"id": "c2", "text": "Track $2,000 fixed budget.", "pointId": "p5"},
        ],
        "questions": [
            {"id": "q1", "text": "One page or separate pages?", "pointId": "p2", "priority": 1},
            {"id": "q2", "text": "What is the launch date?", "pointId": "p4", "priority": 2},
        ],
        "contradictions": [
            {
                "id": "x1",
                "explanation": "One-page conflicts with separate pages.",
                "quotes": ["one-page", "Add separate pages for the menu and contact"],
                "pointIds": ["p2", "p3"],
                "question": "Should it be one page or separate pages?",
            }
        ],
    }


def test_update_preserves_user_edits_stable_ids_and_verifies_reply_quotes() -> None:
    brief = _base_brief()
    reply = "  Make it one page with sections, launch on 🎉 Friday, and add an Instagram link.  "
    ai_output = {
        "points": [
            # Attempt to overwrite user-edited p5 -> MUST be ignored.
            {
                "id": "p5",
                "category": "budget",
                "title": "Budget",
                "value": "$500",
                "status": "unclear",
                "quote": "Friday",
                "quoteSource": "reply",
                "replyIndex": 0,
            },
            # Intentionally omit p1 -> MUST remain preserved with stable ID.
            # Resolve layout contradiction using reply quote.
            {
                "id": "p2",
                "category": "constraint",
                "title": "Layout",
                "value": "One page with sections",
                "status": "confirmed",
                "quote": "one page with sections",
                "quoteSource": "reply",
                "replyIndex": 0,
                "isVagueTerm": False,
            },
            {
                "id": "p3",
                "category": "constraint",
                "title": "Separate-page layout",
                "value": "No separate pages; use sections on one page",
                "status": "confirmed",
                "quote": "one page with sections",
                "quoteSource": "reply",
                "replyIndex": 0,
                "isVagueTerm": False,
            },
            # Update deadline using emoji-preceded reply quote.
            {
                "id": "p4",
                "category": "date",
                "title": "Deadline",
                "value": "Launch on Friday",
                "status": "confirmed",
                "quote": "🎉 Friday",
                "quoteSource": "reply",
                "replyIndex": 0,
                "isVagueTerm": False,
            },
            # Add genuinely new point from reply.
            {
                "id": "p6",
                "category": "feature",
                "title": "Instagram link",
                "value": "Add an Instagram link",
                "status": "confirmed",
                "quote": "Instagram link",
                "quoteSource": "reply",
                "replyIndex": 0,
                "isVagueTerm": False,
            },
            # New point with fabricated quote -> MUST become missing.
            {
                "id": "p7",
                "category": "feature",
                "title": "Fake chat widget",
                "value": "Add live chat",
                "status": "confirmed",
                "quote": "live chat widget",
                "quoteSource": "reply",
                "replyIndex": 0,
            },
        ],
        "checklist": [
            {"id": "c1", "text": "Build a website for the bakery.", "pointId": "p1"},
            {"id": "c2", "text": "Launch on Friday.", "pointId": "p4"},
            {"id": "c3", "text": "Add an Instagram link.", "pointId": "p6"},
            {"id": "c4", "text": "Add live chat.", "pointId": "p7"},  # Dropped (missing).
        ],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(ai_output)

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/update", json={"brief": brief, "reply": reply})

    assert response.status_code == 200
    body = response.json()
    assert set(body.keys()) == {"brief", "changes"}

    updated = body["brief"]
    assert updated["originalRequest"] == brief["originalRequest"]
    # Reply appended verbatim including leading/trailing whitespace.
    assert updated["replies"] == [reply]
    assert updated["contradictions"] == []

    points_by_id = {p["id"]: p for p in updated["points"]}
    assert set(brief["points"][i]["id"] for i in range(5)).issubset(points_by_id.keys())

    # User-edited p5 completely preserved.
    assert points_by_id["p5"] == brief["points"][4]

    # Omitted p1 completely preserved.
    assert points_by_id["p1"] == brief["points"][0]

    # Reply quotes verified with exact Unicode code-point offsets.
    p4 = points_by_id["p4"]
    assert p4["quoteSource"] == "reply"
    assert p4["replyIndex"] == 0
    assert reply[p4["quoteStart"]:p4["quoteEnd"]] == "🎉 Friday"

    p6 = points_by_id["p6"]
    assert p6["status"] == "confirmed"
    assert p6["quoteSource"] == "reply"
    assert p6["replyIndex"] == 0
    assert reply[p6["quoteStart"]:p6["quoteEnd"]] == "Instagram link"

    # Unverified new point downgraded to missing.
    p7 = points_by_id["p7"]
    assert p7["status"] == "missing"
    assert p7["quote"] is None
    assert p7["quoteSource"] is None
    assert p7["replyIndex"] is None

    # Checklist confirmed-only, and manually edited confirmed point p5 retains its checklist item.
    assert [c["pointId"] for c in updated["checklist"]] == ["p1", "p4", "p6", "p5"]

    # Changes reflect exact existing point value changes and NEVER include edited p5.
    changes_by_id = {c["pointId"]: c for c in body["changes"]}
    assert set(changes_by_id.keys()) == {"p2", "p3", "p4"}
    assert changes_by_id["p4"] == {
        "pointId": "p4",
        "oldValue": "To be confirmed",
        "newValue": "Launch on Friday",
    }


def test_update_multiple_replies_preserves_earlier_reply_index_and_empty_changes() -> None:
    brief = _base_brief()
    brief["replies"] = ["Launch on Friday."]
    brief["points"][3] = {
        "id": "p4",
        "category": "date",
        "title": "Deadline",
        "value": "Launch on Friday",
        "status": "confirmed",
        "quote": "Launch on Friday",
        "quoteStart": 0,
        "quoteEnd": 16,
        "isVagueTerm": False,
        "quoteSource": "reply",
        "replyIndex": 0,
        "editedByUser": False,
    }
    second_reply = "No other changes right now."
    ai_output = {
        "points": [
            {
                "id": "p4",
                "category": "date",
                "title": "Deadline",
                "value": "Launch on Friday",
                "status": "confirmed",
                "quote": "Launch on Friday",
                "quoteSource": "reply",
                "replyIndex": 0,
            }
        ],
        "checklist": [{"id": "c1", "text": "Launch on Friday.", "pointId": "p4"}],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(ai_output)

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/update", json={"brief": brief, "reply": second_reply})

    assert response.status_code == 200
    body = response.json()
    assert body["brief"]["replies"] == ["Launch on Friday.", second_reply]
    assert body["changes"] == []

    p4 = {p["id"]: p for p in body["brief"]["points"]}["p4"]
    assert p4["quoteSource"] == "reply"
    assert p4["replyIndex"] == 0
    assert body["brief"]["replies"][0][p4["quoteStart"]:p4["quoteEnd"]] == "Launch on Friday"


def test_update_unverified_quote_keeps_existing_point_unchanged() -> None:
    brief = _base_brief()
    ai_output = {
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Website",
                "value": "Changed to mobile app",
                "status": "confirmed",
                "quote": "make it a mobile app",  # Not in request or reply.
                "quoteSource": "reply",
                "replyIndex": 0,
            }
        ],
        "checklist": [],
        "questions": [],
        "contradictions": [],
    }
    mock_groq = _make_mock_groq_client(ai_output)

    with patch.object(analyzer, "create_groq_client", return_value=mock_groq):
        response = client.post("/update", json={"brief": brief, "reply": "Sounds good."})

    assert response.status_code == 200
    p1 = {p["id"]: p for p in response.json()["brief"]["points"]}["p1"]
    assert p1 == brief["points"][0]
    assert response.json()["changes"] == []


@pytest.mark.parametrize("reply", ["", "   \n  "])
def test_update_blank_reply_returns_invalid_input(reply: str) -> None:
    response = client.post("/update", json={"brief": _base_brief(), "reply": reply})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_INPUT"


def test_update_reply_exceeding_max_length_returns_text_too_long() -> None:
    response = client.post("/update", json={"brief": _base_brief(), "reply": "x" * (MAX_TEXT_LENGTH + 1)})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "TEXT_TOO_LONG"


def test_update_invalid_brief_returns_invalid_input() -> None:
    bad_brief = _base_brief()
    # Out-of-range replyIndex
    bad_brief["points"][1]["quoteSource"] = "reply"
    bad_brief["points"][1]["replyIndex"] = 5

    response = client.post("/update", json={"brief": bad_brief, "reply": "One page please."})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_INPUT"


def test_update_invalid_brief_checklist_referencing_unclear_point() -> None:
    bad_brief = _base_brief()
    bad_brief["checklist"].append({"id": "c9", "text": "Bad item", "pointId": "p2"})

    response = client.post("/update", json={"brief": bad_brief, "reply": "One page please."})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_INPUT"
