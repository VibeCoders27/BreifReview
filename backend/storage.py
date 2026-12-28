"""Supabase PostgreSQL persistence helpers for projects and saved brief versions."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID

import httpx
from postgrest.exceptions import APIError as PostgrestAPIError

from auth import get_supabase_client
from config import (
    MAX_COMBINED_ANALYSIS_LENGTH,
    MAX_SOURCE_TEXT_LENGTH,
    MAX_SOURCES,
    MAX_TEXT_LENGTH,
    SupabaseConfigError,
)
from schemas import (
    ActionState,
    Brief,
    Project,
    QuoteReference,
    SavedBriefVersion,
    Source,
    VersionSummary,
    is_valid_output_language,
)

logger = logging.getLogger("briefready")

MAX_PROJECT_NAME_LENGTH = 120


class StorageError(Exception):
    """Raised when a Supabase storage operation fails."""

    def __init__(self, message: str = "Could not complete project storage operation.") -> None:
        super().__init__(message)
        self.message = message


class ProjectNotFoundError(Exception):
    """Raised when a project does not exist or is not owned by the authenticated user."""


class VersionNotFoundError(Exception):
    """Raised when a saved brief version does not exist in the owned project."""


class VersionConflictError(Exception):
    """Raised when a save uses an outdated baseVersionId for a different snapshot."""


def _is_valid_uuid(value: str) -> bool:
    try:
        UUID(value)
        return True
    except (ValueError, TypeError, AttributeError):
        return False


def _format_utc_timestamp(raw: Any) -> str:
    """Normalize PostgreSQL/ISO timestamp strings to UTC ISO 8601 ending in 'Z'."""
    if isinstance(raw, datetime):
        dt = raw if raw.tzinfo is not None else raw.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(raw, str):
        cleaned = raw.strip()
        if cleaned.endswith("Z"):
            return cleaned
        try:
            dt = datetime.fromisoformat(cleaned)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        except ValueError:
            return cleaned
    return str(raw)


def _row_to_project(row: dict[str, Any]) -> Project:
    return Project(
        id=str(row["id"]),
        name=str(row["name"]),
        clientName=row.get("client_name"),
        createdAt=_format_utc_timestamp(row["created_at"]),
        updatedAt=_format_utc_timestamp(row["updated_at"]),
        currentVersionId=str(row["current_version_id"]) if row.get("current_version_id") else None,
    )


def _row_to_version_summary(row: dict[str, Any]) -> VersionSummary:
    return VersionSummary(
        id=str(row["id"]),
        versionNumber=int(row["version_number"]),
        createdAt=_format_utc_timestamp(row["created_at"]),
    )


def _row_to_saved_brief_version(row: dict[str, Any]) -> SavedBriefVersion:
    return SavedBriefVersion(
        id=str(row["id"]),
        versionNumber=int(row["version_number"]),
        createdAt=_format_utc_timestamp(row["created_at"]),
        brief=Brief.model_validate(row["brief"]),
        actionState=ActionState.model_validate(row["action_state"]),
    )


def _resolve_client(client: Optional[Any]) -> Any:
    if client is not None:
        return client
    try:
        return get_supabase_client()
    except SupabaseConfigError as exc:
        logger.warning("storage_error=SupabaseConfigError")
        raise StorageError("Project storage is not configured.") from exc


def _raise_storage_error(operation: str, exc: Exception) -> None:
    logger.warning("storage_error operation=%s type=%s", operation, type(exc).__name__)
    raise StorageError("Could not complete project storage operation. Please try again.") from exc


def _get_owned_project_row(sb: Any, owner_id: str, project_id: str) -> dict[str, Any]:
    if not _is_valid_uuid(project_id):
        raise ProjectNotFoundError()

    try:
        resp = (
            sb.table("projects")
            .select("id, name, client_name, created_at, updated_at, current_version_id")
            .eq("id", project_id)
            .eq("owner_id", owner_id)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("get_owned_project", exc)
    except Exception as exc:
        _raise_storage_error("get_owned_project", exc)

    rows = getattr(resp, "data", None) or []
    if not rows:
        raise ProjectNotFoundError()
    return rows[0]


def create_project(
    owner_id: str,
    name: str,
    client_name: Optional[str],
    client: Optional[Any] = None,
) -> Project:
    """Create a new project owned by the authenticated user."""
    sb = _resolve_client(client)
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    payload = {
        "owner_id": owner_id,
        "name": name,
        "client_name": client_name,
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    try:
        resp = sb.table("projects").insert(payload).execute()
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("create_project", exc)
    except Exception as exc:
        _raise_storage_error("create_project", exc)

    rows = getattr(resp, "data", None) or []
    if not rows:
        raise StorageError("Could not create project.")
    return _row_to_project(rows[0])


def list_projects(owner_id: str, client: Optional[Any] = None) -> list[Project]:
    """List projects owned by owner_id, most recently updated first (ties by id)."""
    sb = _resolve_client(client)
    try:
        resp = (
            sb.table("projects")
            .select("id, name, client_name, created_at, updated_at, current_version_id")
            .eq("owner_id", owner_id)
            .order("updated_at", desc=True)
            .order("id", desc=False)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("list_projects", exc)
    except Exception as exc:
        _raise_storage_error("list_projects", exc)

    rows = getattr(resp, "data", None) or []
    return [_row_to_project(row) for row in rows]


def get_project_with_current_brief(
    owner_id: str,
    project_id: str,
    client: Optional[Any] = None,
) -> tuple[Project, Optional[SavedBriefVersion]]:
    """Fetch an owned project and its current saved brief version (if any)."""
    sb = _resolve_client(client)
    project_row = _get_owned_project_row(sb, owner_id, project_id)
    project = _row_to_project(project_row)

    if project.currentVersionId is None:
        return project, None

    try:
        v_resp = (
            sb.table("brief_versions")
            .select("id, version_number, created_at, brief, action_state")
            .eq("id", project.currentVersionId)
            .eq("project_id", project.id)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("get_current_brief", exc)
    except Exception as exc:
        _raise_storage_error("get_current_brief", exc)

    v_rows = getattr(v_resp, "data", None) or []
    if not v_rows:
        raise StorageError("Current brief version could not be loaded.")

    return project, _row_to_saved_brief_version(v_rows[0])


def update_project_metadata(
    owner_id: str,
    project_id: str,
    *,
    has_name: bool,
    name: Optional[str],
    has_client_name: bool,
    client_name: Optional[str],
    client: Optional[Any] = None,
) -> Project:
    """Update project name and/or clientName for an owned project."""
    sb = _resolve_client(client)
    existing_row = _get_owned_project_row(sb, owner_id, project_id)

    new_name = name if has_name else existing_row["name"]
    new_client_name = client_name if has_client_name else existing_row.get("client_name")

    if new_name == existing_row["name"] and new_client_name == existing_row.get("client_name"):
        return _row_to_project(existing_row)

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    update_fields: dict[str, Any] = {
        "name": new_name,
        "client_name": new_client_name,
        "updated_at": now_iso,
    }
    try:
        resp = (
            sb.table("projects")
            .update(update_fields)
            .eq("id", project_id)
            .eq("owner_id", owner_id)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("update_project_metadata", exc)
    except Exception as exc:
        _raise_storage_error("update_project_metadata", exc)

    rows = getattr(resp, "data", None) or []
    if not rows:
        raise ProjectNotFoundError()
    return _row_to_project(rows[0])


def delete_project(
    owner_id: str,
    project_id: str,
    client: Optional[Any] = None,
) -> None:
    """Atomically delete an owned project (and cascade-delete its versions)."""
    if not _is_valid_uuid(project_id):
        raise ProjectNotFoundError()

    sb = _resolve_client(client)
    try:
        resp = (
            sb.table("projects")
            .delete()
            .eq("id", project_id)
            .eq("owner_id", owner_id)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("delete_project", exc)
    except Exception as exc:
        _raise_storage_error("delete_project", exc)

    rows = getattr(resp, "data", None) or []
    if not rows:
        raise ProjectNotFoundError()


def list_project_versions(
    owner_id: str,
    project_id: str,
    client: Optional[Any] = None,
) -> tuple[Optional[str], list[VersionSummary]]:
    """List saved versions for an owned project, newest first."""
    sb = _resolve_client(client)
    project_row = _get_owned_project_row(sb, owner_id, project_id)
    current_version_id = (
        str(project_row["current_version_id"]) if project_row.get("current_version_id") else None
    )

    try:
        resp = (
            sb.table("brief_versions")
            .select("id, version_number, created_at")
            .eq("project_id", project_id)
            .order("version_number", desc=True)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("list_project_versions", exc)
    except Exception as exc:
        _raise_storage_error("list_project_versions", exc)

    rows = getattr(resp, "data", None) or []
    return current_version_id, [_row_to_version_summary(row) for row in rows]


def get_project_version(
    owner_id: str,
    project_id: str,
    version_id: str,
    client: Optional[Any] = None,
) -> SavedBriefVersion:
    """Retrieve one saved version belonging to an owned project."""
    sb = _resolve_client(client)
    _get_owned_project_row(sb, owner_id, project_id)

    if not _is_valid_uuid(version_id):
        raise VersionNotFoundError()

    try:
        resp = (
            sb.table("brief_versions")
            .select("id, version_number, created_at, brief, action_state")
            .eq("id", version_id)
            .eq("project_id", project_id)
            .execute()
        )
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("get_project_version", exc)
    except Exception as exc:
        _raise_storage_error("get_project_version", exc)

    rows = getattr(resp, "data", None) or []
    if not rows:
        raise VersionNotFoundError()
    return _row_to_saved_brief_version(rows[0])


def _resolve_saved_ref_text(
    ref: QuoteReference,
    original_request: str,
    replies: list[str],
    sources_by_id: dict[str, Source],
) -> Optional[str]:
    if ref.quoteSource == "request":
        if ref.sourceId is not None or ref.replyIndex is not None:
            return None
        return original_request
    if ref.quoteSource == "reply":
        if ref.sourceId is not None or ref.replyIndex is None or ref.replyIndex < 0 or ref.replyIndex >= len(replies):
            return None
        return replies[ref.replyIndex]
    if ref.quoteSource == "source":
        if ref.replyIndex is not None or not ref.sourceId or ref.sourceId not in sources_by_id:
            return None
        return sources_by_id[ref.sourceId].text
    return None


def validate_saved_brief_snapshot(brief: Brief, action_state: ActionState) -> None:
    """Validate Brief and ActionState invariants for PUT /projects/{projectId}/brief."""
    if not brief.originalRequest or not brief.originalRequest.strip():
        raise ValueError("Brief originalRequest must be a non-empty string.")

    sources = brief.sources or []
    if len(sources) > MAX_SOURCES:
        raise ValueError("Brief exceeds maximum number of sources.")

    if not sources and len(brief.originalRequest) > MAX_TEXT_LENGTH:
        raise ValueError("Brief originalRequest exceeds 5,000 characters.")

    if brief.outputLanguage is not None and not is_valid_output_language(brief.outputLanguage):
        raise ValueError("Brief outputLanguage must be a lowercase two-letter ISO 639-1 code.")

    sources_by_id: dict[str, Source] = {}
    combined_source_len = 0
    for src in sources:
        if not src.id or not src.id.strip():
            raise ValueError("Source id must be non-blank.")
        if src.id in sources_by_id:
            raise ValueError("Duplicate source id in brief.sources.")
        if not src.name or not src.name.strip():
            raise ValueError("Source name must be non-blank.")
        if not src.text or not src.text.strip():
            raise ValueError("Source text must be non-blank.")
        if len(src.text) > MAX_SOURCE_TEXT_LENGTH:
            raise ValueError("Source text exceeds 10,000 characters.")
        combined_source_len += len(src.text)
        sources_by_id[src.id] = src

    if sources:
        first_is_display_copy = brief.originalRequest == sources[0].text
        total_len = combined_source_len + (0 if first_is_display_copy else len(brief.originalRequest))
        if not first_is_display_copy and len(brief.originalRequest) > MAX_TEXT_LENGTH:
            raise ValueError("Brief originalRequest exceeds 5,000 characters.")
        if total_len > MAX_COMBINED_ANALYSIS_LENGTH:
            raise ValueError("Combined brief text exceeds 25,000 characters.")

    for reply in brief.replies:
        if not reply or not reply.strip():
            raise ValueError("Brief replies cannot contain blank strings.")
        if len(reply) > MAX_TEXT_LENGTH:
            raise ValueError("Brief reply exceeds 5,000 characters.")

    point_map: dict[str, Any] = {}
    for point in brief.points:
        if not point.id or not point.id.strip():
            raise ValueError("Every point must have a non-empty id.")
        if point.id in point_map:
            raise ValueError("Brief contains duplicate point IDs.")

        if point.quoteSource == "reply":
            if (
                point.sourceId is not None
                or point.replyIndex is None
                or point.replyIndex < 0
                or point.replyIndex >= len(brief.replies)
            ):
                raise ValueError("Point replyIndex/sourceId is invalid for quoteSource 'reply'.")
            source_text = brief.replies[point.replyIndex]
        elif point.quoteSource == "source":
            if (
                point.replyIndex is not None
                or not point.sourceId
                or point.sourceId not in sources_by_id
            ):
                raise ValueError("Point sourceId/replyIndex is invalid for quoteSource 'source'.")
            source_text = sources_by_id[point.sourceId].text
        elif point.quoteSource == "request":
            if point.replyIndex is not None or point.sourceId is not None:
                raise ValueError("Request-sourced point cannot have replyIndex or sourceId.")
            source_text = brief.originalRequest
        else:
            if point.replyIndex is not None or point.sourceId is not None:
                raise ValueError("Missing point cannot have replyIndex or sourceId.")
            source_text = None

        if not point.editedByUser:
            if point.status == "missing":
                if (
                    point.value != "To be confirmed"
                    or point.quote is not None
                    or point.quoteStart is not None
                    or point.quoteEnd is not None
                    or point.quoteSource is not None
                    or point.sourceId is not None
                    or point.replyIndex is not None
                ):
                    raise ValueError("Missing point violated nullability rules.")
            else:
                if (
                    point.quote is None
                    or point.quoteStart is None
                    or point.quoteEnd is None
                    or source_text is None
                    or point.quoteStart < 0
                    or point.quoteEnd <= point.quoteStart
                    or point.quoteEnd > len(source_text)
                    or source_text[point.quoteStart : point.quoteEnd] != point.quote
                ):
                    raise ValueError("Point quote offsets do not match source text.")
                if point.status == "unclear" and point.value != "To be confirmed":
                    raise ValueError("Unclear point must have value 'To be confirmed'.")
        else:
            if (
                point.quote is not None
                and point.quoteStart is not None
                and point.quoteEnd is not None
                and source_text is not None
            ):
                if (
                    point.quoteStart < 0
                    or point.quoteEnd <= point.quoteStart
                    or point.quoteEnd > len(source_text)
                    or source_text[point.quoteStart : point.quoteEnd] != point.quote
                ):
                    raise ValueError("Point quote offsets do not match source text.")

        point_map[point.id] = point

    checklist_map: dict[str, Any] = {}
    for item in brief.checklist:
        if not item.id or not item.id.strip():
            raise ValueError("Checklist item must have a non-empty id.")
        if item.id in checklist_map:
            raise ValueError("Brief contains duplicate checklist IDs.")
        if item.pointId not in point_map:
            raise ValueError("Checklist item references an unknown point.")
        if point_map[item.pointId].status != "confirmed":
            raise ValueError("Checklist item must reference a confirmed point.")
        checklist_map[item.id] = item

    question_map: dict[str, Any] = {}
    for question in brief.questions:
        if not question.id or not question.id.strip():
            raise ValueError("Question must have a non-empty id.")
        if question.id in question_map:
            raise ValueError("Brief contains duplicate question IDs.")
        if question.pointId not in point_map:
            raise ValueError("Question references an unknown point.")
        question_map[question.id] = question

    contradiction_ids: set[str] = set()
    req_reply_sources = [brief.originalRequest, *brief.replies]
    all_sources = [*req_reply_sources, *(s.text for s in sources)]
    for contradiction in brief.contradictions:
        if not contradiction.id or not contradiction.id.strip():
            raise ValueError("Contradiction must have a non-empty id.")
        if contradiction.id in contradiction_ids:
            raise ValueError("Brief contains duplicate contradiction IDs.")
        contradiction_ids.add(contradiction.id)
        for pid in contradiction.pointIds:
            if pid not in point_map:
                raise ValueError("Contradiction references an unknown point.")
        if contradiction.quoteReferences is not None:
            if len(contradiction.quoteReferences) != len(contradiction.quotes):
                raise ValueError("Contradiction quoteReferences length must match quotes.")
            for q_text, ref in zip(contradiction.quotes, contradiction.quoteReferences):
                ref_text = _resolve_saved_ref_text(ref, brief.originalRequest, brief.replies, sources_by_id)
                if (
                    ref_text is None
                    or ref.quoteStart < 0
                    or ref.quoteEnd <= ref.quoteStart
                    or ref.quoteEnd > len(ref_text)
                    or ref_text[ref.quoteStart : ref.quoteEnd] != q_text
                ):
                    raise ValueError("Contradiction quoteReference does not match referenced slice.")
        else:
            for quote in contradiction.quotes:
                if not quote or not any(quote in src for src in all_sources):
                    raise ValueError("Contradiction quote could not be verified.")
                if sources and any(quote in s.text for s in sources) and not any(quote in src for src in req_reply_sources):
                    raise ValueError("Contradiction quoteReferences required for listed source quotes.")

    # ActionState validation (contract/API.md)
    for cid in action_state.checkedIds:
        if cid not in checklist_map:
            raise ValueError("checkedIds contains an ID not in current checklist.")
    for cid in action_state.checklistReviewIds:
        if cid not in checklist_map:
            raise ValueError("checklistReviewIds contains an ID not in current checklist.")
    for prev in action_state.previousItems:
        if prev.pointId not in point_map:
            raise ValueError("previousItems contains a pointId not in brief points.")

    for qid in action_state.questionReviewIds:
        if qid not in question_map:
            raise ValueError("questionReviewIds contains an ID not in current questions.")
    for pref in action_state.questionPreferences:
        if pref.source.pointId not in point_map:
            raise ValueError("questionPreferences contains a pointId not in brief points.")
        if pref.text is None:
            if pref.currentId in question_map:
                raise ValueError("Removed question preference cannot still exist in brief.questions.")
        else:
            if not pref.text.strip():
                raise ValueError("Edited question preference text cannot be blank.")
            if pref.currentId in question_map and question_map[pref.currentId].text != pref.text:
                raise ValueError("Edited question text must match brief.questions.")


def save_project_brief_version(
    owner_id: str,
    project_id: str,
    base_version_id: Optional[str],
    brief: Brief,
    action_state: ActionState,
    client: Optional[Any] = None,
) -> tuple[Project, SavedBriefVersion]:
    """Atomically save a brief snapshot via public.save_brief_version RPC."""
    if not _is_valid_uuid(project_id):
        raise ProjectNotFoundError()

    sb = _resolve_client(client)
    rpc_params = {
        "p_project_id": project_id,
        "p_owner_id": owner_id,
        "p_base_version_id": base_version_id,
        "p_brief": brief.model_dump(),
        "p_action_state": action_state.model_dump(),
    }

    try:
        resp = sb.rpc("save_brief_version", rpc_params).execute()
    except (PostgrestAPIError, httpx.HTTPError, TimeoutError, OSError) as exc:
        _raise_storage_error("save_brief_version", exc)
    except Exception as exc:
        _raise_storage_error("save_brief_version", exc)

    rows = getattr(resp, "data", None) or []
    if not rows:
        raise StorageError("Could not save project brief.")

    row = rows[0]
    status = row.get("status")
    if status == "not_found":
        raise ProjectNotFoundError()
    if status == "conflict":
        raise VersionConflictError()
    if status not in ("created", "unchanged"):
        raise StorageError("Unexpected response while saving project brief.")

    project = Project(
        id=str(row["project_id"]),
        name=str(row["project_name"]),
        clientName=row.get("project_client_name"),
        createdAt=_format_utc_timestamp(row["project_created_at"]),
        updatedAt=_format_utc_timestamp(row["project_updated_at"]),
        currentVersionId=(
            str(row["project_current_version_id"])
            if row.get("project_current_version_id")
            else None
        ),
    )
    saved_version = SavedBriefVersion(
        id=str(row["version_id"]),
        versionNumber=int(row["version_number"]),
        createdAt=_format_utc_timestamp(row["version_created_at"]),
        brief=Brief.model_validate(row["version_brief"]),
        actionState=ActionState.model_validate(row["version_action_state"]),
    )
    return project, saved_version
