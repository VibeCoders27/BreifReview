"""Mocked tests for /projects endpoints, ownership isolation, and storage handling."""

from __future__ import annotations

import copy
import json
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError as PostgrestAPIError
from supabase_auth.errors import AuthInvalidJwtError, AuthRetryableError

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
import storage  # noqa: E402
from main import app  # noqa: E402

client = TestClient(app)

USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
PROJECT_1 = "10000000-0000-4000-8000-000000000001"
PROJECT_2 = "10000000-0000-4000-8000-000000000002"
VERSION_1 = "20000000-0000-4000-8000-000000000001"
VERSION_2 = "20000000-0000-4000-8000-000000000002"


class FakeQuery:
    """Minimal in-memory PostgREST query builder for projects and brief_versions."""

    def __init__(self, db: FakeSupabase, table_name: str) -> None:
        self._db = db
        self._table = table_name
        self._op = "select"
        self._filters: list[tuple[str, Any]] = []
        self._orders: list[tuple[str, bool]] = []
        self._payload: dict[str, Any] | None = None

    def select(self, _columns: str = "*") -> FakeQuery:
        self._op = "select"
        return self

    def insert(self, payload: dict[str, Any]) -> FakeQuery:
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict[str, Any]) -> FakeQuery:
        self._op = "update"
        self._payload = payload
        return self

    def delete(self) -> FakeQuery:
        self._op = "delete"
        return self

    def eq(self, column: str, value: Any) -> FakeQuery:
        self._filters.append((column, value))
        return self

    def order(self, column: str, desc: bool = False) -> FakeQuery:
        self._orders.append((column, desc))
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        return all(row.get(col) == val for col, val in self._filters)

    def execute(self) -> SimpleNamespace:
        rows = self._db.tables[self._table]
        if self._op == "insert":
            assert self._payload is not None
            new_row = copy.deepcopy(self._payload)
            new_row.setdefault("id", str(uuid.uuid4()))
            new_row.setdefault("current_version_id", None)
            rows.append(new_row)
            return SimpleNamespace(data=[copy.deepcopy(new_row)])

        if self._op == "select":
            matched = [copy.deepcopy(r) for r in rows if self._matches(r)]
            for col, desc in reversed(self._orders):
                matched.sort(key=lambda r: r.get(col), reverse=desc)
            return SimpleNamespace(data=matched)

        if self._op == "update":
            assert self._payload is not None
            updated: list[dict[str, Any]] = []
            for row in rows:
                if self._matches(row):
                    row.update(copy.deepcopy(self._payload))
                    updated.append(copy.deepcopy(row))
            return SimpleNamespace(data=updated)

        if self._op == "delete":
            kept: list[dict[str, Any]] = []
            deleted: list[dict[str, Any]] = []
            for row in rows:
                if self._matches(row):
                    deleted.append(copy.deepcopy(row))
                else:
                    kept.append(row)
            self._db.tables[self._table] = kept
            if self._table == "projects" and deleted:
                deleted_ids = {d["id"] for d in deleted}
                self._db.tables["brief_versions"] = [
                    v for v in self._db.tables["brief_versions"] if v["project_id"] not in deleted_ids
                ]
            return SimpleNamespace(data=deleted)

        raise AssertionError(f"Unsupported operation: {self._op}")


class FakeSupabase:
    def __init__(
        self,
        projects: list[dict[str, Any]] | None = None,
        versions: list[dict[str, Any]] | None = None,
    ) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {
            "projects": copy.deepcopy(projects or []),
            "brief_versions": copy.deepcopy(versions or []),
        }

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self, name)


def _sample_brief() -> dict[str, Any]:
    return {
        "originalRequest": "Build a bakery website.",
        "replies": [],
        "points": [
            {
                "id": "p1",
                "category": "deliverable",
                "title": "Website",
                "value": "Bakery website",
                "status": "confirmed",
                "quote": "bakery website",
                "quoteStart": 8,
                "quoteEnd": 22,
                "isVagueTerm": False,
                "quoteSource": "request",
                "replyIndex": None,
                "editedByUser": False,
            }
        ],
        "checklist": [{"id": "c1", "text": "Build bakery website.", "pointId": "p1"}],
        "questions": [],
        "contradictions": [],
    }


def _sample_action_state() -> dict[str, Any]:
    return {
        "checkedIds": ["c1"],
        "checklistReviewIds": [],
        "previousItems": [],
        "questionReviewIds": [],
        "questionPreferences": [],
    }


def _auth_header(user_id: str = USER_A) -> dict[str, str]:
    return {"Authorization": f"Bearer token-for-{user_id}"}


def _mock_auth_for(user_id: str = USER_A) -> MagicMock:
    mock_sb = MagicMock()
    mock_sb.auth.get_user.return_value = SimpleNamespace(
        user=SimpleNamespace(id=user_id, is_anonymous=False)
    )
    return mock_sb


# ---------------------------------------------------------------------------
# Creation & validation
# ---------------------------------------------------------------------------

def test_create_project_success_trims_and_ignores_spoofed_owner_id() -> None:
    fake_db = FakeSupabase()
    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        response = client.post(
            "/projects",
            json={
                "name": "  Bakery website  ",
                "clientName": "  Corner Bakery  ",
                "owner_id": USER_B,
            },
            headers=_auth_header(USER_A),
        )

    assert response.status_code == 201
    body = response.json()
    assert set(body.keys()) == {"project"}
    project = body["project"]
    assert project["name"] == "Bakery website"
    assert project["clientName"] == "Corner Bakery"
    assert project["currentVersionId"] is None
    assert project["createdAt"].endswith("Z")
    assert project["updatedAt"].endswith("Z")
    assert fake_db.tables["projects"][0]["owner_id"] == USER_A


def test_create_project_without_client_name_sets_null() -> None:
    fake_db = FakeSupabase()
    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        response = client.post(
            "/projects",
            json={"name": "Portfolio redesign"},
            headers=_auth_header(USER_A),
        )

    assert response.status_code == 201
    assert response.json()["project"]["clientName"] is None


@pytest.mark.parametrize(
    "payload",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "a" * 121},
        {},
        {"name": "Valid", "clientName": "   "},
        {"name": "Valid", "clientName": "b" * 121},
    ],
)
def test_create_project_invalid_names_return_400(payload: dict[str, Any]) -> None:
    with patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)):
        response = client.post("/projects", json=payload, headers=_auth_header(USER_A))

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_INPUT"


# ---------------------------------------------------------------------------
# Listing & sorting
# ---------------------------------------------------------------------------

def test_list_projects_sorted_by_updated_desc_then_id_asc_and_scoped_to_owner() -> None:
    fake_db = FakeSupabase(
        projects=[
            {
                "id": PROJECT_2,
                "owner_id": USER_A,
                "name": "Tie B",
                "client_name": None,
                "created_at": "2026-12-21T09:00:00Z",
                "updated_at": "2026-12-21T10:00:00Z",
                "current_version_id": None,
            },
            {
                "id": PROJECT_1,
                "owner_id": USER_A,
                "name": "Tie A",
                "client_name": "Client",
                "created_at": "2026-12-21T09:00:00Z",
                "updated_at": "2026-12-21T10:00:00Z",
                "current_version_id": None,
            },
            {
                "id": "10000000-0000-4000-8000-000000000003",
                "owner_id": USER_A,
                "name": "Newest",
                "client_name": None,
                "created_at": "2026-12-21T11:00:00Z",
                "updated_at": "2026-12-21T11:00:00Z",
                "current_version_id": None,
            },
            {
                "id": "10000000-0000-4000-8000-000000000004",
                "owner_id": USER_B,
                "name": "Other User Project",
                "client_name": None,
                "created_at": "2026-12-21T12:00:00Z",
                "updated_at": "2026-12-21T12:00:00Z",
                "current_version_id": None,
            },
        ]
    )

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        response = client.get("/projects", headers=_auth_header(USER_A))

    assert response.status_code == 200
    names = [p["name"] for p in response.json()["projects"]]
    assert names == ["Newest", "Tie A", "Tie B"]


# ---------------------------------------------------------------------------
# Retrieval, metadata update, and deletion
# ---------------------------------------------------------------------------

def test_get_project_with_and_without_current_brief() -> None:
    fake_db = FakeSupabase(
        projects=[
            {
                "id": PROJECT_1,
                "owner_id": USER_A,
                "name": "Bakery website",
                "client_name": "Corner Bakery",
                "created_at": "2026-12-21T10:00:00Z",
                "updated_at": "2026-12-21T11:00:00Z",
                "current_version_id": VERSION_2,
            },
            {
                "id": PROJECT_2,
                "owner_id": USER_A,
                "name": "Unsaved project",
                "client_name": None,
                "created_at": "2026-12-21T09:00:00Z",
                "updated_at": "2026-12-21T09:00:00Z",
                "current_version_id": None,
            },
        ],
        versions=[
            {
                "id": VERSION_2,
                "project_id": PROJECT_1,
                "version_number": 2,
                "created_at": "2026-12-21T11:00:00+00:00",
                "brief": _sample_brief(),
                "action_state": _sample_action_state(),
            }
        ],
    )

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r1 = client.get(f"/projects/{PROJECT_1}", headers=_auth_header(USER_A))
        r2 = client.get(f"/projects/{PROJECT_2}", headers=_auth_header(USER_A))

    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["project"]["currentVersionId"] == VERSION_2
    assert b1["currentBrief"]["id"] == VERSION_2
    assert b1["currentBrief"]["versionNumber"] == 2
    assert b1["currentBrief"]["createdAt"] == "2026-12-21T11:00:00Z"
    assert b1["currentBrief"]["actionState"]["checkedIds"] == ["c1"]

    assert r2.status_code == 200
    assert r2.json()["currentBrief"] is None


def test_patch_project_updates_name_and_clears_client_name_with_explicit_null() -> None:
    fake_db = FakeSupabase(
        projects=[
            {
                "id": PROJECT_1,
                "owner_id": USER_A,
                "name": "Bakery website",
                "client_name": "Corner Bakery",
                "created_at": "2026-12-21T10:00:00Z",
                "updated_at": "2026-12-21T10:00:00Z",
                "current_version_id": None,
            }
        ]
    )

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r1 = client.patch(
            f"/projects/{PROJECT_1}",
            json={"name": "  Bakery redesign  "},
            headers=_auth_header(USER_A),
        )
        assert r1.status_code == 200
        assert r1.json()["project"]["name"] == "Bakery redesign"
        assert r1.json()["project"]["clientName"] == "Corner Bakery"

        r2 = client.patch(
            f"/projects/{PROJECT_1}",
            json={"clientName": None},
            headers=_auth_header(USER_A),
        )
        assert r2.status_code == 200
        assert r2.json()["project"]["name"] == "Bakery redesign"
        assert r2.json()["project"]["clientName"] is None

        # Empty PATCH or explicit null name rejected
        r_empty = client.patch(f"/projects/{PROJECT_1}", json={}, headers=_auth_header(USER_A))
        assert r_empty.status_code == 400
        assert r_empty.json()["error"]["code"] == "INVALID_INPUT"

        r_null_name = client.patch(
            f"/projects/{PROJECT_1}",
            json={"name": None},
            headers=_auth_header(USER_A),
        )
        assert r_null_name.status_code == 400
        assert r_null_name.json()["error"]["code"] == "INVALID_INPUT"


def test_delete_project_cascades_versions_and_second_delete_returns_404() -> None:
    fake_db = FakeSupabase(
        projects=[
            {
                "id": PROJECT_1,
                "owner_id": USER_A,
                "name": "Bakery website",
                "client_name": None,
                "created_at": "2026-12-21T10:00:00Z",
                "updated_at": "2026-12-21T10:00:00Z",
                "current_version_id": VERSION_1,
            }
        ],
        versions=[
            {
                "id": VERSION_1,
                "project_id": PROJECT_1,
                "version_number": 1,
                "created_at": "2026-12-21T10:00:00Z",
                "brief": _sample_brief(),
                "action_state": _sample_action_state(),
            }
        ],
    )

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r_del = client.delete(f"/projects/{PROJECT_1}", headers=_auth_header(USER_A))
        assert r_del.status_code == 204
        assert r_del.content == b""
        assert fake_db.tables["projects"] == []
        assert fake_db.tables["brief_versions"] == []

        r_again = client.delete(f"/projects/{PROJECT_1}", headers=_auth_header(USER_A))
        assert r_again.status_code == 404
        assert r_again.json()["error"]["code"] == "PROJECT_NOT_FOUND"


# ---------------------------------------------------------------------------
# Versions listing & retrieval
# ---------------------------------------------------------------------------

def test_list_and_get_project_versions() -> None:
    fake_db = FakeSupabase(
        projects=[
            {
                "id": PROJECT_1,
                "owner_id": USER_A,
                "name": "Bakery website",
                "client_name": "Corner Bakery",
                "created_at": "2026-12-21T10:00:00Z",
                "updated_at": "2026-12-21T11:00:00Z",
                "current_version_id": VERSION_2,
            }
        ],
        versions=[
            {
                "id": VERSION_1,
                "project_id": PROJECT_1,
                "version_number": 1,
                "created_at": "2026-12-21T10:05:00Z",
                "brief": _sample_brief(),
                "action_state": _sample_action_state(),
            },
            {
                "id": VERSION_2,
                "project_id": PROJECT_1,
                "version_number": 2,
                "created_at": "2026-12-21T11:00:00Z",
                "brief": _sample_brief(),
                "action_state": _sample_action_state(),
            },
        ],
    )

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r_list = client.get(f"/projects/{PROJECT_1}/versions", headers=_auth_header(USER_A))
        assert r_list.status_code == 200
        list_body = r_list.json()
        assert list_body["currentVersionId"] == VERSION_2
        assert [v["versionNumber"] for v in list_body["versions"]] == [2, 1]
        assert set(list_body["versions"][0].keys()) == {"id", "versionNumber", "createdAt"}

        r_ver = client.get(f"/projects/{PROJECT_1}/versions/{VERSION_1}", headers=_auth_header(USER_A))
        assert r_ver.status_code == 200
        ver_body = r_ver.json()
        assert set(ver_body.keys()) == {"version"}
        assert ver_body["version"]["id"] == VERSION_1
        assert ver_body["version"]["versionNumber"] == 1
        assert ver_body["version"]["brief"]["originalRequest"] == "Build a bakery website."

        r_missing_ver = client.get(
            f"/projects/{PROJECT_1}/versions/20000000-0000-4000-8000-000000000999",
            headers=_auth_header(USER_A),
        )
        assert r_missing_ver.status_code == 404
        assert r_missing_ver.json()["error"]["code"] == "VERSION_NOT_FOUND"


# ---------------------------------------------------------------------------
# Auth, cross-user isolation, and storage failure handling
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "method,path,body",
    [
        ("POST", "/projects", {"name": "Test"}),
        ("GET", "/projects", None),
        ("GET", f"/projects/{PROJECT_1}", None),
        ("PATCH", f"/projects/{PROJECT_1}", {"name": "Renamed"}),
        ("DELETE", f"/projects/{PROJECT_1}", None),
        ("GET", f"/projects/{PROJECT_1}/versions", None),
        ("GET", f"/projects/{PROJECT_1}/versions/{VERSION_1}", None),
    ],
)
def test_project_endpoints_require_authentication(
    method: str,
    path: str,
    body: dict[str, Any] | None,
) -> None:
    response = client.request(method, path, json=body)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"


def test_project_endpoint_invalid_token_returns_401_and_outage_returns_503() -> None:
    mock_invalid = MagicMock()
    mock_invalid.auth.get_user.side_effect = AuthInvalidJwtError("bad jwt")
    with patch.object(auth, "get_supabase_client", return_value=mock_invalid):
        r_401 = client.get("/projects", headers=_auth_header(USER_A))
    assert r_401.status_code == 401
    assert r_401.json()["error"]["code"] == "UNAUTHENTICATED"

    mock_outage = MagicMock()
    mock_outage.auth.get_user.side_effect = AuthRetryableError("down", status=503)
    with patch.object(auth, "get_supabase_client", return_value=mock_outage):
        r_503 = client.get("/projects", headers=_auth_header(USER_A))
    assert r_503.status_code == 503
    assert r_503.json()["error"]["code"] == "AUTH_UNAVAILABLE"


def test_cross_user_ownership_isolation_returns_404_project_not_found() -> None:
    fake_db = FakeSupabase(
        projects=[
            {
                "id": PROJECT_1,
                "owner_id": USER_A,
                "name": "Secret User A Project",
                "client_name": "Secret Client",
                "created_at": "2026-12-21T10:00:00Z",
                "updated_at": "2026-12-21T10:00:00Z",
                "current_version_id": VERSION_1,
            }
        ],
        versions=[
            {
                "id": VERSION_1,
                "project_id": PROJECT_1,
                "version_number": 1,
                "created_at": "2026-12-21T10:00:00Z",
                "brief": _sample_brief(),
                "action_state": _sample_action_state(),
            }
        ],
    )

    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_B)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        for method, path, body in (
            ("GET", f"/projects/{PROJECT_1}", None),
            ("PATCH", f"/projects/{PROJECT_1}", {"name": "Hijacked"}),
            ("DELETE", f"/projects/{PROJECT_1}", None),
            ("GET", f"/projects/{PROJECT_1}/versions", None),
            ("GET", f"/projects/{PROJECT_1}/versions/{VERSION_1}", None),
        ):
            r = client.request(method, path, json=body, headers=_auth_header(USER_B))
            assert r.status_code == 404
            assert r.json()["error"]["code"] == "PROJECT_NOT_FOUND"
            assert "Secret" not in r.text


def test_non_uuid_project_id_returns_404_project_not_found() -> None:
    fake_db = FakeSupabase()
    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=fake_db),
    ):
        r = client.get("/projects/not-a-uuid", headers=_auth_header(USER_A))
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "PROJECT_NOT_FOUND"


def test_storage_failure_returns_500_storage_failed_without_leaking_details() -> None:
    broken_sb = MagicMock()
    broken_sb.table.return_value.select.return_value.eq.return_value.order.return_value.order.return_value.execute.side_effect = PostgrestAPIError(
        {"message": "internal postgres secret error", "code": "XX000"}
    )
    with (
        patch.object(auth, "get_supabase_client", return_value=_mock_auth_for(USER_A)),
        patch.object(storage, "get_supabase_client", return_value=broken_sb),
    ):
        r = client.get("/projects", headers=_auth_header(USER_A))

    assert r.status_code == 500
    assert r.json()["error"]["code"] == "STORAGE_FAILED"
    assert "postgres" not in r.json()["error"]["message"].lower()


def test_cors_allows_patch_put_delete_and_authorization() -> None:
    r = client.options(
        f"/projects/{PROJECT_1}",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "PATCH",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        },
    )
    assert r.status_code == 200
    allowed_methods = r.headers.get("access-control-allow-methods", "")
    for method in ("GET", "POST", "PATCH", "PUT", "DELETE"):
        assert method in allowed_methods
    assert "authorization" in r.headers.get("access-control-allow-headers", "").lower()
