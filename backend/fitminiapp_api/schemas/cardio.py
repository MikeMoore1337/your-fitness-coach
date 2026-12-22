from datetime import datetime
from decimal import Decimal
from itertools import pairwise
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

CardioActivityType = Literal[
    "walking",
    "running",
    "elliptical",
    "stationary_bike",
    "cycling",
    "rowing",
    "stepper",
    "swimming",
    "other",
]
StageKind = Literal["warmup", "work", "rest", "cooldown"]
CardioStatus = Literal["planned", "completed"]


class CardioSessionFields(BaseModel):
    activity_type: CardioActivityType
    duration_minutes: int = Field(ge=1, le=600)
    distance_km: Decimal | None = Field(
        default=None, gt=0, le=1000, max_digits=6, decimal_places=2, allow_inf_nan=False
    )
    average_heart_rate_bpm: int | None = Field(default=None, ge=30, le=250)
    heart_rate_zone: int | None = Field(default=None, ge=1, le=5)
    note: str | None = Field(default=None, max_length=500)
    scheduled_at: datetime
    status: CardioStatus = "completed"

    @field_validator("note")
    @classmethod
    def normalize_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            return None
        if any(ord(character) < 32 and character not in {"\n", "\t"} for character in normalized):
            raise ValueError("Заметка содержит недопустимые управляющие символы")
        return normalized


class CardioSessionCreate(CardioSessionFields):
    duration_minutes: int = Field(ge=0, le=600, strict=True)
    # Legacy clients omit kinds and alternate work/rest.
    interval_kinds: list[StageKind] | None = Field(default=None, min_length=1, max_length=100)
    interval_seconds: list[Annotated[int, Field(strict=True, ge=1, le=3600)]] | None = Field(
        default=None, min_length=1, max_length=100
    )

    @model_validator(mode="after")
    def validate_elapsed(self) -> CardioSessionCreate:
        kinds = self.interval_kinds
        if kinds is not None:
            allowed = {
                "warmup": {"work"},
                "work": {"rest", "cooldown"},
                "rest": {"work", "cooldown"},
                "cooldown": set(),
            }
            if (
                self.interval_seconds is None
                or len(kinds) != len(self.interval_seconds)
                or kinds[0] not in {"warmup", "work"}
                or any(b not in allowed[a] for a, b in pairwise(kinds))
            ):
                raise ValueError("Проверьте порядок и длительность этапов")
        if self.interval_seconds is None:
            if not self.duration_minutes:
                raise ValueError("Укажите хотя бы одну минуту")
        else:
            elapsed = sum(self.interval_seconds)
            if (
                self.status != "completed"
                or elapsed > 36000
                or self.duration_minutes != elapsed // 60
            ):
                raise ValueError("Длительность должна соответствовать выполненным этапам")
        return self

    client_request_id: UUID


class CardioSessionUpdate(BaseModel):
    activity_type: CardioActivityType | None = None
    duration_minutes: int | None = Field(default=None, ge=1, le=600)
    distance_km: Decimal | None = Field(
        default=None, gt=0, le=1000, max_digits=6, decimal_places=2, allow_inf_nan=False
    )
    average_heart_rate_bpm: int | None = Field(default=None, ge=30, le=250)
    heart_rate_zone: int | None = Field(default=None, ge=1, le=5)
    note: str | None = Field(default=None, max_length=500)
    scheduled_at: datetime | None = None
    status: CardioStatus | None = None

    @field_validator("note")
    @classmethod
    def normalize_note(cls, value: str | None) -> str | None:
        return CardioSessionFields.normalize_note(value)

    @model_validator(mode="after")
    def require_change(self) -> CardioSessionUpdate:
        if not self.model_fields_set:
            raise ValueError("Укажите хотя бы одно изменение")
        required_fields = {"activity_type", "duration_minutes", "scheduled_at", "status"}
        if any(
            field in self.model_fields_set and getattr(self, field) is None
            for field in required_fields
        ):
            raise ValueError("Обязательные поля cardio-записи не могут быть пустыми")
        return self


class CardioSessionResponse(BaseModel):
    interval_kinds: list[StageKind] | None = None
    interval_seconds: list[int] | None = None
    activity_type: CardioActivityType
    duration_minutes: int = Field(ge=0, le=600)
    distance_km: float | None = Field(default=None, gt=0, le=1000, allow_inf_nan=False)
    average_heart_rate_bpm: int | None = Field(default=None, ge=30, le=250)
    heart_rate_zone: int | None = Field(default=None, ge=1, le=5)
    note: str | None = Field(default=None, max_length=500)
    scheduled_at: datetime
    status: CardioStatus = "completed"
    id: int
    source: Literal["manual"]
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class CardioTemplate(BaseModel):
    model_config = {"extra": "forbid", "str_strip_whitespace": True}

    id: UUID
    name: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$")
    activity_type: Literal["running", "walking", "cycling", "stationary_bike", "elliptical"]
    rounds: int = Field(strict=True, ge=1, le=50)
    work: int = Field(strict=True, ge=1, le=3600)
    rest: int = Field(strict=True, ge=1, le=3600)
    warmup: int = Field(strict=True, ge=0, le=3600)
    cooldown: int = Field(strict=True, ge=0, le=3600)
    final_rest: bool = Field(strict=True)
    favorite: bool = Field(strict=True)

    @model_validator(mode="after")
    def check_limits(self) -> CardioTemplate:
        rests = self.rounds if self.final_rest else self.rounds - 1
        count = self.rounds + rests + bool(self.warmup) + bool(self.cooldown)
        seconds = self.rounds * self.work + rests * self.rest + self.warmup + self.cooldown
        if count > 100 or seconds > 36000:
            raise ValueError("Превышено число этапов или время занятия")
        return self


class CardioLibrary(BaseModel):
    model_config = {"extra": "forbid"}

    revision: int = Field(strict=True, ge=0, le=2147483646)
    templates: list[CardioTemplate] = Field(max_length=100)

    @model_validator(mode="after")
    def unique_templates(self) -> CardioLibrary:
        if len({item.id for item in self.templates}) != len(self.templates):
            raise ValueError("Шаблоны не должны повторяться")
        return self
