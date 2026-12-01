# схема и правила проверки для 
from datetime import date, datetime
import math
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


Status = Literal["pass", "partial", "fail", "na"]


class Direction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=256)
    metric: str = Field(min_length=1, max_length=256)
    weight: float = Field(ge=0, le=1)
    manual: bool = False


class Result(BaseModel):
    model_config = ConfigDict(extra="forbid")

    platform: str = Field(pattern=r"^[a-z][a-z0-9_-]*$")
    direction: str = Field(min_length=1, max_length=64)
    raw: float
    norm: float = Field(ge=0, le=1)
    n: int | None = Field(default=None, ge=0)
    status: Status


class CaseMeta(BaseModel):
    """Описание кейса: приходит в каждом отчёте, отдельного справочника нет."""
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=256)
    industry: str = Field(min_length=1, max_length=128)
    domain: str = Field(min_length=1, max_length=128)
    public_code: str | None = Field(default=None, min_length=1, max_length=64)
    company: str | None = Field(default=None, max_length=256)


class CaseReport(CaseMeta):
    model_config = ConfigDict(extra="forbid")

    case: str = Field(min_length=1, max_length=64)
    tested_on: date
    tested_on_by_platform: dict[str, date] | None = None
    computed_at: datetime | None = None
    run_id: str = Field(min_length=1, max_length=128)
    script_version: str | None = Field(default=None, max_length=256)
    etalon_revision: int | str | None = None
    coverage: dict[str, dict[str, int]] | None = None
    directions: list[Direction] = Field(min_length=1)
    results: list[Result] = Field(default_factory=list)
    report_md: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_consistency(self):
        codes = [direction.code for direction in self.directions]
        if len(codes) != len(set(codes)):
            raise ValueError("direction codes must be unique")
        if abs(sum(direction.weight for direction in self.directions) - 1) > 1e-9:
            raise ValueError("direction weights must sum to 1")
        known = set(codes)
        seen = set()
        for result in self.results:
            if result.direction not in known:
                raise ValueError(f"unknown direction in result: {result.direction}")
            key = (result.platform, result.direction)
            if key in seen:
                raise ValueError(
                    f"duplicate result for platform {result.platform}, direction {result.direction}"
                )
            seen.add(key)
        for platform, tracks in (self.coverage or {}).items():
            if not tracks:
                raise ValueError(f"coverage for {platform} must list at least one track")
            if any(not isinstance(count, int) or count < 0 for count in tracks.values()):
                raise ValueError(f"coverage for {platform} must contain non-negative run counts")
        return self


class SingleCaseReport(CaseReport):
    format: Literal["v1"]


class CompactCaseReport(CaseMeta):
    """Минимальный формат для лидерборда: только баллы опубликованных платформ."""
    model_config = ConfigDict(extra="forbid")

    format: Literal["v2"]
    case: str = Field(min_length=1, max_length=64)
    tested_on: date
    tested_on_by_platform: dict[str, date] | None = None
    computed_at: datetime | None = None
    run_id: str = Field(min_length=1, max_length=128)
    platforms: dict[str, float]

    @model_validator(mode="after")
    def validate_platforms(self):
        if not self.platforms:
            raise ValueError("platforms must not be empty")
        for platform, score in self.platforms.items():
            if not re.fullmatch(r"[a-z][a-z0-9_-]*", platform):
                raise ValueError("invalid platform id")
            if not math.isfinite(score) or not 0 <= score <= 100:
                raise ValueError("platform score must be in 0..100")
        return self


class ReportEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["v1"]
    updated_at: datetime | None = None
    cases: list[CaseReport] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_cases_are_unique(self):
        case_ids = [item.case for item in self.cases]
        if len(case_ids) != len(set(case_ids)):
            raise ValueError("each case may occur only once in an upload")
        return self


class ManualValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    norm: float = Field(ge=0, le=1)
    raw: float | None = None
    status: Status
    note: str | None = Field(default=None, max_length=2_000)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=1024)

