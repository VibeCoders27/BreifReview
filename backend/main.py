"""FastAPI application for BriefReady (GET /health, POST /analyze, POST /update)."""

from __future__ import annotations

import logging
import time
import uuid
from typing import Any

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from analyzer import (
    AnalysisError,
    analyze_request,
    update_brief,
    validate_incoming_brief,
)
from auth import AuthFailure, get_optional_user_id, require_user_id
from config import (
    MAX_COMBINED_ANALYSIS_LENGTH,
    MAX_SOURCE_TEXT_LENGTH,
    MAX_SOURCES,
    MAX_TEXT_LENGTH,
    get_allowed_origins,
    get_log_level,
    get_rate_limit_requests,
    get_rate_limit_window_seconds,
    get_trusted_proxy_ips,
    is_rate_limit_enabled,
)
from rate_limit import SlidingWindowRateLimiter
from schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    CreateProjectRequest,
    ErrorDetail,
    ErrorResponse,
    HealthResponse,
    OpenedProjectResponse,
    ProjectListResponse,
    ProjectResponse,
    SaveBriefRequest,
    SaveBriefResponse,
    UpdateProjectRequest,
    UpdateRequest,
    UpdateResponse,
    VersionListResponse,
    VersionResponse,
    is_valid_output_language,
)
from storage import (
    MAX_PROJECT_NAME_LENGTH,
    ProjectNotFoundError,
    StorageError,
    VersionConflictError,
    VersionNotFoundError,
    _is_valid_uuid,
    create_project,
    delete_project,
    get_project_version,
    get_project_with_current_brief,
    list_project_versions,
    list_projects,
    save_project_brief_version,
    update_project_metadata,
    validate_saved_brief_snapshot,
)


def _configure_logging() -> logging.Logger:
    configured_logger = logging.getLogger("briefready")
    level_name = get_log_level()
    level = getattr(logging, level_name, logging.INFO)
    configured_logger.setLevel(level)
    if not configured_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s")
        )
        configured_logger.addHandler(handler)
        configured_logger.propagate = False
    return configured_logger


logger = _configure_logging()
rate_limiter = SlidingWindowRateLimiter()


class APIError(Exception):
    """Application error formatted according to contract/API.md."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.headers = headers


def _error_response(
    status_code: int,
    code: str,
    message: str,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    payload = ErrorResponse(error=ErrorDetail(code=code, message=message))
    return JSONResponse(status_code=status_code, content=payload.model_dump(), headers=headers)


def _client_ip(request: Request) -> str:
    peer_ip = request.client.host if (request.client and request.client.host) else "unknown"
    trusted_proxies = get_trusted_proxy_ips()
    if peer_ip in trusted_proxies:
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            candidate = forwarded_for.split(",")[0].strip()
            if candidate:
                return candidate
    return peer_ip


def _enforce_rate_limit(request: Request) -> None:
    if not is_rate_limit_enabled():
        return
    limit = get_rate_limit_requests()
    window = get_rate_limit_window_seconds()
    allowed, retry_after = rate_limiter.check(_client_ip(request), limit=limit, window_seconds=window)
    if not allowed:
        logger.warning("rate_limit_exceeded path=%s retry_after=%d", request.url.path, retry_after)
        raise APIError(
            status_code=429,
            code="RATE_LIMITED",
            message="Too many requests. Please wait a moment and try again.",
            headers={"Retry-After": str(retry_after)},
        )


ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    400: {
        "model": ErrorResponse,
        "description": "Invalid input, blank text, invalid brief, or text exceeding 5,000 characters.",
    },
    401: {
        "model": ErrorResponse,
        "description": "Invalid, expired, or anonymous authentication token.",
    },
    429: {
        "model": ErrorResponse,
        "description": "Rate limit exceeded for this client IP.",
    },
    500: {
        "model": ErrorResponse,
        "description": "AI analysis failed or could not complete.",
    },
    503: {
        "model": ErrorResponse,
        "description": "Authentication service temporarily unavailable.",
    },
}

PROJECT_ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    400: {
        "model": ErrorResponse,
        "description": "Invalid project metadata or request payload.",
    },
    401: {
        "model": ErrorResponse,
        "description": "Authentication required, or session is invalid or expired.",
    },
    404: {
        "model": ErrorResponse,
        "description": "Project or version not found.",
    },
    409: {
        "model": ErrorResponse,
        "description": "A newer brief version was saved; reload before saving.",
    },
    429: {
        "model": ErrorResponse,
        "description": "Rate limit exceeded for this client IP.",
    },
    500: {
        "model": ErrorResponse,
        "description": "Could not complete project storage operation.",
    },
    503: {
        "model": ErrorResponse,
        "description": "Authentication service temporarily unavailable.",
    },
}

app = FastAPI(
    title="BriefReady API",
    version="1.0.0",
    description="AI-powered project brief analysis API following contract/API.md.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "Accept", "X-Request-ID"],
)


def custom_openapi() -> dict[str, Any]:
    """Ensure Swagger/OpenAPI reflects actual HTTP 400 validation errors instead of 422."""
    if app.openapi_schema:
        return app.openapi_schema
    schema = get_openapi(
        title=app.title,
        version=app.version,
        description=app.description,
        routes=app.routes,
    )
    for path_item in schema.get("paths", {}).values():
        for operation in path_item.values():
            if isinstance(operation, dict) and "responses" in operation:
                operation["responses"].pop("422", None)
    components = schema.get("components", {}).get("schemas", {})
    components.pop("HTTPValidationError", None)
    components.pop("ValidationError", None)
    app.openapi_schema = schema
    return app.openapi_schema


app.openapi = custom_openapi  # type: ignore[method-assign]


@app.middleware("http")
async def request_logging_middleware(request: Request, call_next: Any) -> Any:
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    start = time.monotonic()
    response = await call_next(request)
    duration_ms = (time.monotonic() - start) * 1000
    response.headers["X-Request-ID"] = request_id
    logger.info(
        "request_id=%s method=%s path=%s status=%d duration_ms=%.1f",
        request_id,
        request.method,
        request.url.path,
        response.status_code,
        duration_ms,
    )
    return response


@app.exception_handler(APIError)
async def api_error_handler(_: Request, exc: APIError) -> JSONResponse:
    return _error_response(exc.status_code, exc.code, exc.message, headers=exc.headers)


@app.exception_handler(AuthFailure)
async def auth_failure_handler(_: Request, exc: AuthFailure) -> JSONResponse:
    return _error_response(exc.status_code, exc.code, exc.message)


@app.exception_handler(ProjectNotFoundError)
async def project_not_found_handler(_: Request, __: ProjectNotFoundError) -> JSONResponse:
    return _error_response(404, "PROJECT_NOT_FOUND", "Project not found.")


@app.exception_handler(VersionNotFoundError)
async def version_not_found_handler(_: Request, __: VersionNotFoundError) -> JSONResponse:
    return _error_response(404, "VERSION_NOT_FOUND", "Saved brief version not found.")


@app.exception_handler(VersionConflictError)
async def version_conflict_handler(_: Request, __: VersionConflictError) -> JSONResponse:
    return _error_response(
        409,
        "VERSION_CONFLICT",
        "A newer version of this brief was already saved. Reload and try again.",
    )


@app.exception_handler(StorageError)
async def storage_error_handler(_: Request, exc: StorageError) -> JSONResponse:
    return _error_response(500, "STORAGE_FAILED", exc.message)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, __: RequestValidationError) -> JSONResponse:
    return _error_response(400, "INVALID_INPUT", "Please check your request and try again.")


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    if exc.status_code in (400, 404, 405, 422):
        return _error_response(exc.status_code, "INVALID_INPUT", "Invalid request.")
    return _error_response(500, "ANALYSIS_FAILED", "Could not analyze the request. Please try again.")


@app.exception_handler(Exception)
async def unhandled_error_handler(_: Request, exc: Exception) -> JSONResponse:
    logger.error("unhandled_exception type=%s", type(exc).__name__)
    return _error_response(500, "ANALYSIS_FAILED", "Could not analyze the request. Please try again.")


@app.get("/health", response_model=HealthResponse, tags=["system"])
def health() -> HealthResponse:
    """Lightweight health check endpoint (no secrets or AI calls)."""
    return HealthResponse(status="ok")


@app.post(
    "/analyze",
    response_model=AnalyzeResponse,
    responses=ERROR_RESPONSES,
    tags=["brief"],
)
def analyze(
    request: Request,
    payload: AnalyzeRequest,
    _user_id: str | None = Depends(get_optional_user_id),
) -> AnalyzeResponse:
    _enforce_rate_limit(request)

    if "outputLanguage" in payload.model_fields_set:
        if not is_valid_output_language(payload.outputLanguage):
            raise APIError(
                400,
                "INVALID_OUTPUT_LANGUAGE",
                "outputLanguage must be a lowercase two-letter ISO 639-1 code.",
            )
    output_language = payload.outputLanguage

    original_request = payload.request
    if original_request is not None:
        if len(original_request) > MAX_TEXT_LENGTH:
            raise APIError(400, "TEXT_TOO_LONG", "Please use 5,000 characters or fewer.")
        if not original_request.strip():
            raise APIError(400, "INVALID_INPUT", "Please enter a project request.")

    raw_sources = payload.sources
    effective_sources = None
    if raw_sources is not None:
        if len(raw_sources) > MAX_SOURCES:
            raise APIError(400, "TEXT_TOO_LONG", "Please submit 5 sources or fewer.")
        if len(raw_sources) > 0:
            seen_ids: set[str] = set()
            for src in raw_sources:
                if not src.id.strip():
                    raise APIError(400, "INVALID_INPUT", "Each source must have a non-blank id.")
                if src.id in seen_ids:
                    raise APIError(400, "INVALID_INPUT", "Source IDs must be unique.")
                seen_ids.add(src.id)
                if not src.name.strip():
                    raise APIError(400, "INVALID_INPUT", "Each source must have a non-blank name.")
                if not src.text.strip():
                    raise APIError(400, "INVALID_INPUT", "Each source must have non-blank text.")
                if len(src.text) > MAX_SOURCE_TEXT_LENGTH:
                    raise APIError(400, "TEXT_TOO_LONG", "Each source must use 10,000 characters or fewer.")
            effective_sources = raw_sources

    if original_request is None and not effective_sources:
        raise APIError(400, "INVALID_INPUT", "Please enter a project request or add at least one source.")

    combined_len = (len(original_request) if original_request is not None else 0) + sum(
        len(src.text) for src in (effective_sources or [])
    )
    if combined_len > MAX_COMBINED_ANALYSIS_LENGTH:
        raise APIError(400, "TEXT_TOO_LONG", "Combined analysis text must be 25,000 characters or fewer.")

    try:
        brief = analyze_request(
            original_request=original_request,
            sources=effective_sources,
            output_language=output_language,
        )
    except AnalysisError as exc:
        raise APIError(500, "ANALYSIS_FAILED", exc.message) from exc

    return AnalyzeResponse(brief=brief)


@app.post(
    "/update",
    response_model=UpdateResponse,
    responses=ERROR_RESPONSES,
    tags=["brief"],
)
def update(
    request: Request,
    payload: UpdateRequest,
    _user_id: str | None = Depends(get_optional_user_id),
) -> UpdateResponse:
    _enforce_rate_limit(request)
    reply = payload.reply

    if len(reply) > MAX_TEXT_LENGTH:
        raise APIError(400, "TEXT_TOO_LONG", "Please use 5,000 characters or fewer.")

    if not reply.strip():
        raise APIError(400, "INVALID_INPUT", "Please enter a client reply.")

    try:
        validate_incoming_brief(payload.brief)
    except ValueError as exc:
        raise APIError(400, "INVALID_INPUT", "The provided brief is invalid.") from exc

    try:
        updated_brief, changes = update_brief(payload.brief, reply)
    except AnalysisError as exc:
        raise APIError(500, "ANALYSIS_FAILED", exc.message) from exc

    return UpdateResponse(brief=updated_brief, changes=changes)


def _validate_project_name(raw_name: str | None) -> str:
    if raw_name is None:
        raise APIError(400, "INVALID_INPUT", "Project name is required.")
    trimmed = raw_name.strip()
    if not trimmed or len(trimmed) > MAX_PROJECT_NAME_LENGTH:
        raise APIError(400, "INVALID_INPUT", "Project name must be between 1 and 120 characters.")
    return trimmed


def _validate_client_name(raw_client_name: str | None) -> str | None:
    if raw_client_name is None:
        return None
    trimmed = raw_client_name.strip()
    if not trimmed or len(trimmed) > MAX_PROJECT_NAME_LENGTH:
        raise APIError(400, "INVALID_INPUT", "Client name must be between 1 and 120 characters.")
    return trimmed


@app.post(
    "/projects",
    response_model=ProjectResponse,
    status_code=201,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def create_project_endpoint(
    request: Request,
    payload: CreateProjectRequest,
    user_id: str = Depends(require_user_id),
) -> ProjectResponse:
    _enforce_rate_limit(request)
    name = _validate_project_name(payload.name)
    client_name = _validate_client_name(payload.clientName)
    project = create_project(owner_id=user_id, name=name, client_name=client_name)
    return ProjectResponse(project=project)


@app.get(
    "/projects",
    response_model=ProjectListResponse,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def list_projects_endpoint(
    request: Request,
    user_id: str = Depends(require_user_id),
) -> ProjectListResponse:
    _enforce_rate_limit(request)
    projects = list_projects(owner_id=user_id)
    return ProjectListResponse(projects=projects)


@app.get(
    "/projects/{project_id}",
    response_model=OpenedProjectResponse,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def get_project_endpoint(
    request: Request,
    project_id: str,
    user_id: str = Depends(require_user_id),
) -> OpenedProjectResponse:
    _enforce_rate_limit(request)
    project, current_brief = get_project_with_current_brief(owner_id=user_id, project_id=project_id)
    return OpenedProjectResponse(project=project, currentBrief=current_brief)


@app.patch(
    "/projects/{project_id}",
    response_model=ProjectResponse,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def update_project_endpoint(
    request: Request,
    project_id: str,
    payload: UpdateProjectRequest,
    user_id: str = Depends(require_user_id),
) -> ProjectResponse:
    _enforce_rate_limit(request)
    has_name = "name" in payload.model_fields_set
    has_client_name = "clientName" in payload.model_fields_set
    if not has_name and not has_client_name:
        raise APIError(400, "INVALID_INPUT", "Provide a project name or client name to update.")

    validated_name = _validate_project_name(payload.name) if has_name else None
    validated_client_name = _validate_client_name(payload.clientName) if has_client_name else None

    project = update_project_metadata(
        owner_id=user_id,
        project_id=project_id,
        has_name=has_name,
        name=validated_name,
        has_client_name=has_client_name,
        client_name=validated_client_name,
    )
    return ProjectResponse(project=project)


@app.delete(
    "/projects/{project_id}",
    status_code=204,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def delete_project_endpoint(
    request: Request,
    project_id: str,
    user_id: str = Depends(require_user_id),
) -> Response:
    _enforce_rate_limit(request)
    delete_project(owner_id=user_id, project_id=project_id)
    return Response(status_code=204)


@app.get(
    "/projects/{project_id}/versions",
    response_model=VersionListResponse,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def list_project_versions_endpoint(
    request: Request,
    project_id: str,
    user_id: str = Depends(require_user_id),
) -> VersionListResponse:
    _enforce_rate_limit(request)
    current_version_id, versions = list_project_versions(owner_id=user_id, project_id=project_id)
    return VersionListResponse(currentVersionId=current_version_id, versions=versions)


@app.get(
    "/projects/{project_id}/versions/{version_id}",
    response_model=VersionResponse,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def get_project_version_endpoint(
    request: Request,
    project_id: str,
    version_id: str,
    user_id: str = Depends(require_user_id),
) -> VersionResponse:
    _enforce_rate_limit(request)
    version = get_project_version(owner_id=user_id, project_id=project_id, version_id=version_id)
    return VersionResponse(version=version)


@app.put(
    "/projects/{project_id}/brief",
    response_model=SaveBriefResponse,
    responses=PROJECT_ERROR_RESPONSES,
    tags=["projects"],
)
def save_project_brief_endpoint(
    request: Request,
    project_id: str,
    payload: SaveBriefRequest,
    user_id: str = Depends(require_user_id),
) -> SaveBriefResponse:
    _enforce_rate_limit(request)

    if "baseVersionId" not in payload.model_fields_set:
        raise APIError(400, "INVALID_INPUT", "baseVersionId is required.")

    if payload.baseVersionId is not None and not _is_valid_uuid(payload.baseVersionId):
        raise APIError(400, "INVALID_INPUT", "baseVersionId must be a valid UUID or null.")

    try:
        validate_saved_brief_snapshot(payload.brief, payload.actionState)
    except ValueError as exc:
        raise APIError(400, "INVALID_INPUT", "The submitted brief or action state is invalid.") from exc

    project, current_brief = save_project_brief_version(
        owner_id=user_id,
        project_id=project_id,
        base_version_id=payload.baseVersionId,
        brief=payload.brief,
        action_state=payload.actionState,
    )
    return SaveBriefResponse(project=project, currentBrief=current_brief)
