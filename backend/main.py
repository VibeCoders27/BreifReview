"""FastAPI application for BriefReady (GET /health, POST /analyze, POST /update)."""

from __future__ import annotations

import logging
import time
import uuid
from typing import Any

from fastapi import FastAPI, Request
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
from config import (
    MAX_TEXT_LENGTH,
    get_allowed_origins,
    get_log_level,
    get_rate_limit_requests,
    get_rate_limit_window_seconds,
    is_rate_limit_enabled,
)
from rate_limit import SlidingWindowRateLimiter
from schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    ErrorDetail,
    ErrorResponse,
    HealthResponse,
    UpdateRequest,
    UpdateResponse,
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
    forwarded_for = request.headers.get("x-forwarded-for", "")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip() or "unknown"
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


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
    429: {
        "model": ErrorResponse,
        "description": "Rate limit exceeded for this client IP.",
    },
    500: {
        "model": ErrorResponse,
        "description": "AI analysis failed or could not complete.",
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
    allow_methods=["GET", "POST", "OPTIONS"],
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
def analyze(request: Request, payload: AnalyzeRequest) -> AnalyzeResponse:
    _enforce_rate_limit(request)
    original_request = payload.request

    if len(original_request) > MAX_TEXT_LENGTH:
        raise APIError(400, "TEXT_TOO_LONG", "Please use 5,000 characters or fewer.")

    if not original_request.strip():
        raise APIError(400, "INVALID_INPUT", "Please enter a project request.")

    try:
        brief = analyze_request(original_request)
    except AnalysisError as exc:
        raise APIError(500, "ANALYSIS_FAILED", exc.message) from exc

    return AnalyzeResponse(brief=brief)


@app.post(
    "/update",
    response_model=UpdateResponse,
    responses=ERROR_RESPONSES,
    tags=["brief"],
)
def update(request: Request, payload: UpdateRequest) -> UpdateResponse:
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
