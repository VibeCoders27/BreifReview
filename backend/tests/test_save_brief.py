"""Mocked tests for PUT /projects/{projectId}/brief, ActionState, and version history."""

from __future__ import annotations

import copy
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError as PostgrestAPIError
from supabase_auth.errors import AuthInvalidJwtError

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
import storage  # noqa: E402
from main import app  # noqa: E402
from tests.test_projects import FakeSupabase  # noqa: E402

client = TestClient(app)

USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
PROJECT_1 = "10000000-0000-4000-8000-000000000001"


class FakeSaveSupabase(FakeSupabase):
    """FakeSupabase extended with save_brief_version RPC matching schema.sql."""

    def __init__(self, projects: list[dict[str, Any]] | None = None) -> None:
        super().__init__(projects=projects, versions=[])
        self._tick = 0

    def _next_iso(self) -> str:
        self._tick += 1
        dt = datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc) + timedelta(seconds=self._tick)
        return dt.isoformat().replace("+00:00", "Z")

    def rpc(self, fn_name: str, params: dict[str, Any]) -> SimpleNamespace:
        assert fn_name == "save_brief_version"
        project_id = params["p_project_id"]
        owner_id = params["p_owner_id"]
        base_version_id = params["p_base_version_id"]
        brief = copy.deepcopy(params["p_brief"])
        action_state = copy.deepcopy(params["p_action_state"])

        def _execute() -> SimpleNamespace:
            project = next(
                (p for p in self.tables["projects"] if p["id"] == project_id and p["owner_id"] == owner_id),
                None,
            )
            if project is None:
                return SimpleNamespace(
                    data=[
                        {
                            "status": "not_found",
                            "project_id": None,
                            "project_name": None,
                            "project_client_name": None,
                            "project_created_at": None,
                            "project_updated_at": None,
                            "project_current_version_id": None,
                            "version_id": None,
                            "version_number": None,
                            "version_created_at": None,
                            "version_brief": None,
                            "version_action_state": None,
                        }
                    ]
                )

            current_vid = project.get("current_version_id")
            if current_vid is not None:
                current_ver = next(
                    (v for v in self.tables["brief_versions"] if v["id"] == current_vid and v["project_id"] == project_id),
                    None,
                )
                if current_ver and current_ver["brief"] == brief and current_ver["action_state"] == action_state:
                    return SimpleNamespace(
                        data=[
                            {
                                "status": "unchanged",
                                "project_id": project["id"],
                                "project_name": project["name"],
                                "project_client_name": project["client_name"],
                                "project_created_at": project["created_at"],
                                "project_updated_at": project["updated_at"],
                                "project_current_version_id": project["current_version_id"],
                                "version_id": current_ver["id"],
                                "version_number": current_ver["version_number"],
                                "version_created_at": current_ver["created_at"],
                                "version_brief": copy.deepcopy(current_ver["brief"]),
                                "version_action_state": copy.deepcopy(current_ver["action_state"]),
                            }
                        ]
                    )
                if base_version_id != current_vid:
                    return SimpleNamespace(
                        data=[
                            {
                                "status": "conflict",
                                "project_id": project["id"],
                                "project_name": project["name"],
                                "project_client_name": project["client_name"],
                                "project_created_at": project["created_at"],
                                "project_updated_at": project["updated_at"],
                                "project_current_version_id": project["current_version_id"],
                                "version_id": None,
                                "version_number": None,
                                "version_created_at": None,
                                "version_brief": None,
                                "version_action_state": None,
                            }
                        ]
                    )
            else:
                if base_version_id is not None:
                    return SimpleNamespace(
                        data=[
                            {
                                "status": "conflict",
                                "project_id": project["id"],
                                "project_name": project["name"],
                                "project_client_name": project["client_name"],
                                "project_created_at": project["created_at"],
                                "project_updated_at": project["updated_at"],
                                "project_current_version_id": project["current_version_id"],
                                "version_id": None,
                                "version_number": None,
                                "version_created_at": None,
                                "version_brief": None,
                                "version_action_state": None,
                            }
                        ]
                    )

            existing_nums = [
                v["version_number"] for v in self.tables["brief_versions"] if v["project_id"] == project_id
            ]
            next_num = max(existing_nums, default=0) + 1
            now_iso = self._next_iso()
            new_vid = str(uuid.uuid4())
            new_ver = {
                "id": new_vid,
                "project_id": project_id,
                "version_number": next_num,
                "created_at": now_iso,
                "brief": brief,
                "action_state": action_state,
            }
            self.tables["brief_versions"].append(new_ver)
            project["current_version_id"] = new_vid
            project["updated_at"] = now_iso

            return SimpleNamespace(
                data=[
                    {
                        "status": "created",
                        "project_id": project["id"],
                        "project_name": project["name"],
                        "project_client_name": project["client_name"],
                        "project_created_at": project["created_at"],
                        "project_updated_at": project["updated_at"],
                        "project_current_version_id": project["current_version_id"],
                        "version_id": new_ver["id"],
                        "version_number": new_ver["version_number"],
                        "version_created_at": new_ver["created_at"],
                        "version_brief": copy.deepcopy(new_ver["brief"]),
                        "version_action_state": copy.deepcopy(new_ver["action_state"]),
                    }
                ]
            )

        return SimpleNamespace(execute=_execute)


def _mock_auth_for(user_id: str = USER_A) -> MagicMock:
    mock_sb = MagicMock()
    mock_sb.auth.get_user.return_value = SimpleNamespace(
        user=SimpleNamespace(id=user_id, is_anonymous=False)
    )
    return mock_sb


def _auth_header(user_id: str = USER_A) -> dict[str, str]:
    return {"Authorization": f"Bearer token-for-{user_id}"}


def _base_project(owner_id: str = USER_A) -> dict[str, Any]:
    return {
        "id": PROJECT_1,
        "owner_id": owner_id,
        "name": "Bakery website",
        "client_name": "Corner Bakery",
        "created_at": "2026-12-22T09:00:00Z",
        "updated_at": "2026-12-22T09:00:00Z",
        "current_version_id": None,
    }


def _valid_brief(
    *,
    replies: list[str] | None = None,
    edited_value: str | None = None,
    include_q2: bool = True,
    q1_text: str = "What is your budget?",
) -> dict[str, Any]:
    questions = [{"id": "q1", "text": q1_text, "pointId": "p2", "priority": 1}]
    if include_q2:
        questions.append({"id": "q2", "text": "What is the launch date?", "pointId": "p3", "priority": 2})

    return {
        "originalRequest": "Build a bakery website.",
        "replies": replies or [],
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Website",
                "value": edited_value or "Bakery website",
                "status": "confirmed",
                "quote": "bakery website",
                "quoteStart": 8,
                "quoteEnd": 22,
                "isVagueTerm": False,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": edited_value is not None,
            },
            {
                "id": "p2",
                "category": "budget",
                "title": "Budget",
                "value": "To be confirmed",
                "status": "missing",
                "quote": None,
                "quoteStart": None,
                "quoteEnd": None,
                "isVagueTerm": False,
                "quoteSource": None,
                "replyIndex": None,
                "editedByUser": False,
            },
            {
                "id": "p3",
                "category": "date",
                "title": "Launch date",
                "value": "To be confirmed",
                "status": "missing",
                "quote": None,
                "quoteStart": None,
                "quoteEnd": None,
                "isVagueTerm": False,
                "quoteSource": None,
                "replyIndex": None,
                "editedByUser": False,
            },
        ],
        "checklist": [{"id": "c1", "text": "Build bakery website.", "pointId": "p1"}],
        "questions": questions,
        "contradictions": [],
    }


def _empty_action_state() -> dict[str, Any]:
    return {
        "checkedIds": [],
        "checklistReviewIds": [],
        "previousItems": [],
        "questionReviewIds": [],
        "questionPreferences": [],
    }


# ---------------------------------------------------------------------------
# Versioning, idempotency, conflicts, and immutability
# ---------------------------------------------------------------------------

def test_save_first_second_unchanged_retry_and_conflict() -> None:
    fake_db = FakeSaveSupabase(projects=[_base_project()])
    brief1 = _valid_brief()
    action1 = _empty_action_state()

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        # 1. First save creates version 1
        r1 = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": brief1, "actionState": action1},
            headers=_auth_header(),
        )
        assert r1.status_code == 200
        b1 = r1.json()
        v1_id = b1["currentBrief"]["id"]
        assert b1["currentBrief"]["versionNumber"] == 1
        assert b1["project"]["currentVersionId"] == v1_id
        assert b1["project"]["updatedAt"] == b1["currentBrief"]["createdAt"]

        # 3. Unchanged snapshot with current baseVersionId creates no duplicate
        r_same = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": v1_id, "brief": brief1, "actionState": action1},
            headers=_auth_header(),
        )
        assert r_same.status_code == 200
        assert r_same.json()["currentBrief"]["id"] == v1_id
        assert len(fake_db.tables["brief_versions"]) == 1

        # 4. Idempotent retry after completed save (client still holds baseVersionId=None)
        r_retry = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": brief1, "actionState": action1},
            headers=_auth_header(),
        )
        assert r_retry.status_code == 200
        assert r_retry.json()["currentBrief"]["id"] == v1_id
        assert len(fake_db.tables["brief_versions"]) == 1

        # 2. Second changed save creates version 2
        brief2 = _valid_brief(replies=["Launch on Friday."], edited_value="Custom bakery storefront (edited)")
        action2 = {
            "checkedIds": ["c1"],
            "checklistReviewIds": ["c1"],
            "previousItems": [
                {
                    "id": "c_old",
                    "text": "Old archived task",
                    "pointId": "p1",
                    "pointValueAtCheck": "Bakery website",
                }
            ],
            "questionReviewIds": ["q1"],
            "questionPreferences": [],
        }
        r2 = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": v1_id, "brief": brief2, "actionState": action2},
            headers=_auth_header(),
        )
        assert r2.status_code == 200
        b2 = r2.json()
        v2_id = b2["currentBrief"]["id"]
        assert v2_id != v1_id
        assert b2["currentBrief"]["versionNumber"] == 2
        assert b2["project"]["currentVersionId"] == v2_id
        assert len(fake_db.tables["brief_versions"]) == 2

        # 5. Stale baseVersionId with different content returns 409 VERSION_CONFLICT
        brief3 = _valid_brief(edited_value="Conflicting edit")
        r_conflict = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": v1_id, "brief": brief3, "actionState": action1},
            headers=_auth_header(),
        )
        assert r_conflict.status_code == 409
        assert r_conflict.json()["error"]["code"] == "VERSION_CONFLICT"
        assert len(fake_db.tables["brief_versions"]) == 2

        # 15 & 16. Historical version 1 remains completely unchanged & replies preserved in v2
        r_v1 = client.get(f"/projects/{PROJECT_1}/versions/{v1_id}", headers=_auth_header())
        assert r_v1.status_code == 200
        assert r_v1.json()["version"]["brief"] == brief1
        assert r_v1.json()["version"]["actionState"] == action1

        r_v2 = client.get(f"/projects/{PROJECT_1}/versions/{v2_id}", headers=_auth_header())
        assert r_v2.status_code == 200
        assert r_v2.json()["version"]["brief"]["originalRequest"] == "Build a bakery website."
        assert r_v2.json()["version"]["brief"]["replies"] == ["Launch on Friday."]


# ---------------------------------------------------------------------------
# ActionState persistence (ticks, reviews, previousItems, edited/removed questions)
# ---------------------------------------------------------------------------

def test_save_persists_full_action_state_and_question_preferences() -> None:
    fake_db = FakeSaveSupabase(projects=[_base_project()])
    edited_q1 = "What is your maximum budget in USD?"
    brief = _valid_brief(include_q2=False, q1_text=edited_q1)
    action_state = {
        "checkedIds": ["c1"],
        "checklistReviewIds": ["c1"],
        "previousItems": [
            {
                "id": "c_hist_1",
                "text": "Old checklist item",
                "pointId": "p1",
                "pointValueAtCheck": "Initial value",
            }
        ],
        "questionReviewIds": ["q1"],
        "questionPreferences": [
            {
                "source": {"id": "q1", "text": "What is your budget?", "pointId": "p2", "priority": 1},
                "currentId": "q1",
                "text": edited_q1,
                "review": True,
            },
            {
                "source": {"id": "q2", "text": "What is the launch date?", "pointId": "p3", "priority": 2},
                "currentId": "q2",
                "text": None,
                "review": False,
            },
        ],
    }

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": brief, "actionState": action_state},
            headers=_auth_header(),
        )
        assert r.status_code == 200
        opened = client.get(f"/projects/{PROJECT_1}", headers=_auth_header()).json()

    saved_state = opened["currentBrief"]["actionState"]
    assert saved_state == action_state
    assert opened["currentBrief"]["brief"]["questions"][0]["text"] == edited_q1


# ---------------------------------------------------------------------------
# Validation of brief & actionState
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "mutator",
    [
        lambda b, a: a["checkedIds"].append("c_missing"),
        lambda b, a: a["checklistReviewIds"].append("c_missing"),
        lambda b, a: a["questionReviewIds"].append("q_missing"),
        lambda b, a: a["previousItems"].append(
            {"id": "c_x", "text": "Bad", "pointId": "p_missing", "pointValueAtCheck": None}
        ),
        lambda b, a: a["questionPreferences"].append(
            {
                "source": {"id": "q1", "text": "Q", "pointId": "p_missing", "priority": 1},
                "currentId": "q1",
                "text": "Q",
                "review": False,
            }
        ),
        # Removed question (text=None) cannot still exist in brief.questions
        lambda b, a: a["questionPreferences"].append(
            {
                "source": {"id": "q1", "text": "What is your budget?", "pointId": "p2", "priority": 1},
                "currentId": "q1",
                "text": None,
                "review": False,
            }
        ),
        # Edited question wording mismatch between brief.questions and preference
        lambda b, a: a["questionPreferences"].append(
            {
                "source": {"id": "q1", "text": "What is your budget?", "pointId": "p2", "priority": 1},
                "currentId": "q1",
                "text": "Different text",
                "review": False,
            }
        ),
    ],
)
def test_save_rejects_invalid_action_state_with_400(mutator: Any) -> None:
    brief = _valid_brief()
    action_state = _empty_action_state()
    mutator(brief, action_state)

    with patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)):
        r = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": brief, "actionState": action_state},
            headers=_auth_header(),
        )

    assert r.status_code == 400
    assert r.json()["error"]["code"] == "INVALID_INPUT"


@pytest.mark.parametrize(
    "mutator",
    [
        lambda b: b.__setitem__("originalRequest", "   "),
        lambda b: b["points"][0].__setitem__("quoteStart", 0),  # Bad quote offset on non-edited point
        lambda b: b["checklist"].append({"id": "c2", "text": "Bad", "pointId": "p2"}),  # p2 is missing, not confirmed
        lambda b: b["questions"].append({"id": "q9", "text": "Bad", "pointId": "p_unknown", "priority": 1}),
        lambda b: b["contradictions"].append(
            {"id": "x1", "explanation": "X", "quotes": ["not in request"], "pointIds": ["p1"], "question": "Q"}
        ),
    ],
)
def test_save_rejects_invalid_brief_structures_with_400(mutator: Any) -> None:
    brief = _valid_brief()
    mutator(brief)

    with patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)):
        r = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": brief, "actionState": _empty_action_state()},
            headers=_auth_header(),
        )

    assert r.status_code == 400
    assert r.json()["error"]["code"] == "INVALID_INPUT"


def test_save_rejects_missing_or_malformed_base_version_id_with_400() -> None:
    with patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)):
        r_missing = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"brief": _valid_brief(), "actionState": _empty_action_state()},
            headers=_auth_header(),
        )
        r_bad_uuid = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": "not-a-uuid", "brief": _valid_brief(), "actionState": _empty_action_state()},
            headers=_auth_header(),
        )

    assert r_missing.status_code == 400
    assert r_missing.json()["error"]["code"] == "INVALID_INPUT"
    assert r_bad_uuid.status_code == 400
    assert r_bad_uuid.json()["error"]["code"] == "INVALID_INPUT"


# ---------------------------------------------------------------------------
# Ownership, auth, and storage failure handling
# ---------------------------------------------------------------------------

def test_save_cross_user_returns_404_project_not_found() -> None:
    fake_db = FakeSaveSupabase(projects=[_base_project(owner_id=USER_A)])
    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_B)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": _valid_brief(), "actionState": _empty_action_state()},
            headers=_auth_header(USER_B),
        )

    assert r.status_code == 404
    assert r.json()["error"]["code"] == "PROJECT_NOT_FOUND"
    assert fake_db.tables["brief_versions"] == []


def test_save_requires_valid_authentication() -> None:
    r_missing = client.put(
        f"/projects/{PROJECT_1}/brief",
        json={"baseVersionId": None, "brief": _valid_brief(), "actionState": _empty_action_state()},
    )
    assert r_missing.status_code == 401
    assert r_missing.json()["error"]["code"] == "UNAUTHENTICATED"

    mock_bad = MagicMock()
    mock_bad.auth.get_user.side_effect = AuthInvalidJwtError("invalid")
    with patch.object(auth, "get_supabase_client", return_value=mock_bad):
        r_bad = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": _valid_brief(), "actionState": _empty_action_state()},
            headers=_auth_header(),
        )
    assert r_bad.status_code == 401
    assert r_bad.json()["error"]["code"] == "UNAUTHENTICATED"


def test_save_storage_failure_returns_500_without_leaking_details() -> None:
    broken_sb = MagicMock()
    broken_sb.rpc.return_value.execute.side_effect = PostgrestAPIError(
        {"message": "internal postgres failure secret", "code": "XX000"}
    )
    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=broken_sb),
    ):
        r = client.put(
            f"/projects/{PROJECT_1}/brief",
            json={"baseVersionId": None, "brief": _valid_brief(), "actionState": _empty_action_state()},
            headers=_auth_header(),
        )

    assert r.status_code == 500
    assert r.json()["error"]["code"] == "STORAGE_FAILED"
    assert "postgres" not in r.json()["error"]["message"].lower()
