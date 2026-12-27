from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from fitminiapp_api.schemas.data_quality import TrainingDataSufficiency
from fitminiapp_api.schemas.exercise_setup import ExerciseSetupMemoryResponse
from fitminiapp_api.schemas.program import (
    EquipmentIdentifier,
    ExerciseGuideMediaSource,
    ExercisePrescriptionPlan,
    PrescriptionGroupKind,
    PrescriptionRole,
    SessionRotationDay,
)
from fitminiapp_api.schemas.workout_rest import RestSessionResponse

RirValue = Literal["0", "1", "2", "3", "4+"]
SetKind = Literal["warmup", "working", "drop"]
RIR_DESCRIPTION = (
    "Optional repetitions-in-reserve category after the set; 4+ means many repetitions "
    "remained, not an exact value of four"
)
WorkoutAdaptationReason = Literal[
    "limited_time",
    "unavailable_equipment",
    "replace_exercise",
    "different_environment",
    "pain_or_injury",
]
WorkoutCompletionFeedback = Literal["easier_than_expected", "as_expected", "harder_than_expected"]
WorkoutPersonalRecordKind = Literal["max_load", "best_set_volume"]
MuscleContributionRole = Literal["primary", "secondary"]
MuscleWorkloadTrend = Literal["increased", "decreased", "unchanged", "no_comparable_data"]
ExerciseRepRange = Literal["1-5", "6-10", "11-15", "16+"]
ExerciseProgressionEventKind = Literal["confirm", "adjust", "reject"]
WORKOUT_COMPLETION_NOTE_MAX_LENGTH = 500


class ActivityHeatmapDay(BaseModel):
    date: date
    is_future: bool = False
    completed_workouts: int | None
    working_sets: int | None


class ActivityHeatmapResponse(BaseModel):
    timezone: str
    start_date: date
    end_date: date
    history_complete: bool
    undated_workouts: int
    days: list[ActivityHeatmapDay]


class WorkoutAdaptationRequest(BaseModel):
    reduce_volume: bool | None = Field(default=None, strict=True)
    remaining_only: bool | None = Field(default=None, strict=True)
    reason: WorkoutAdaptationReason
    time_budget_minutes: int | None = Field(default=None, ge=10, le=240)
    target_workout_exercise_id: int | None = Field(default=None, ge=1)
    replacement_exercise_id: int | None = Field(default=None, ge=1)
    available_equipment_ids: list[EquipmentIdentifier] | None = Field(
        default=None,
        max_length=9,
    )

    @model_validator(mode="after")
    def validate_reason_fields(self):
        if self.reduce_volume and self.reason not in {"limited_time", "different_environment"}:
            raise ValueError("Снижение объёма доступно при адаптации времени или условий")
        if self.remaining_only and self.reason != "replace_exercise":
            raise ValueError("Можно заменить только оставшиеся подходы выбранного упражнения")
        if self.available_equipment_ids is not None and len(
            set(self.available_equipment_ids)
        ) != len(self.available_equipment_ids):
            raise ValueError("Список доступного оборудования не должен содержать повторы")
        if self.reason == "limited_time" and self.time_budget_minutes is None:
            raise ValueError("Для ограничения по времени укажите бюджет в минутах")
        if self.reason == "unavailable_equipment" and (
            self.target_workout_exercise_id is None or self.available_equipment_ids is None
        ):
            raise ValueError("Выберите упражнение и доступное оборудование")
        if self.reason == "different_environment" and self.available_equipment_ids is None:
            raise ValueError("Укажите оборудование, доступное в новом месте")
        if self.reason == "replace_exercise" and (
            self.target_workout_exercise_id is None
            or self.replacement_exercise_id is None
            or self.available_equipment_ids is None
        ):
            raise ValueError("Выберите упражнение, замену и доступное оборудование")
        return self


class WorkoutAdaptationApplyRequest(WorkoutAdaptationRequest):
    preview_token: str = Field(min_length=64, max_length=64)


class WorkoutAdaptationExercise(BaseModel):
    workout_exercise_id: int | None = None
    exercise_id: int
    title: str
    equipment_ids: list[str]
    prescribed_sets: int
    prescribed_reps: str
    rest_seconds: int
    sort_order: int
    superset_group: int | None = None
    prescription: ExercisePrescriptionPlan | None = None
    priority: Literal["core", "priority", "accessory"]


class WorkoutAdaptationChange(BaseModel):
    kind: Literal["removed", "replaced", "reduced"]
    from_sets: int | None = Field(default=None, exclude_if=lambda value: value is None)
    to_sets: int | None = Field(default=None, exclude_if=lambda value: value is None)
    workout_exercise_id: int
    from_exercise_id: int
    from_title: str
    to_exercise_id: int | None = None
    to_title: str | None = None
    transfer: Literal["compatible_with_load_reset", "blocked"] | None = None
    load_reset_required: bool = False
    reason_keys: list[str] = Field(default_factory=list)


class WorkoutAdaptationPreviewResponse(BaseModel):
    status: Literal["preview", "no_changes", "safety_stop"]
    workout_id: int
    reason: WorkoutAdaptationReason
    ruleset_version: str
    original_estimated_minutes: int
    adapted_estimated_minutes: int
    time_budget_minutes: int | None = None
    changes: list[WorkoutAdaptationChange]
    original_exercises: list[WorkoutAdaptationExercise]
    adapted_exercises: list[WorkoutAdaptationExercise]
    warnings: list[str]
    message: str
    preview_token: str | None = None


class WorkoutAlternativeItem(BaseModel):
    exercise_id: int
    title: str
    aliases: list[str] = Field(default_factory=list)
    equipment_ids: list[str]
    score: int | None = None
    reason_keys: list[str] = Field(default_factory=list)
    media_thumbnail_url: str | None = None
    media_thumbnail_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)


WorkoutExecutionMode = Literal["bilateral", "per_side", "alternating"]
WorkoutSide = Literal["left", "right"]


class WorkoutSideFact(BaseModel):
    model_config = ConfigDict(extra="forbid")

    actual_reps: int | None = Field(default=None, ge=0, le=2147483647)
    actual_weight: Decimal | None = Field(
        default=None, ge=0, max_digits=10, decimal_places=2, allow_inf_nan=False
    )
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    reached_failure: bool | None = None
    is_completed: bool = False


class WorkoutSideFacts(BaseModel):
    model_config = ConfigDict(extra="forbid")

    left: WorkoutSideFact | None
    right: WorkoutSideFact | None


class WorkoutSideResult(BaseModel):
    actual_reps: int | None = None
    actual_weight: float | None = None
    rir: RirValue | None = None
    reached_failure: bool | None = None
    is_completed: bool


class WorkoutSideResults(BaseModel):
    left: WorkoutSideResult | None
    right: WorkoutSideResult | None


class WorkoutSetCreate(BaseModel):
    workout_exercise_id: int
    set_number: int
    actual_reps: int | None = None
    actual_weight: Decimal | None = Field(
        default=None, ge=0, max_digits=10, decimal_places=2, allow_inf_nan=False
    )
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = "working"
    reached_failure: bool | None = None
    is_completed: bool = True


class WorkoutSetPlannedTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    weight_kg: Decimal = Field(ge=0, max_digits=10, decimal_places=2, allow_inf_nan=False)
    reps: int = Field(ge=1, le=1_000, strict=True)
    confirmed: bool = Field(strict=True)

    @field_validator("confirmed")
    @classmethod
    def require_confirmation(cls, value: bool) -> bool:
        if not value:
            raise ValueError("Подтвердите изменение плана подхода")
        return value


class WorkoutSetUpdate(BaseModel):
    hold_seconds: int | None = Field(default=None, strict=True, ge=1, le=3600)
    actual_reps: int | None = Field(default=None, ge=0)
    actual_weight: Decimal | None = Field(
        default=None, ge=0, max_digits=10, decimal_places=2, allow_inf_nan=False
    )
    duration_minutes: int | None = Field(default=None, ge=1, le=600)
    distance_km: Decimal | None = Field(
        default=None, gt=0, le=1000, max_digits=7, decimal_places=2, allow_inf_nan=False
    )
    average_heart_rate_bpm: int | None = Field(default=None, ge=30, le=250)
    heart_rate_zone: int | None = Field(default=None, ge=1, le=5)
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = None
    reached_failure: bool | None = None
    is_completed: bool | Literal["sides-v1"] | None = None
    side_is_completed: bool | None = None
    execution_mode: WorkoutExecutionMode | None = None
    first_side: WorkoutSide | None = None
    sides: WorkoutSideFacts | None = None
    confirm_mode_change: bool = False
    planned_target: WorkoutSetPlannedTarget | None = None
    expected_version: int | None = Field(default=None, ge=1)
    mutation_id: str | None = Field(default=None, min_length=16, max_length=64)

    @model_validator(mode="after")
    def validate_offline_sync_fields(self):
        if (self.expected_version is None) != (self.mutation_id is None):
            raise ValueError("expected_version и mutation_id должны передаваться вместе")
        if "planned_target" in self.model_fields_set:
            if self.planned_target is None or self.expected_version is None:
                raise ValueError("Для изменения плана нужны подтверждение и версия подхода")
            if self.model_fields_set - {"planned_target", "expected_version", "mutation_id"}:
                raise ValueError("План подхода нельзя изменять вместе с результатами")
        uses_side_contract = (
            self.execution_mode in {"per_side", "alternating"} or self.confirm_mode_change
        )
        if uses_side_contract and (
            self.is_completed != "sides-v1" or self.side_is_completed is None
        ):
            raise ValueError("Для изменения сторон требуется версия контракта sides-v1")
        if self.is_completed == "sides-v1" and (
            not uses_side_contract or self.side_is_completed is None
        ):
            raise ValueError("Некорректный контракт изменения сторон")
        if self.is_completed != "sides-v1" and self.side_is_completed is not None:
            raise ValueError("Некорректный признак завершения сторон")
        return self


class LoggedSetItem(BaseModel):
    hold_seconds: int | None = None
    id: int
    set_number: int
    execution_mode: WorkoutExecutionMode | None = None
    first_side: WorkoutSide | None = None
    sides: WorkoutSideResults | None = None
    actual_reps: int | None = None
    actual_weight: float | None = None
    duration_minutes: int | None = None
    distance_km: float | None = None
    average_heart_rate_bpm: int | None = None
    heart_rate_zone: int | None = None
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = None
    reached_failure: bool | None = None
    is_completed: bool = True
    version: int = Field(default=1, ge=1)
    planned_role: PrescriptionRole | None = None
    planned_group_id: int | None = None
    planned_group_kind: PrescriptionGroupKind | None = None
    planned_position: int | None = None
    planned_round: int | None = None


class WorkoutSetResult(BaseModel):
    hold_seconds: int | None = None
    set_id: int
    set_number: int
    set_version: int
    execution_mode: WorkoutExecutionMode | None = None
    first_side: WorkoutSide | None = None
    sides: WorkoutSideResults | None = None
    is_completed: bool = True
    actual_weight: float | None = None
    actual_reps: int | None = None


class WorkoutSetPastResult(WorkoutSetResult):
    workout_id: int
    workout_exercise_id: int
    completed_at: datetime
    performed_on: date


class WorkoutSetHistoryItem(BaseModel):
    set_id: int
    set_number: int
    set_version: int
    workout_exercise_id: int
    exercise_id: int
    source_template_exercise_id: int | None
    source_assignment_slot_id: str | None = None
    previous_today: WorkoutSetResult | None = None
    previous_workout: WorkoutSetPastResult | None = None
    history_status: Literal[
        "matched", "no_previous_workout", "no_matching_set", "identity_unproven"
    ]


class WorkoutSetHistoryResponse(BaseModel):
    workout_id: int
    user_program_id: int
    program_revision_number: int
    sets: list[WorkoutSetHistoryItem]


class ProgressionSessionEvidence(BaseModel):
    workout_id: int
    scheduled_date: date
    working_set_count: int = Field(ge=0)
    load: float | None = Field(default=None, ge=0)
    load_unit: Literal["kg", "lb"]
    reps_min: int | None = Field(default=None, ge=0)
    reps_max: int | None = Field(default=None, ge=0)
    rir_recorded_set_count: int = Field(ge=0)
    rir_values: list[RirValue]
    reached_failure: bool
    completion_feedback: WorkoutCompletionFeedback | None = None


class ProgressionEvidence(BaseModel):
    week_type: Literal["light", "medium", "heavy"] | None = None
    target_reps_min: int | None = Field(default=None, ge=1)
    target_reps_max: int | None = Field(default=None, ge=1)
    prescribed_sets: int = Field(ge=1)
    comparable_session_count: int = Field(ge=0)
    required_session_count: int = Field(ge=2)
    working_set_count: int = Field(ge=0)
    rir_recorded_set_count: int = Field(ge=0)
    reason_keys: list[str]
    sessions: list[ProgressionSessionEvidence]


class ProgressionSideWeights(BaseModel):
    left: float = Field(ge=0)
    right: float = Field(ge=0)


class ProgressionTargetSetUpdate(BaseModel):
    set_id: int = Field(ge=1)
    set_number: int = Field(ge=1)
    planned_role: PrescriptionRole | None = None
    current_weight: float | None = Field(default=None, ge=0)
    set_version: int = Field(ge=1)
    relative_to_top: float | None = Field(default=None, gt=0, le=1)
    proposed_weight: float | None = Field(default=None, ge=0)
    proposed_side_weights: ProgressionSideWeights | None = Field(
        default=None, exclude_if=lambda v: v is None
    )


class ProgressionProposal(BaseModel):
    proposal_id: str = Field(min_length=64, max_length=64)
    rule_id: str = Field(min_length=64, max_length=64)
    rule_kind: Literal[
        "legacy_progression_guidance",
        "fixed_prescription",
        "double_progression",
        "linear_load",
        "percentage_training_max",
        "rir_rpe",
        "amrap_success_failure",
        "deload",
    ]
    rule_snapshot: dict[str, object]
    target_program_id: int = Field(ge=1)
    target_revision_number: int = Field(ge=0)
    target_exercise_id: int = Field(ge=1)
    target_workout_id: int = Field(ge=1)
    current_weight: float | None = Field(default=None, ge=0)
    proposed_weight: float | None = Field(default=None, ge=0)
    side_execution_mode: Literal["per_side", "alternating"] | None = Field(
        default=None, exclude_if=lambda v: v is None
    )
    proposed_side_weights: ProgressionSideWeights | None = Field(
        default=None, exclude_if=lambda v: v is None
    )
    deload_volume_percent: int | None = Field(default=None, ge=0, le=100)
    deload_intensity_percent: int | None = Field(default=None, ge=0, le=100)
    proposed_action: Literal["set_load", "hold", "reset_recommended", "deload"]
    target_set_updates: list[ProgressionTargetSetUpdate] = Field(default_factory=list)
    source_evidence_ids: list[str]
    comparable_session_count: int = Field(ge=0)
    reason_codes: list[str]
    eligibility_status: Literal["eligible", "no_change", "review"]
    requires_confirmation: Literal[True] = True


class ProgressionProposalReviewRequest(BaseModel):
    decision: Literal["confirm", "reject", "adjust", "discuss"]
    workout_id: int = Field(ge=1)
    exercise_id: int = Field(ge=1)
    expected_revision_number: int = Field(ge=0)
    adjusted_weight: float | None = Field(default=None, gt=0, le=100_000)
    expected_set_versions: dict[int, int] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_adjustment(self):
        if (self.decision == "adjust") != (self.adjusted_weight is not None):
            raise ValueError("An adjusted weight is required only for an adjusted decision")
        return self


class ProgressionProposalReviewResponse(BaseModel):
    proposal_id: str
    decision: Literal["confirm", "reject", "adjust", "discuss"]
    applied_set_ids: list[int]
    current_revision_number: int = Field(ge=0)


class SideProgressionGuidance(BaseModel):
    ruleset_version: Literal["progression-guidance-v2", "progression-guidance-v3"]
    outcome: Literal["consider_progressing", "hold", "review", "consider_reducing"]
    message: str
    detail: str
    suggested_increment: float | None = None
    suggested_weight: float | None = Field(default=None, ge=0)
    load_unit: Literal["kg", "lb"]
    evidence: ProgressionEvidence


class SideProgressionPair(BaseModel):
    execution_mode: Literal["per_side", "alternating"]
    left: SideProgressionGuidance
    right: SideProgressionGuidance


class PersonalProgressionSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: Literal["double_progression", "linear_load"]
    minimum: int = Field(strict=True, ge=1, le=1000)
    maximum: int = Field(strict=True, ge=1, le=1000)
    sets: int = Field(strict=True, ge=1, le=100)
    step: float = Field(strict=True, gt=0, le=100, allow_inf_nan=False, multiple_of=0.01)

    @model_validator(mode="after")
    def check_range(self) -> PersonalProgressionSettings:
        if self.minimum > self.maximum:
            raise ValueError("Проверьте диапазон повторов")
        return self


class ProgressionGuidance(BaseModel):
    ruleset_version: Literal["progression-guidance-v2", "progression-guidance-v3"]
    outcome: Literal["consider_progressing", "hold", "review", "consider_reducing"]
    message: str
    detail: str
    suggested_increment: float | None = None
    suggested_weight: float | None = Field(default=None, ge=0)
    load_unit: Literal["kg", "lb"]
    evidence: ProgressionEvidence
    proposal: ProgressionProposal | None = None
    side_guidance: SideProgressionPair | None = Field(default=None, exclude_if=lambda v: v is None)


class ProgramProgressionProposalExercise(BaseModel):
    exercise_id: int = Field(ge=1)
    exercise_title: str
    guidance: ProgressionGuidance


class ProgramProgressionProposalList(BaseModel):
    target_program_id: int = Field(ge=1)
    target_revision_number: int = Field(ge=0)
    target_workout_id: int = Field(ge=1)
    scheduled_date: date
    exercises: list[ProgramProgressionProposalExercise]


class WorkoutExerciseItem(BaseModel):
    id: int
    exercise_id: int
    exercise_title: str
    metric_type: Literal["strength", "cardio"]
    sort_order: int
    prescribed_sets: int
    prescribed_reps: str
    prescribed_duration_minutes: int | None = None
    rest_seconds: int
    notes: str | None = None
    setup_memory: ExerciseSetupMemoryResponse | None = None
    superset_group: int | None = None
    superset_order: int | None = None
    prescription: ExercisePrescriptionPlan | None = None
    source_template_exercise_id: int | None = None
    source_assignment_slot_id: str | None = None
    source_weekly_prescription_id: int | None = None
    group_id: int | None = None
    group_kind: PrescriptionGroupKind | None = None
    group_order: int | None = None
    has_guide: bool = False
    media_state: Literal["approved_animated", "approved_static", "blocked"] | None = None
    media_thumbnail_url: str | None = None
    media_thumbnail_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)
    media_preferred_mode: Literal["static", "animation"] | None = None
    media_animation_url: str | None = None
    media_video_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)
    progression_guidance: ProgressionGuidance | None = None
    sets: list[LoggedSetItem]


class WorkoutCompletionExercise(BaseModel):
    workout_exercise_id: int
    exercise_id: int
    exercise_title: str
    metric_type: Literal["strength", "cardio"]
    completed_sets: int
    reps_total: int | None = None
    reps_recorded_sets: int
    max_load_kg: float | None = None
    load_recorded_sets: int
    duration_minutes: int | None = None
    distance_km: float | None = None
    average_heart_rate_bpm: int | None = None
    heart_rate_zone: int | None = None


class WorkoutPersonalRecord(BaseModel):
    exercise_id: int
    exercise_title: str
    kinds: list[WorkoutPersonalRecordKind]
    max_load_kg: float | None = None
    best_set_volume_kg: float | None = None


class WorkoutCompletionNextWorkout(BaseModel):
    id: int
    scheduled_date: date
    scheduled_time: time | None = None
    title: str


class WorkoutCompletionSummary(BaseModel):
    duration_seconds: int | None = Field(default=None, ge=0)
    performed_exercises: int = Field(ge=0)
    completed_sets: int = Field(ge=0)
    total_sets: int = Field(ge=0)
    reps_total: int | None = Field(default=None, ge=0)
    reps_recorded_sets: int = Field(ge=0)
    load_recorded_sets: int = Field(ge=0)
    exercises: list[WorkoutCompletionExercise]
    personal_records: list[WorkoutPersonalRecord]
    next_workout: WorkoutCompletionNextWorkout | None = None
    feedback: WorkoutCompletionFeedback | None = None
    note: str | None = None


class WorkoutTodayResponse(BaseModel):
    assigned_by_coach: bool | None = None
    id: int
    scheduled_date: date
    scheduled_time: time | None = None
    title: str
    status: str
    day_number: int
    week_number: int = 1
    source_cycle_week: int | None = None
    cycle_iteration: int | None = None
    week_type: Literal["light", "medium", "heavy"] | None = None
    week_type_known: bool | None = None
    plan_revision_number: int | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    exercises: list[WorkoutExerciseItem]
    completion_summary: WorkoutCompletionSummary | None = None


class SessionRotationStateResponse(BaseModel):
    mode: Literal["calendar", "rotation"]
    status: Literal[
        "disabled", "ready", "in_progress", "cancelled", "expired", "review_required", "empty"
    ]
    program_id: int | None = None
    revision_number: int | None = None
    cursor: str | None = None
    current: SessionRotationDay | None = None
    next: SessionRotationDay | None = None
    days: list[SessionRotationDay] = Field(default_factory=list)
    program_end_date: date | None = None
    duration_weeks: int | None = None
    default_plan_week: int | None = None
    days_since_last_completion: int | None = None
    min_extension_weeks: int | None = None
    can_extend: bool = True
    undo_skip_workout_id: int | None = None


class SessionRotationActionRequest(BaseModel):
    expected_cursor: str = Field(min_length=64, max_length=64)
    expected_day_number: int = Field(ge=1)
    mutation_id: str = Field(min_length=16, max_length=64)
    plan_week_number: int | None = Field(default=None, ge=1)
    out_of_order: bool = False


class SessionRotationTransitionRequest(BaseModel):
    expected_cursor: str = Field(min_length=64, max_length=64)
    workout_id: int = Field(ge=1)
    mutation_id: str = Field(min_length=16, max_length=64)


class SessionRotationPlanExercise(BaseModel):
    title: str
    prescribed_sets: int | None = None
    prescribed_reps: str | None = None


class SessionRotationPlanResponse(BaseModel):
    title: str
    week_number: int
    exercises: list[SessionRotationPlanExercise]


class WorkoutAdaptationApplyResponse(BaseModel):
    adaptation_id: int
    applied_at: datetime
    workout: WorkoutTodayResponse


class WarmupProposalRow(BaseModel):
    weight_kg: Decimal = Field(gt=0, le=1000, max_digits=6, decimal_places=2, allow_inf_nan=False)
    reps: int = Field(ge=1, le=30)


class WarmupProposalRowResponse(BaseModel):
    weight_kg: float
    reps: int


class WarmupProposalPreviewRequest(BaseModel):
    target_set_id: int = Field(ge=1)
    working_weight_kg: Decimal = Field(
        gt=0, le=1000, max_digits=6, decimal_places=2, allow_inf_nan=False
    )


class WarmupProposalPreviewResponse(BaseModel):
    status: Literal["proposal", "unavailable"]
    workout_id: int
    workout_exercise_id: int
    ruleset_version: str
    working_weight_kg: float
    rows: list[WarmupProposalRowResponse]
    max_rows: int = Field(ge=1)
    state_token: str | None = Field(default=None, min_length=64, max_length=64)
    proposal_token: str | None = Field(default=None, min_length=64, max_length=64)
    message: str


class WarmupProposalApplyRequest(WarmupProposalPreviewRequest):
    rows: list[WarmupProposalRow] = Field(min_length=1, max_length=5)
    state_token: str = Field(min_length=64, max_length=64)
    proposal_token: str = Field(min_length=64, max_length=64)
    mutation_id: str = Field(min_length=16, max_length=64)


class WarmupProposalApplyResponse(BaseModel):
    workout_id: int
    workout_exercise_id: int
    ruleset_version: str
    idempotent: bool
    materialized_set_ids: list[int]
    workout: WorkoutTodayResponse


class WorkoutStatusResponse(BaseModel):
    hold_seconds: int | None = None
    id: int
    set_number: int
    execution_mode: WorkoutExecutionMode | None = None
    first_side: WorkoutSide | None = None
    sides: WorkoutSideResults | None = None
    actual_reps: int | None = None
    actual_weight: float | None = None
    duration_minutes: int | None = None
    distance_km: float | None = None
    average_heart_rate_bpm: int | None = None
    heart_rate_zone: int | None = None
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = None
    reached_failure: bool | None = None
    is_completed: bool
    version: int = Field(ge=1)
    planned_role: PrescriptionRole | None = None
    planned_group_id: int | None = None
    planned_group_kind: PrescriptionGroupKind | None = None
    planned_position: int | None = None
    planned_round: int | None = None


class WorkoutScheduleItem(BaseModel):
    id: int
    scheduled_date: date
    scheduled_time: time | None = None
    title: str
    status: str
    day_number: int
    week_number: int = 1


WorkoutRecoveryAction = Literal["move", "skip"]


class WorkoutRecoveryRequest(BaseModel):
    action: WorkoutRecoveryAction
    expected_scheduled_date: date
    expected_scheduled_time: time | None = None
    scheduled_date: date | None = None
    scheduled_time: time | None = None

    @model_validator(mode="after")
    def validate_action_fields(self):
        if self.action == "move" and self.scheduled_date is None:
            raise ValueError("Для переноса укажите новую дату")
        if self.action == "skip" and (
            self.scheduled_date is not None or self.scheduled_time is not None
        ):
            raise ValueError("Для пропуска новая дата не нужна")
        return self


class WorkoutRecoveryApplyRequest(WorkoutRecoveryRequest):
    preview_token: str = Field(min_length=64, max_length=64)


class WorkoutRecoveryChange(BaseModel):
    kind: Literal["moved", "skipped"]
    from_scheduled_date: date
    from_scheduled_time: time | None = None
    to_scheduled_date: date | None = None
    to_scheduled_time: time | None = None


class WorkoutRecoveryStateResponse(BaseModel):
    status: Literal["clear", "missed", "paused", "no_active_program"]
    missed_workouts: list[WorkoutScheduleItem]
    next_workout: WorkoutScheduleItem | None = None
    paused_program_id: int | None = None
    paused_program_title: str | None = None


class WorkoutRecoveryPreviewResponse(BaseModel):
    status: Literal["preview", "no_changes"]
    workout: WorkoutScheduleItem
    action: WorkoutRecoveryAction
    ruleset_version: str
    changes: list[WorkoutRecoveryChange]
    remaining_workouts: list[WorkoutScheduleItem]
    warnings: list[str]
    message: str
    preview_token: str | None = None


class WorkoutRecoveryApplyResponse(BaseModel):
    applied_at: datetime
    workout: WorkoutScheduleItem
    remaining_workouts: list[WorkoutScheduleItem]
    next_workout: WorkoutScheduleItem | None = None


class WorkoutRescheduleRequest(BaseModel):
    scheduled_date: date
    scheduled_time: time | None = None


class WorkoutScheduleSwapRequest(BaseModel):
    other_workout_id: int = Field(gt=0)


class WorkoutScheduleSwapApplyRequest(WorkoutScheduleSwapRequest):
    preview_token: str = Field(min_length=64, max_length=64)


class WorkoutScheduleSwapPreviewResponse(BaseModel):
    ruleset_version: str
    before: list[WorkoutScheduleItem]
    after: list[WorkoutScheduleItem]
    warnings: list[str]
    preview_token: str


class WorkoutScheduleSwapApplyResponse(BaseModel):
    workouts: list[WorkoutScheduleItem]
    revision_number: int


class WorkoutFinishRequest(BaseModel):
    confirm_incomplete: bool = False


class WorkoutCompletionFeedbackUpdate(BaseModel):
    feedback: WorkoutCompletionFeedback | None = None
    note: str | None = Field(default=None, max_length=WORKOUT_COMPLETION_NOTE_MAX_LENGTH)

    @field_validator("note")
    @classmethod
    def normalize_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.replace("\r\n", "\n").replace("\r", "\n").strip()
        if not normalized:
            return None
        if any(ord(character) < 32 and character not in {"\n", "\t"} for character in normalized):
            raise ValueError("Заметка содержит недопустимые управляющие символы")
        return normalized


class WorkoutRestHistoryItem(BaseModel):
    source_set_id: int
    planned_seconds: int = Field(ge=1)
    adjusted_seconds: int = Field(ge=1)
    measured_seconds: int | None = Field(default=None, ge=0)
    delta_seconds: int | None = None
    status: Literal["running", "completed", "skipped", "interrupted", "unknown"]
    source: str | None = None
    quality: str


class WorkoutHistoryItem(BaseModel):
    id: int
    is_imported: bool = False
    scheduled_date: date
    scheduled_time: time | None = None
    title: str
    status: str
    started_at: datetime | None = None
    completed_at: datetime | None = None
    completed_sets: int
    volume_kg: float
    volume_incomplete: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    completion_feedback: WorkoutCompletionFeedback | None = None
    completion_note: str | None = None
    exercises: list[WorkoutHistoryExerciseItem]
    adaptations: list[WorkoutAdaptationHistoryItem]
    rest_sessions: list[RestSessionResponse] = Field(default_factory=list)


class WorkoutHistorySideSet(BaseModel):
    set_number: int
    execution_mode: Literal["per_side", "alternating"]
    first_side: WorkoutSide | None = None
    is_completed: bool
    sides: WorkoutSideResults


class WorkoutHistoryExerciseItem(BaseModel):
    workout_exercise_id: int
    exercise_id: int
    title: str
    prescribed_sets: int | None
    prescribed_reps: str | None
    sort_order: int
    side_sets: list[WorkoutHistorySideSet] = Field(
        default_factory=list, exclude_if=lambda value: not value
    )


class WorkoutAdaptationHistoryItem(BaseModel):
    id: int
    reason: Literal[
        "limited_time",
        "unavailable_equipment",
        "replace_exercise",
        "different_environment",
    ]
    ruleset_version: str
    applied_at: datetime
    changes: list[WorkoutAdaptationChange]


class WorkoutHistorySummary(BaseModel):
    workouts_completed: int
    completed_sets: int
    volume_kg: float
    volume_incomplete: bool | None = Field(default=None, exclude_if=lambda value: value is None)


class ProgressWeightPoint(BaseModel):
    measured_on: date
    weight_kg: float


class ProgressVolumePoint(BaseModel):
    week_start: date
    completed_workouts: int
    volume_kg: float
    volume_incomplete: bool | None = Field(default=None, exclude_if=lambda value: value is None)


class ExerciseProgressItem(BaseModel):
    exercise_id: int
    exercise_title: str
    max_weight_kg: float | None = None
    best_set_volume_kg: float
    last_performed_on: date


class WorkoutProgressResponse(BaseModel):
    workouts_total: int
    workouts_completed: int
    workouts_skipped: int
    workouts_missed: int
    adherence_percent: float
    current_streak: int
    weight_change_kg: float | None = None
    weights: list[ProgressWeightPoint]
    weekly_volume: list[ProgressVolumePoint]
    personal_records: list[ExerciseProgressItem]


class TrainingAnalyticsSet(BaseModel):
    model_config = ConfigDict(extra="allow")

    set_number: int
    reps: int | None = None
    external_load_kg: float | None = None
    external_load_volume_kg: float | None = None
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = None
    reached_failure: bool | None = None
    execution_mode: WorkoutExecutionMode | None = Field(
        default=None, exclude_if=lambda v: v is None
    )
    first_side: WorkoutSide | None = Field(default=None, exclude_if=lambda v: v is None)
    sides: WorkoutSideResults | None = Field(default=None, exclude_if=lambda v: v is None)


class ExerciseTrainingSession(BaseModel):
    workout_id: int
    workout_exercise_id: int
    performed_on: date
    completed_set_count: int
    reps_total: int | None = None
    reps_recorded_sets: int
    max_external_load_kg: float | None = None
    external_load_volume_kg: float | None = None
    volume_recorded_sets: int
    sets: list[TrainingAnalyticsSet]


class ExerciseTrainingProgression(BaseModel):
    exercise_id: int
    exercise_title: str
    uses_bodyweight_equipment: bool
    performed_session_count: int
    completed_set_count: int
    first_performed_on: date
    last_performed_on: date
    reps_total: int | None = None
    reps_recorded_sets: int
    max_external_load_kg: float | None = None
    best_set_volume_kg: float | None = None
    external_load_volume_kg: float | None = None
    volume_recorded_sets: int
    history_truncated: bool
    sessions: list[ExerciseTrainingSession]


class WeekTypeTrainingAnalyticsResponse(BaseModel):
    week_type: Literal["light", "medium", "heavy"]
    period_start: date
    period_end: date
    exercise_history_limit: int = Field(ge=1, le=100)
    completed_workout_count: int = Field(ge=0)
    completed_set_count: int = Field(ge=0)
    external_load_volume_kg: float | None = None
    volume_recorded_sets: int = Field(ge=0)
    untyped_workout_count: int = Field(ge=0)
    unknown_type_workout_count: int = Field(ge=0)
    exercises: list[ExerciseTrainingProgression]


class ExerciseHistoryWorkout(BaseModel):
    workout_id: int = Field(ge=1)
    workout_title: str
    performed_on: date
    completed_at: datetime | None = None


class ExerciseHistorySet(BaseModel):
    set_number: int = Field(ge=1)
    reps: int | None = Field(default=None, ge=0)
    load_kg: float | None = Field(default=None, ge=0)
    volume_kg: float | None = Field(default=None, ge=0)
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = None
    planned_role: PrescriptionRole | None = None
    analytics_bucket: Literal["working", "preparation", "intensifier", "unknown"]
    pr_eligible: bool
    execution_mode: WorkoutExecutionMode | None = Field(
        default=None, exclude_if=lambda v: v is None
    )
    first_side: WorkoutSide | None = Field(default=None, exclude_if=lambda v: v is None)
    sides: WorkoutSideResults | None = Field(default=None, exclude_if=lambda v: v is None)
    is_completed: bool | None = Field(default=None, exclude_if=lambda v: v is None)


class ExerciseHistorySession(BaseModel):
    workout: ExerciseHistoryWorkout
    workout_exercise_id: int = Field(ge=1)
    prescribed_reps: str | None
    completed_set_count: int = Field(ge=0)
    authoritative_set_count: int = Field(ge=0)
    reps_total: int | None = Field(default=None, ge=0)
    max_authoritative_load_kg: float | None = Field(default=None, ge=0)
    best_set_volume_kg: float | None = Field(default=None, ge=0)
    estimated_1rm_kg: float | None = Field(default=None, ge=0)
    sets: list[ExerciseHistorySet]


class ExerciseHistoryMetric(BaseModel):
    value_kg: float = Field(gt=0)
    workout: ExerciseHistoryWorkout
    reps: int | None = Field(default=None, ge=0)


class ExerciseRepPR(BaseModel):
    range_key: ExerciseRepRange
    range_label: str
    min_reps: int = Field(ge=1)
    max_reps: int | None = Field(default=None, ge=1)
    best_reps: int = Field(ge=1)
    best_reps_workout: ExerciseHistoryWorkout
    best_load_kg: float | None = Field(default=None, gt=0)
    best_load_workout: ExerciseHistoryWorkout | None = None


class ExerciseEstimated1RM(BaseModel):
    kind: Literal["estimated"] = "estimated"
    formula: Literal["brzycki"] = "brzycki"
    value_kg: float = Field(gt=0)
    workout: ExerciseHistoryWorkout
    reps: int = Field(ge=1, le=10)
    load_kg: float = Field(gt=0)


class ExerciseProgressionPoint(BaseModel):
    performed_on: date
    workout_id: int = Field(ge=1)
    max_reps: int | None = Field(default=None, ge=0)
    max_authoritative_load_kg: float | None = Field(default=None, ge=0)
    estimated_1rm_kg: float | None = Field(default=None, ge=0)
    authoritative_set_count: int = Field(ge=0)


class ExerciseSideRecordContext(BaseModel):
    program_id: int | None
    revision_number: int | None
    day_number: int | None
    source_template_exercise_id: int | None
    week_type: Literal["light", "medium", "heavy"] | None
    planned_role: PrescriptionRole | None
    planned_position: int | None
    verified: bool


class ExerciseSideRecord(BaseModel):
    execution_mode: Literal["per_side", "alternating"]
    side: WorkoutSide
    context: ExerciseSideRecordContext
    best_authoritative_load: ExerciseHistoryMetric | None
    estimated_1rm_kg: float | None
    rep_prs: list[ExerciseRepPR]
    progression: list[ExerciseProgressionPoint]


class ExerciseProgressionEvent(BaseModel):
    event_id: int = Field(ge=1)
    event_kind: ExerciseProgressionEventKind
    proposal_id: str
    target_workout_id: int | None = Field(default=None, ge=1)
    exercise_id: int = Field(ge=1)
    rule_id: str | None = None
    rule_kind: str | None = None
    rule_snapshot: dict[str, object] = Field(default_factory=dict)
    source_evidence_ids: list[str] = Field(default_factory=list)
    reason_codes: list[str] = Field(default_factory=list)
    proposed_weight_kg: float | None = Field(default=None, ge=0)
    adjusted_weight_kg: float | None = Field(default=None, ge=0)
    result: dict[str, object] | None = None
    created_at: datetime


class ExerciseHistoryWindow(BaseModel):
    days: Literal[7, 30, 90]
    period_start: date
    period_end: date
    performed_session_count: int = Field(ge=0)
    completed_set_count: int = Field(ge=0)
    authoritative_set_count: int = Field(ge=0)
    reps_total: int | None = Field(default=None, ge=0)
    best_authoritative_load_kg: float | None = Field(default=None, ge=0)
    estimated_1rm_kg: float | None = Field(default=None, ge=0)


class ExerciseHistoryResponse(BaseModel):
    exercise_id: int = Field(ge=1)
    exercise_title: str
    metric_type: str
    load_unit: Literal["kg"] | None = None
    last_performed: ExerciseHistoryWorkout | None = None
    best_authoritative_load: ExerciseHistoryMetric | None = None
    estimated_1rm: ExerciseEstimated1RM | None = None
    rep_prs: list[ExerciseRepPR]
    side_records: list[ExerciseSideRecord] = Field(default_factory=list)
    windows: list[ExerciseHistoryWindow]
    recent_sessions: list[ExerciseHistorySession]
    progression: list[ExerciseProgressionPoint]
    progression_events: list[ExerciseProgressionEvent]
    history_truncated: bool


class RirDistributionBucket(BaseModel):
    value: RirValue
    completed_set_count: int


class RirTrainingAnalytics(BaseModel):
    completed_set_count: int
    recorded_set_count: int
    missing_set_count: int
    mixed_side_set_count: int = 0
    distribution: list[RirDistributionBucket]


class MuscleSetExposure(BaseModel):
    muscle_id: str
    muscle_name: str
    completed_set_count: int


class MuscleWorkloadPeriod(BaseModel):
    completed_set_count: int
    primary_completed_set_count: int
    secondary_completed_set_count: int
    completed_session_count: int
    frequency_per_week: float


class MuscleWorkloadExercise(BaseModel):
    exercise_id: int
    exercise_title: str
    contribution_roles: list[MuscleContributionRole]
    completed_set_count: int
    performed_session_count: int
    history_truncated: bool
    sessions: list[ExerciseTrainingSession]


class MuscleWorkloadItem(BaseModel):
    muscle_id: str
    muscle_name: str
    current: MuscleWorkloadPeriod | None
    previous: MuscleWorkloadPeriod | None
    completed_set_count_change: int | None = None
    frequency_per_week_change: float | None = None
    trend: MuscleWorkloadTrend
    contributing_exercises: list[MuscleWorkloadExercise]


class TrainingAnalyticsResponse(BaseModel):
    period_days: int
    period_start: date
    period_end: date
    previous_period_start: date
    previous_period_end: date
    exercise_history_limit: int
    completed_set_count: int
    completed_workout_count: int
    frequency_per_week: float
    previous_completed_workout_count: int
    previous_frequency_per_week: float
    reps_total: int | None = None
    reps_recorded_sets: int
    external_load_volume_kg: float | None = None
    volume_recorded_sets: int
    exercises: list[ExerciseTrainingProgression]
    rir: RirTrainingAnalytics
    primary_muscle_exposure: list[MuscleSetExposure]
    secondary_muscle_exposure: list[MuscleSetExposure]
    muscle_group_workload: list[MuscleWorkloadItem]
    completed_sets_without_muscle_metadata: int
    data_sufficiency: TrainingDataSufficiency


class WorkoutTimelineSet(BaseModel):
    hold_seconds: int | None = None
    model_config = ConfigDict(extra="allow")

    set_number: int
    actual_reps: int | None = None
    actual_weight: float | None = None
    rir: RirValue | None = Field(default=None, description=RIR_DESCRIPTION)
    set_kind: SetKind | None = None
    reached_failure: bool | None = None
    is_completed: bool
    execution_mode: WorkoutExecutionMode | None = Field(
        default=None, exclude_if=lambda v: v is None
    )
    first_side: WorkoutSide | None = Field(default=None, exclude_if=lambda v: v is None)
    sides: WorkoutSideResults | None = Field(default=None, exclude_if=lambda v: v is None)


class WorkoutTimelineExercise(BaseModel):
    workout_exercise_id: int
    exercise_id: int
    exercise_title: str
    notes: str | None = None
    superset_group: int | None = None
    superset_order: int | None = None
    sets: list[WorkoutTimelineSet]


class WorkoutTimelineItem(BaseModel):
    id: int
    scheduled_date: date
    scheduled_time: time | None = None
    title: str
    status: str
    completed_at: datetime | None = None
    completed_sets: int
    volume_kg: float
    volume_incomplete: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    completion_feedback: WorkoutCompletionFeedback | None = None
    completion_note: str | None = None
    exercises: list[WorkoutTimelineExercise]


class BodyMeasurementCustomValueSave(BaseModel):
    definition_id: int = Field(ge=1)
    value: Decimal | None = Field(
        default=None, gt=0, le=300, max_digits=5, decimal_places=2, allow_inf_nan=False
    )


class BodyMeasurementDefinitionCreate(BaseModel):
    label: str = Field(min_length=1, max_length=64)

    @field_validator("label")
    @classmethod
    def normalize_label(cls, value: str) -> str:
        normalized = " ".join(value.strip().split())
        if not normalized:
            raise ValueError("Название показателя не может быть пустым")
        return normalized


class BodyMeasurementDefinitionUpdate(BodyMeasurementDefinitionCreate):
    pass


class BodyMeasurementDefinitionResponse(BaseModel):
    id: int
    label: str
    unit: Literal["cm"] = "cm"
    archived: bool
    created_at: datetime
    updated_at: datetime


class BodyMeasurementCustomValueResponse(BaseModel):
    definition_id: int
    label: str
    unit: Literal["cm"] = "cm"
    value: float
    archived: bool = False


class WeightGuard(BaseModel):
    owner_id: int = Field(gt=0)
    previous_kg: Decimal | None = Field(allow_inf_nan=False)


class BodyMeasurementSave(BaseModel):
    weight_guard: WeightGuard | None = None
    measured_on: date | None = None
    weight_kg: Decimal | None = Field(
        default=None, ge=20, le=350, max_digits=5, decimal_places=2, allow_inf_nan=False
    )
    chest_cm: Decimal | None = Field(
        default=None, gt=0, le=300, max_digits=5, decimal_places=2, allow_inf_nan=False
    )
    waist_cm: Decimal | None = Field(
        default=None, gt=0, le=300, max_digits=5, decimal_places=2, allow_inf_nan=False
    )
    hips_cm: Decimal | None = Field(
        default=None, gt=0, le=300, max_digits=5, decimal_places=2, allow_inf_nan=False
    )
    biceps_cm: Decimal | None = Field(
        default=None, gt=0, le=150, max_digits=5, decimal_places=2, allow_inf_nan=False
    )
    thigh_cm: Decimal | None = Field(
        default=None, gt=0, le=200, max_digits=5, decimal_places=2, allow_inf_nan=False
    )
    note: str | None = Field(default=None, max_length=500)
    custom_values: list[BodyMeasurementCustomValueSave] = Field(default_factory=list, max_length=32)


class BodyMeasurementResponse(BaseModel):
    id: int
    measured_on: date
    weight_kg: float | None = None
    chest_cm: float | None = None
    waist_cm: float | None = None
    hips_cm: float | None = None
    biceps_cm: float | None = None
    thigh_cm: float | None = None
    note: str | None = None
    created_at: datetime | None = None
    custom_values: list[BodyMeasurementCustomValueResponse] = Field(default_factory=list)
