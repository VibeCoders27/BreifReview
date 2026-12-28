"""Pydantic models matching contract/API.md."""

from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, StrictStr, model_serializer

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
QuoteSource = Literal["request", "reply", "source"]
SourceKind = Literal["pasted", "pdf", "docx", "email", "text"]
ErrorCode = Literal[
    "INVALID_INPUT",
    "TEXT_TOO_LONG",
    "INVALID_OUTPUT_LANGUAGE",
    "RATE_LIMITED",
    "UNAUTHENTICATED",
    "AUTH_UNAVAILABLE",
    "PROJECT_NOT_FOUND",
    "VERSION_NOT_FOUND",
    "VERSION_CONFLICT",
    "STORAGE_FAILED",
    "ANALYSIS_FAILED",
]

ISO_639_1_CODES: frozenset[str] = frozenset(
    {
        "aa", "ab", "ae", "af", "ak", "am", "an", "ar", "as", "av", "ay", "az",
        "ba", "be", "bg", "bh", "bi", "bm", "bn", "bo", "br", "bs",
        "ca", "ce", "ch", "co", "cr", "cs", "cu", "cv", "cy",
        "da", "de", "dv", "dz",
        "ee", "el", "en", "eo", "es", "et", "eu",
        "fa", "ff", "fi", "fj", "fo", "fr", "fy",
        "ga", "gd", "gl", "gn", "gu", "gv",
        "ha", "he", "hi", "ho", "hr", "ht", "hu", "hy", "hz",
        "ia", "id", "ie", "ig", "ii", "ik", "io", "is", "it", "iu",
        "ja", "jv",
        "ka", "kg", "ki", "kj", "kk", "kl", "km", "kn", "ko", "kr", "ks", "ku", "kv", "kw", "ky",
        "la", "lb", "lg", "li", "ln", "lo", "lt", "lu", "lv",
        "mg", "mh", "mi", "mk", "ml", "mn", "mr", "ms", "mt", "my",
        "na", "nb", "nd", "ne", "ng", "nl", "nn", "no", "nr", "nv", "ny",
        "oc", "oj", "om", "or", "os",
        "pa", "pi", "pl", "ps", "pt",
        "qu",
        "rm", "rn", "ro", "ru", "rw",
        "sa", "sc", "sd", "se", "sg", "si", "sk", "sl", "sm", "sn", "so", "sq", "sr", "ss", "st", "su", "sv", "sw",
        "ta", "te", "tg", "th", "ti", "tk", "tl", "tn", "to", "tr", "ts", "tt", "tw", "ty",
        "ug", "uk", "ur", "uz",
        "ve", "vi", "vo",
        "wa", "wo",
        "xh",
        "yi", "yo",
        "za", "zh", "zu",
    }
)


def is_valid_output_language(code: Any) -> bool:
    """Return True if code is a valid lowercase two-letter ISO 639-1 language code."""
    return isinstance(code, str) and len(code) == 2 and code in ISO_639_1_CODES


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: StrictStr
    name: StrictStr
    kind: SourceKind
    text: StrictStr


class QuoteReference(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quoteSource: QuoteSource
    sourceId: Optional[str] = None
    replyIndex: Optional[int] = None
    quoteStart: int
    quoteEnd: int


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    request: Optional[StrictStr] = None
    sources: Optional[list[Source]] = None
    outputLanguage: Optional[StrictStr] = None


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
    sourceId: Optional[str] = None
    replyIndex: Optional[int] = None
    editedByUser: bool = False
    _include_source_id: bool = PrivateAttr(default=False)

    def model_post_init(self, __context: Any) -> None:
        if "sourceId" in self.model_fields_set or self.sourceId is not None:
            self._include_source_id = True

    @model_serializer(mode="wrap")
    def _serialize(self, handler: Any) -> dict[str, Any]:
        data = handler(self)
        if not self._include_source_id and data.get("sourceId") is None:
            data.pop("sourceId", None)
        return data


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
    quoteReferences: Optional[list[QuoteReference]] = None
    pointIds: list[str]
    question: str

    @model_serializer(mode="wrap")
    def _serialize(self, handler: Any) -> dict[str, Any]:
        data = handler(self)
        if self.quoteReferences is None:
            data.pop("quoteReferences", None)
        return data


class Brief(BaseModel):
    model_config = ConfigDict(extra="forbid")

    originalRequest: str
    sources: Optional[list[Source]] = None
    outputLanguage: Optional[str] = None
    replies: list[str] = Field(default_factory=list)
    points: list[Point] = Field(default_factory=list)
    checklist: list[ChecklistItem] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    contradictions: list[Contradiction] = Field(default_factory=list)

    @model_serializer(mode="wrap")
    def _serialize(self, handler: Any) -> dict[str, Any]:
        data = handler(self)
        if self.sources is None:
            data.pop("sources", None)
        if self.outputLanguage is None:
            data.pop("outputLanguage", None)
        return data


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
