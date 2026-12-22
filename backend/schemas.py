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
ErrorCode = Literal[
    "INVALID_INPUT",
    "TEXT_TOO_LONG",
    "RATE_LIMITED",
    "UNAUTHENTICATED",
    "AUTH_UNAVAILABLE",
    "PROJECT_NOT_FOUND",
    "VERSION_NOT_FOUND",
    "VERSION_CONFLICT",
    "STORAGE_FAILED",
    "ANALYSIS_FAILED",
]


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


# ---------------------------------------------------------------------------
# Project and saved brief models (contract/API.md)
# ---------------------------------------------------------------------------


class PreviousChecklistItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    text: str
    pointId: str
    pointValueAtCheck: Optional[str] = None


class QuestionPreference(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Question
    currentId: str
    text: Optional[str] = None
    review: bool


class ActionState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    checkedIds: list[str] = Field(default_factory=list)
    checklistReviewIds: list[str] = Field(default_factory=list)
    previousItems: list[PreviousChecklistItem] = Field(default_factory=list)
    questionReviewIds: list[str] = Field(default_factory=list)
    questionPreferences: list[QuestionPreference] = Field(default_factory=list)


class Project(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    clientName: Optional[str] = None
    createdAt: str
    updatedAt: str
    currentVersionId: Optional[str] = None


class SavedBriefVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    versionNumber: int = Field(ge=1)
    createdAt: str
    brief: Brief
    actionState: ActionState


class VersionSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    versionNumber: int = Field(ge=1)
    createdAt: str


class CreateProjectRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: StrictStr
    clientName: Optional[StrictStr] = None


class UpdateProjectRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: Optional[StrictStr] = None
    clientName: Optional[StrictStr] = None


class ProjectResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project: Project


class ProjectListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    projects: list[Project] = Field(default_factory=list)


class OpenedProjectResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project: Project
    currentBrief: Optional[SavedBriefVersion] = None


class VersionListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    currentVersionId: Optional[str] = None
    versions: list[VersionSummary] = Field(default_factory=list)


class VersionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: SavedBriefVersion


class SaveBriefRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    baseVersionId: Optional[StrictStr] = None
    brief: Brief
    actionState: ActionState


class SaveBriefResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project: Project
    currentBrief: SavedBriefVersion
