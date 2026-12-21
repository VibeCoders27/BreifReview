"""Pydantic models matching contract/API.md."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StrictStr

Category = Literal[
    "deliverable",
    "feature",
    "constraint",
    "date",
    "responsibility",
    "content",
    "budget",
    "approval",
    "other",
]

PointStatus = Literal["confirmed", "unclear", "missing"]
QuoteSource = Literal["request", "reply"]
ErrorCode = Literal["INVALID_INPUT", "TEXT_TOO_LONG", "RATE_LIMITED", "ANALYSIS_FAILED"]


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    request: StrictStr


class Point(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    category: Category
    title: str
    value: str
    status: PointStatus
    quote: Optional[str] = None
    quoteStart: Optional[int] = None
    quoteEnd: Optional[int] = None
    isVagueTerm: bool = False
    quoteSource: Optional[QuoteSource] = None
    replyIndex: Optional[int] = None
    editedByUser: bool = False


class ChecklistItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    text: str
    pointId: str


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    text: str
    pointId: str
    priority: int = Field(ge=1)


class Contradiction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    explanation: str
    quotes: list[str]
    pointIds: list[str]
    question: str


class Brief(BaseModel):
    model_config = ConfigDict(extra="forbid")

    originalRequest: str
    replies: list[str] = Field(default_factory=list)
    points: list[Point] = Field(default_factory=list)
    checklist: list[ChecklistItem] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    contradictions: list[Contradiction] = Field(default_factory=list)


class AnalyzeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    brief: Brief


class UpdateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    brief: Brief
    reply: StrictStr


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pointId: str
    oldValue: str
    newValue: str


class UpdateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    brief: Brief
    changes: list[Change] = Field(default_factory=list)


class HealthResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"]


class ErrorDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: ErrorCode
    message: str


class ErrorResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    error: ErrorDetail
