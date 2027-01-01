from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from fitminiapp_api.schemas.coach_reviews import PendingClientReviews

CoachAttentionKind = Literal[
    "workout_feedback",
    "weekly_check_in",
    "missed_workout",
    "skipped_workout",
    "inactive_week",
    "without_program",
    "program_ending_soon",
]
CoachAttentionSourceKind = Literal["workout", "weekly_check_in", "client", "program"]
CoachAttentionAction = Literal[
    "review_workout",
    "review_check_in",
    "assign_program",
    "review_program",
]


class CoachAttentionEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=1, max_length=48)
    value: str = Field(..., min_length=1, max_length=160)


class CoachAttentionClient(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int = Field(..., gt=0)
    name: str = Field(..., min_length=1, max_length=128)


class CoachAttentionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(
        ...,
        min_length=8,
        max_length=96,
        pattern=(
            r"^(?:workout_feedback|weekly_check_in|missed_workout|"
            r"skipped_workout|inactive_week|without_program|program_ending_soon):"
            r"[1-9][0-9]*:[1-9][0-9]*$"
        ),
    )
    kind: CoachAttentionKind
    client: CoachAttentionClient
    title: str = Field(..., min_length=1, max_length=120)
    reason: str = Field(..., min_length=1, max_length=240)
    source_kind: CoachAttentionSourceKind
    source_id: int = Field(..., gt=0)
    source_state: str = Field(..., min_length=1, max_length=48, pattern=r"^[a-z0-9_:-]+$")
    action: CoachAttentionAction
    destination: str = Field(
        ...,
        min_length=12,
        max_length=160,
        pattern=r"^/coach\?client_id=[1-9][0-9]*(?:&workout_id=[1-9][0-9]*|&focus=program|&focus=weekly_check_in&check_in_id=[1-9][0-9]*)?$",
    )
    created_at: datetime
    priority: Literal["urgent", "soon", "normal"] = "normal"
    age_days: int = Field(default=0, ge=0, le=3650)
    evidence: list[CoachAttentionEvidence] = Field(default_factory=list, max_length=4)


class CoachAttentionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pending_by_client: list[PendingClientReviews] = Field(default_factory=list)

    items: list[CoachAttentionItem] = Field(default_factory=list, max_length=100)
    total: int = Field(..., ge=0)
    generated_at: datetime


__all__ = [
    "CoachAttentionAction",
    "CoachAttentionClient",
    "CoachAttentionEvidence",
    "CoachAttentionItem",
    "CoachAttentionKind",
    "CoachAttentionResponse",
    "CoachAttentionSourceKind",
]
