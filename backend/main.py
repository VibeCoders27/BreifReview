"""FastAPI application for BriefReady (POST /analyze and POST /update)."""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from analyzer import (
    AnalysisError,
    analyze_request,
    update_brief,
    validate_incoming_brief,
)
from config import MAX_TEXT_LENGTH, get_allowed_origins
from schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    ErrorDetail,
    ErrorResponse,
    UpdateRequest,
    UpdateResponse,
)


class APIError(Exception):
    """Application error formatted according to contract/API.md."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    payload = ErrorResponse(error=ErrorDetail(code=code, message=message))
    return JSONResponse(status_code=status_code, content=payload.model_dump())


app = FastAPI(title="BriefReady API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(APIError)
async def api_error_handler(_: Request, exc: APIError) -> JSONResponse:
    return _error_response(exc.status_code, exc.code, exc.message)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, __: RequestValidationError) -> JSONResponse:
    return _error_response(400, "INVALID_INPUT", "Please check your request and try again.")


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    if exc.status_code in (400, 404, 405, 422):
        return _error_response(exc.status_code, "INVALID_INPUT", "Invalid request.")
    return _error_response(500, "ANALYSIS_FAILED", "Could not analyze the request. Please try again.")


@app.exception_handler(Exception)
async def unhandled_error_handler(_: Request, __: Exception) -> JSONResponse:
    return _error_response(500, "ANALYSIS_FAILED", "Could not analyze the request. Please try again.")


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze(payload: AnalyzeRequest) -> AnalyzeResponse:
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


@app.post("/update", response_model=UpdateResponse)
def update(payload: UpdateRequest) -> UpdateResponse:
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
