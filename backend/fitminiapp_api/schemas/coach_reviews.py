from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from fitminiapp_api.schemas.coach_crm import CoachTaskResponse


class CoachAccess(BaseModel):
    relationship_id: int = Field(gt=0)
    nutrition: bool


class CoachCheckInEvent(BaseModel):
    id: int
    user_id: int
    week_start: date
    week_end: date
    submitted_on: date
    status: Literal["completed", "skipped"]
    reviewed: bool


class CoachCheckInEvents(BaseModel):
    items: list[CoachCheckInEvent]


class CoachCheckInReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_id: int | None = Field(default=None, gt=0, le=2_147_483_647, strict=True)
    target_workout_exercise_id: int | None = Field(default=None, gt=0, le=2147483647, strict=True)
    target_exercise_id: int | None = Field(default=None, gt=0, le=2147483647, strict=True)
    save_note_only: bool = Field(default=False, strict=True)
    expected_relationship_id: int | None = Field(default=None, gt=0, strict=True)
    publish_to_relationship_id: int | None = Field(default=None, gt=0)
    response: str | None = Field(default=None, max_length=2000)
    expected_reviewed_at: datetime | None = None
    follow_up_title: str | None = Field(default=None, max_length=240)
    follow_up_due_at: datetime | None = None
    follow_up_timezone: str | None = Field(default=None, min_length=1, max_length=64)
    fold: int = Field(default=0, ge=0, le=1)

    @field_validator("follow_up_due_at", mode="before")
    @classmethod
    def require_local_datetime(cls, value: object) -> object:
        # Pydantic also accepts a bare date as midnight and numbers as Unix timestamps.
        if (
            value is not None
            and not isinstance(value, datetime)
            and (not isinstance(value, str) or ":" not in value)
        ):
            raise ValueError("Укажите дату и время задачи")
        return value

    @model_validator(mode="after")
    def validate_follow_up(self) -> CoachCheckInReviewRequest:
        values = (self.follow_up_title, self.follow_up_due_at, self.follow_up_timezone)
        if (self.target_workout_exercise_id or self.target_exercise_id) and not (
            self.target_workout_exercise_id
            and self.target_exercise_id
            and self.publish_to_relationship_id
            and self.client_id
            and self.follow_up_title
        ):
            raise ValueError("Выберите упражнение для задания клиенту")
        if self.save_note_only and (
            self.publish_to_relationship_id is not None
            or not self.client_id
            or not self.expected_relationship_id
            or "response" not in self.model_fields_set
            or any(value is not None for value in values)
        ):
            raise ValueError("Сохраните заметку отдельно от ответа и задачи")
        if any(value is not None for value in values) and not all(
            value is not None for value in values
        ):
            raise ValueError("Для задачи укажите название, срок и часовой пояс")
        if self.follow_up_title is not None and not self.follow_up_title.strip():
            raise ValueError("Укажите название задачи")
        if self.follow_up_due_at is not None and self.follow_up_due_at.tzinfo is not None:
            raise ValueError("Укажите местное время задачи без смещения")
        return self


class ClientFeedbackItem(BaseModel):
    coach_name: str | None = None
    week_start: date | None = None
    week_end: date | None = None
    relationship_id: int | None = None
    id: int
    response: str | None
    task_title: str | None
    due_at: datetime | None
    created_at: datetime
    completed_at: datetime | None


class CoachCheckInReviewItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    shared_feedback: ClientFeedbackItem | None = None
    relationship_id: int | None = None
    client_id: int = Field(gt=0)
    client_name: str = Field(min_length=1, max_length=128)
    check_in_id: int = Field(gt=0)
    week_start: date
    week_end: date
    submitted_on: date
    status: Literal["completed", "skipped"]
    training_load: int | None = Field(default=None, ge=1, le=5)
    recovery: int | None = Field(default=None, ge=1, le=5)
    hunger: int | None = Field(default=None, ge=1, le=5)
    adherence_difficulty: int | None = Field(default=None, ge=1, le=5)
    note: str | None = None
    summary: dict[str, object]
    review_status: Literal["pending", "reviewed"]
    review_response: str | None = None
    reviewed_at: datetime | None = None
    follow_up: CoachTaskResponse | None = None
    created_at: datetime


class PendingClientReviews(BaseModel):
    client_id: int = Field(gt=0)
    count: int = Field(gt=0)
    check_in_id: int = Field(gt=0)
    week_start: date


class CoachCheckInReviewListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[CoachCheckInReviewItem] = Field(default_factory=list, max_length=100)
    total: int = Field(ge=0)
    limit: int = Field(ge=1, le=100)
    offset: int = Field(ge=0)


__all__ = [
    "CoachCheckInReviewItem",
    "CoachCheckInReviewListResponse",
    "CoachCheckInReviewRequest",
]


class AssignmentTarget(BaseModel):
    id: int
    exercise_id: int
    title: str
    scheduled_date: date
    position: int
    workout_title: str


class AssignmentSource(BaseModel):
    workout_id: int
    workout_exercise_id: int
    set_id: int
    version: int
    title: str
    day: date
    set_number: int
    reps: int | None
    weight: float | None
    rir: str


class PreviousAssignment(BaseModel):
    id: int
    origin_id: int
    week_start: date
    week_end: date
    title: str
    due_at: datetime | None
    completed_at: datetime | None
    verified_at: datetime | None
    source: AssignmentSource | None


class VerifyAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client_id: int = Field(strict=True, gt=0, le=2147483647)
    relationship_id: int = Field(strict=True, gt=0, le=2147483647)
    feedback_id: int = Field(strict=True, gt=0, le=2147483647)
    due_at: datetime | None
    completed_at: datetime | None
    set_id: int | None
    set_version: int | None
