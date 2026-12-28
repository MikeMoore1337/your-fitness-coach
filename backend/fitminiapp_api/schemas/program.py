from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import UUID4, BaseModel, ConfigDict, Field, field_validator, model_validator

from fitminiapp_api.schemas.nutrition import NutritionTargetResponse
from fitminiapp_api.schemas.user import BodyPriorityPreference, TrainingPreferencesResponse

ProgramRecommendationGoal = Literal[
    "fat_loss", "recomposition", "maintenance", "muscle_gain", "strength"
]
ProgramExperience = Literal["beginner", "intermediate", "advanced"]
ProgramSplitType = Literal["full_body", "upper_lower", "push_pull_legs", "body_part", "hybrid"]
ProgramProvenanceType = Literal["YFC_GENERIC", "SOURCE_ADAPTATION", "CUSTOM"]
ProgramLifecycleStatus = Literal[
    "scheduled", "active", "paused", "completed", "terminated", "archived"
]
TrainingLocation = Literal["gym", "home", "other"]
EquipmentIdentifier = Literal[
    "bodyweight",
    "dumbbell",
    "barbell",
    "bench",
    "cable",
    "machine",
    "kettlebell",
    "cardio",
    "other",
]
ExerciseMetricType = Literal["strength", "cardio"]
ExerciseMovementPattern = Literal[
    "anti_extension",
    "anti_rotation",
    "arm_curl",
    "calf",
    "cardio_row",
    "carry",
    "chest_fly",
    "chest_press",
    "conditioning",
    "cycling",
    "glute",
    "grip",
    "hinge",
    "leg_isolation",
    "lunge",
    "pullover",
    "row",
    "running",
    "olympic_lift",
    "shoulder_raise",
    "shoulder_press",
    "shoulder_rotation",
    "squat",
    "trunk_flexion",
    "trunk_rotation",
    "triceps",
    "vertical_pull",
    "wrist",
]
ExerciseMachineVariantTag = Literal[
    "selectorized",
    "plate_loaded",
    "lever",
    "independent",
    "converging",
    "diverging",
    "smith",
]
ExerciseExecutionVariantTag = Literal[
    "bilateral",
    "unilateral",
    "alternating",
    "isometric",
    "cyclic",
    "multi_stage",
]

PrescriptionRole = Literal[
    "warmup",
    "working",
    "top",
    "backoff",
    "drop",
    "activation",
    "mini_set",
    "cluster_member",
]
PrescriptionGroupKind = Literal[
    "sequence",
    "superset",
    "rest_pause",
    "myo_reps",
    "cluster",
    "drop_chain",
    "circuit",
]
PrescriptionLoadKind = Literal[
    "user_selected",
    "absolute",
    "percent_1rm",
    "percent_training_max",
    "relative_to_top",
    "relative_to_previous",
]
PrescriptionEffortKind = Literal["none", "rir", "rpe", "failure"]


class PrescriptionRepTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["exact", "range", "amrap"]
    value: int | None = Field(default=None, ge=1, le=1_000)
    min_reps: int | None = Field(default=None, ge=1, le=1_000)
    max_reps: int | None = Field(default=None, ge=1, le=1_000)
    cap_reps: int | None = Field(default=None, ge=1, le=1_000)

    @model_validator(mode="after")
    def validate_shape(self):
        if self.kind == "exact" and self.value is None:
            raise ValueError("exact rep target requires value")
        if self.kind == "range" and (
            self.min_reps is None or self.max_reps is None or self.max_reps < self.min_reps
        ):
            raise ValueError("range rep target requires an ordered min/max")
        if self.kind != "exact" and self.value is not None:
            raise ValueError("value is only valid for an exact rep target")
        if self.kind != "range" and (self.min_reps is not None or self.max_reps is not None):
            raise ValueError("min_reps/max_reps are only valid for a range rep target")
        if self.kind != "amrap" and self.cap_reps is not None:
            raise ValueError("cap_reps is only valid for an AMRAP target")
        return self


class PrescriptionDurationTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["exact", "range"] = "exact"
    value_minutes: int | None = Field(default=None, ge=1, le=600)
    min_minutes: int | None = Field(default=None, ge=1, le=600)
    max_minutes: int | None = Field(default=None, ge=1, le=600)

    @model_validator(mode="after")
    def validate_shape(self):
        if self.kind == "exact" and self.value_minutes is None:
            raise ValueError("exact duration target requires value_minutes")
        if self.kind == "range" and (
            self.min_minutes is None
            or self.max_minutes is None
            or self.max_minutes < self.min_minutes
        ):
            raise ValueError("range duration target requires an ordered min/max")
        if self.kind != "exact" and self.value_minutes is not None:
            raise ValueError("value_minutes is only valid for an exact duration target")
        if self.kind != "range" and (self.min_minutes is not None or self.max_minutes is not None):
            raise ValueError("min_minutes/max_minutes are only valid for a range target")
        return self


class PrescriptionLoadTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: PrescriptionLoadKind = "user_selected"
    value: float | None = Field(default=None, ge=0, le=100_000, allow_inf_nan=False)

    @field_validator("value")
    @classmethod
    def validate_value_scale(cls, value: float | None) -> float | None:
        exponent = Decimal(str(value)).as_tuple().exponent if value is not None else 0
        if isinstance(exponent, int) and exponent < -2:
            raise ValueError("load value must use no more than two decimal places")
        return value

    @model_validator(mode="after")
    def validate_value(self):
        if self.kind == "user_selected" and self.value is not None:
            raise ValueError("user_selected load must not carry a fixed value")
        if self.kind != "user_selected" and self.value is None:
            raise ValueError("non-user-selected load requires value")
        if (
            self.kind in {"percent_1rm", "percent_training_max"}
            and self.value is not None
            and self.value > 200
        ):
            raise ValueError(f"{self.kind} must not exceed 200")
        return self


class PrescriptionEffortTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: PrescriptionEffortKind = "none"
    value: float | Literal["4+"] | None = None

    @model_validator(mode="after")
    def validate_value(self):
        if self.kind in {"none", "failure"} and self.value is not None:
            raise ValueError("this effort target does not accept a value")
        if self.kind == "rir" and not (
            (isinstance(self.value, (int, float)) and 0 <= float(self.value) <= 10)
            or self.value == "4+"
        ):
            raise ValueError("RIR must be between 0 and 10 or 4+")
        if self.kind == "rpe" and not (
            isinstance(self.value, (int, float)) and 1 <= float(self.value) <= 10
        ):
            raise ValueError("RPE must be between 1 and 10")
        return self


class PrescriptionSegment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    position: int = Field(ge=1, le=100)
    role: PrescriptionRole
    rep_target: PrescriptionRepTarget | None = None
    duration_target: PrescriptionDurationTarget | None = None
    load_target: PrescriptionLoadTarget = Field(default_factory=PrescriptionLoadTarget)
    effort_target: PrescriptionEffortTarget = Field(default_factory=PrescriptionEffortTarget)
    rest_after_seconds: int = Field(default=90, ge=0, le=600)
    group_id: int | None = Field(default=None, ge=1)
    group_position: int | None = Field(default=None, ge=1, le=100)
    round_number: int | None = Field(default=None, ge=1, le=100)


class PrescriptionGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    group_id: int = Field(ge=1)
    kind: PrescriptionGroupKind
    intra_group_rest_seconds: int = Field(default=0, ge=0, le=600)
    rest_after_group_seconds: int = Field(default=90, ge=0, le=600)
    rounds: int | None = Field(default=None, ge=1, le=100)
    exercise_slot: int | None = Field(default=None, ge=1, le=20)


class ExercisePrescriptionPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal[1] = 1
    metric_type: ExerciseMetricType
    segments: list[PrescriptionSegment] = Field(min_length=1, max_length=100)
    groups: list[PrescriptionGroup] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def validate_plan(self):
        positions = [segment.position for segment in self.segments]
        if positions != list(range(1, len(positions) + 1)):
            raise ValueError("prescription segment positions must be contiguous and ordered")
        groups = {group.group_id: group for group in self.groups}
        group_ids = set(groups)
        if len(group_ids) != len(self.groups):
            raise ValueError("prescription group ids must be unique")
        members: dict[int, list[PrescriptionSegment]] = {group_id: [] for group_id in group_ids}
        for index, segment in enumerate(self.segments):
            if self.metric_type == "strength":
                if segment.rep_target is None or segment.duration_target is not None:
                    raise ValueError("strength segments require rep targets only")
            elif segment.duration_target is None or segment.rep_target is not None:
                raise ValueError("cardio segments require duration targets only")
            prior_roles = {item.role for item in self.segments[:index]}
            if segment.role == "backoff" and "top" not in prior_roles:
                raise ValueError("back-off segments require an earlier top segment")
            if segment.load_target.kind == "relative_to_top" and "top" not in prior_roles:
                raise ValueError("relative-to-top loads require an earlier top segment")
            if segment.load_target.kind == "relative_to_previous" and index == 0:
                raise ValueError("relative-to-previous loads require an earlier segment")
            if segment.group_id is not None and segment.group_id not in group_ids:
                raise ValueError("segment references an unknown prescription group")
            if segment.group_id is not None and segment.group_position is None:
                raise ValueError("grouped segments require group_position")
            if segment.role in {"drop", "mini_set", "cluster_member", "activation"}:
                if segment.group_id is None:
                    raise ValueError("advanced segment roles require their structured group")
                group_kind = groups[segment.group_id].kind
                expected_kinds = {
                    "drop": {"drop_chain"},
                    "mini_set": {"rest_pause", "myo_reps"},
                    "cluster_member": {"cluster"},
                    "activation": {"myo_reps"},
                }
                if group_kind not in expected_kinds[segment.role]:
                    raise ValueError("advanced segment role does not match its group kind")
            if segment.group_id is None and (
                segment.group_position is not None or segment.round_number is not None
            ):
                raise ValueError("group position and round require a group")
            if segment.group_id is not None:
                members[segment.group_id].append(segment)

        for group_id, group_segments in members.items():
            if not group_segments:
                raise ValueError("prescription groups must contain segments")
            group = groups[group_id]
            if group.kind == "circuit":
                rounds = sorted({segment.round_number or 0 for segment in group_segments})
                if (
                    group.rounds is None
                    or rounds != list(range(1, group.rounds + 1))
                    or any(segment.round_number is None for segment in group_segments)
                    or any(segment.role != "working" for segment in group_segments)
                ):
                    raise ValueError(
                        "circuit groups require working segments in every declared round"
                    )
                for round_number in rounds:
                    round_positions = sorted(
                        segment.group_position or 0
                        for segment in group_segments
                        if segment.round_number == round_number
                    )
                    if round_positions != list(range(1, len(round_positions) + 1)):
                        raise ValueError(
                            "circuit group positions must be contiguous within each round"
                        )
                continue

            if group.rounds is not None or any(
                segment.round_number is not None for segment in group_segments
            ):
                raise ValueError("rounds are only valid for circuit groups")
            group_positions = sorted(segment.group_position or 0 for segment in group_segments)
            if group_positions != list(range(1, len(group_positions) + 1)):
                raise ValueError("prescription group positions must be contiguous and unique")
            roles = [segment.role for segment in group_segments]
            if group.kind == "drop_chain" and (
                len(roles) < 2 or roles != ["working", *("drop" for _ in roles[1:])]
            ):
                raise ValueError("drop-chain groups require one working segment followed by drops")
            if group.kind == "rest_pause" and (
                len(roles) < 2 or roles != ["working", *("mini_set" for _ in roles[1:])]
            ):
                raise ValueError(
                    "rest-pause groups require one working segment followed by mini-sets"
                )
            if group.kind == "myo_reps" and (
                len(roles) < 2 or roles != ["activation", *("mini_set" for _ in roles[1:])]
            ):
                raise ValueError("myo-rep groups require one activation followed by mini-sets")
            if group.kind == "cluster" and (
                len(roles) < 2 or roles != ["working", *("cluster_member" for _ in roles[1:])]
            ):
                raise ValueError(
                    "cluster groups require one working segment followed by cluster members"
                )
        return self


class ProgramCoachingRule(BaseModel):
    """Validated, non-executable coaching guidance attached to an imported plan."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal[
        "fixed_prescription",
        "double_progression",
        "linear_load",
        "percentage_training_max",
        "rir_rpe",
        "amrap_success_failure",
        "deload",
    ]
    scope: Literal["program", "block", "exercise"] = "program"
    block_number: int | None = Field(default=None, ge=1)
    exercise_id: int | None = Field(default=None, ge=1)
    week_start: int | None = Field(default=None, ge=1)
    week_end: int | None = Field(default=None, ge=1)
    rep_target: PrescriptionRepTarget | None = None
    load_target: PrescriptionLoadTarget | None = None
    effort_target: PrescriptionEffortTarget | None = None
    increment_value: float | None = Field(default=None, gt=0, le=100_000, allow_inf_nan=False)
    increment_unit: Literal["kg", "lb", "percent"] | None = None
    reset_on_failure: bool | None = None
    amrap_min_reps: int | None = Field(default=None, ge=1, le=1_000)
    amrap_failure_action: Literal["repeat", "reduce_load", "deload", "manual_review"] | None = None
    deload_volume_percent: int | None = Field(default=None, ge=0, le=100)
    deload_intensity_percent: int | None = Field(default=None, ge=0, le=100)

    @field_validator("increment_value")
    @classmethod
    def validate_increment_scale(cls, value: float | None) -> float | None:
        exponent = Decimal(str(value)).as_tuple().exponent if value is not None else 0
        if isinstance(exponent, int) and exponent < -2:
            raise ValueError("increment value must use no more than two decimal places")
        return value

    @model_validator(mode="after")
    def validate_rule(self):
        if (
            self.week_start is not None
            and self.week_end is not None
            and self.week_end < self.week_start
        ):
            raise ValueError("week_end must not precede week_start")
        if self.scope == "program" and (
            self.block_number is not None or self.exercise_id is not None
        ):
            raise ValueError("program rules cannot target a block or exercise")
        if self.scope == "block" and (self.block_number is None or self.exercise_id is not None):
            raise ValueError("block rules require only block_number as their target")
        if self.scope == "exercise" and self.block_number is not None:
            raise ValueError("exercise rules cannot target a block")

        if self.kind == "fixed_prescription" and self.rep_target is None:
            raise ValueError("fixed prescription rules require rep_target")
        if self.kind == "double_progression" and (
            self.rep_target is None
            or self.rep_target.kind != "range"
            or self.increment_value is None
            or self.increment_unit not in {"kg", "lb"}
        ):
            raise ValueError("double progression requires a rep range and load increment")
        if self.kind == "linear_load" and (
            self.increment_value is None or self.increment_unit not in {"kg", "lb"}
        ):
            raise ValueError("linear load rules require a load increment")
        if self.kind == "percentage_training_max" and (
            self.load_target is None or self.load_target.kind != "percent_training_max"
        ):
            raise ValueError("percentage rules require a training-max load target")
        if self.kind == "rir_rpe" and (
            self.effort_target is None or self.effort_target.kind not in {"rir", "rpe"}
        ):
            raise ValueError("effort rules require an RIR or RPE target")
        if self.kind == "amrap_success_failure" and (
            self.rep_target is None
            or self.rep_target.kind != "amrap"
            or self.amrap_min_reps is None
            or self.amrap_failure_action is None
        ):
            raise ValueError("AMRAP rules require a success threshold and failure action")
        if self.kind == "deload" and (
            self.deload_volume_percent is None and self.deload_intensity_percent is None
        ):
            raise ValueError("deload rules require volume or intensity metadata")
        return self


class ProgramTemplateExerciseWeekResponse(BaseModel):
    exercise_id: int = Field(ge=1)
    week_number: int = Field(ge=1)
    prescribed_sets: int = Field(ge=1, le=10)
    prescribed_reps: str = Field(max_length=32)
    prescribed_duration_minutes: int | None = Field(default=None, ge=1, le=600)
    rest_seconds: int = Field(ge=0, le=600)
    prescription: ExercisePrescriptionPlan | None = None


class ProgramTemplateExerciseCreate(BaseModel):
    exercise_id: int = Field(ge=1)
    prescribed_sets: int | None = Field(default=None, ge=1, le=10)
    prescribed_reps: str | None = Field(default=None, min_length=1, max_length=32)
    prescribed_duration_minutes: int | None = Field(default=None, ge=1, le=600)
    rest_seconds: int = Field(default=90, ge=0, le=600)
    notes: str | None = Field(default=None, max_length=2000)
    superset_group: int | None = Field(default=None, ge=1)
    superset_order: int | None = Field(default=None, ge=1, le=2)
    prescription: ExercisePrescriptionPlan | None = None
    group_id: int | None = Field(default=None, ge=1)
    group_kind: PrescriptionGroupKind | None = None
    group_order: int | None = Field(default=None, ge=1, le=100)
    weekly_prescriptions: list[ProgramTemplateExerciseWeekResponse] = Field(
        default_factory=list, max_length=20000
    )

    @model_validator(mode="after")
    def validate_superset_pair(self):
        if (self.superset_group is None) != (self.superset_order is None):
            raise ValueError("superset_group and superset_order must be provided together")
        group_values = (self.group_id, self.group_kind, self.group_order)
        if any(value is not None for value in group_values) and any(
            value is None for value in group_values
        ):
            raise ValueError("group_id, group_kind and group_order must be provided together")
        if (
            self.group_id is not None
            and self.superset_group is not None
            and (
                self.group_id != self.superset_group
                or self.group_kind != "superset"
                or self.group_order != self.superset_order
            )
        ):
            raise ValueError("superset fields must match the structured superset group")
        return self


class ProgramTemplateDayCreate(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    exercises: list[ProgramTemplateExerciseCreate] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def validate_supersets(self):
        groups: dict[int, list[int]] = {}
        structured_groups: dict[int, tuple[str, list[int]]] = {}
        for exercise in self.exercises:
            if exercise.superset_group is not None and exercise.superset_order is not None:
                groups.setdefault(exercise.superset_group, []).append(exercise.superset_order)
            if exercise.group_id is not None:
                current = structured_groups.get(exercise.group_id)
                if current is None:
                    structured_groups[exercise.group_id] = (
                        exercise.group_kind or "",
                        [exercise.group_order or 0],
                    )
                else:
                    group_kind, orders = current
                    if group_kind != exercise.group_kind:
                        raise ValueError("all exercises in a group must use the same group kind")
                    orders.append(exercise.group_order or 0)
        if any(sorted(orders) != [1, 2] for orders in groups.values()):
            raise ValueError("each superset must contain exactly two exercises ordered 1 and 2")
        for group_kind, orders in structured_groups.values():
            if sorted(orders) != list(range(1, len(orders) + 1)):
                raise ValueError("exercise group orders must be contiguous and unique")
            if group_kind == "superset" and sorted(orders) != [1, 2]:
                raise ValueError("each structured superset must contain exactly two exercises")
        return self


class ProgramWeekCycle(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[1] = 1
    length_weeks: int = Field(ge=1, strict=True)
    week_types: list[Literal["light", "medium", "heavy"] | None] | None = None
    repeat: bool = Field(strict=True)

    @model_validator(mode="after")
    def validate_week_types(self):
        if self.week_types is not None and len(self.week_types) != self.length_weeks:
            raise ValueError("week_types must contain one value per cycle week")
        return self


class ProgramTemplateCreate(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    goal: ProgramRecommendationGoal
    level: Literal["beginner", "intermediate", "advanced"]
    mode: Literal["self", "coach"] = "self"
    target_telegram_user_id: int | None = Field(default=None, ge=1)
    link_id: int | None = Field(default=None, strict=True, gt=0, le=2_147_483_647)
    target_full_name: str | None = Field(default=None, max_length=128)
    days: list[ProgramTemplateDayCreate] = Field(min_length=1, max_length=8)
    expected_revision_number: int | None = Field(default=None, ge=0)
    assign_after_create: bool = True
    start_date: date | None = None
    duration_weeks: int = Field(default=1, ge=1)
    schedule_weekdays: list[int] | None = Field(default=None, min_length=1, max_length=7)
    replace_active: bool = False
    week_cycle: ProgramWeekCycle | None = None

    @model_validator(mode="after")
    def validate_assignment_schedule(self):
        if self.link_id is not None:
            if self.mode != "coach" or not self.assign_after_create:
                raise ValueError("Укажите получателя только для назначения тренером")
            if self.replace_active:
                raise ValueError("При назначении нельзя заменять активную программу")
        if self.schedule_weekdays is None:
            return self
        if len(self.schedule_weekdays) != len(self.days):
            raise ValueError("schedule_weekdays must contain one weekday per program day")
        if any(day < 0 or day > 6 for day in self.schedule_weekdays):
            raise ValueError("schedule_weekdays values must be between 0 and 6")
        if len(set(self.schedule_weekdays)) != len(self.schedule_weekdays):
            raise ValueError("schedule_weekdays must be unique")
        return self


class ProgramTemplateExerciseResponse(BaseModel):
    id: int
    exercise_id: int
    exercise_title: str
    metric_type: ExerciseMetricType
    prescribed_sets: int
    prescribed_reps: str
    prescribed_duration_minutes: int | None = None
    rest_seconds: int
    notes: str | None = None
    superset_group: int | None = None
    superset_order: int | None = None
    prescription: ExercisePrescriptionPlan | None = None
    group_id: int | None = None
    group_kind: PrescriptionGroupKind | None = None
    group_order: int | None = None
    has_guide: bool = False
    weekly_prescriptions: list[ProgramTemplateExerciseWeekResponse] = Field(default_factory=list)


class ProgramTemplateDayResponse(BaseModel):
    id: int
    day_number: int
    title: str
    exercises: list[ProgramTemplateExerciseResponse]


class ProgramTemplateResponse(BaseModel):
    id: int
    title: str
    slug: str
    goal: str
    level: str
    split_type: ProgramSplitType | None = None
    owner_user_id: int | None = None
    owner_telegram_user_id: int | None = None
    owner_full_name: str | None = None
    created_by_user_id: int | None = None
    is_public: bool = False
    is_example: bool = False
    is_assigned_to_current_user: bool = False
    is_active_for_current_user: bool = False
    can_edit: bool = False
    assigned_by_user_id: int | None = None
    assigned_by_full_name: str | None = None
    assigned_program_id: int | None = None
    assigned_program_status: ProgramLifecycleStatus | None = None
    assigned_program_start_date: date | None = None
    assigned_program_duration_weeks: int | None = None
    assigned_program_schedule_weekdays: list[int] | None = None
    current_revision_number: int | None = None
    assigned_program_updated: bool = False
    future_workouts_updated: int = Field(default=0, ge=0)
    assigned_program_revision_number: int | None = None
    default_duration_weeks: int = Field(default=1, ge=1)
    provenance_type: ProgramProvenanceType = "CUSTOM"
    provenance: dict[str, object] | None = None
    program_metadata: dict[str, object] | None = None
    days: list[ProgramTemplateDayResponse]


class ProgramRecommendationRequest(BaseModel):
    goal: ProgramRecommendationGoal | None = None
    experience: ProgramExperience | None = None
    workouts_per_week: int | None = Field(default=None, ge=1, le=8)
    training_location: TrainingLocation | None = None
    available_equipment_ids: list[EquipmentIdentifier] | None = Field(
        default=None,
        max_length=9,
    )

    @model_validator(mode="after")
    def validate_equipment_is_unique(self):
        if self.available_equipment_ids is not None and len(
            set(self.available_equipment_ids)
        ) != len(self.available_equipment_ids):
            raise ValueError("available_equipment_ids must be unique")
        return self


class ProgramRecommendationCriteria(BaseModel):
    goal: ProgramRecommendationGoal | None = None
    experience: ProgramExperience | None = None
    workouts_per_week: int | None = None
    training_location: TrainingLocation | None = None
    available_equipment_ids: list[EquipmentIdentifier] | None = None
    profile_fields_used: list[
        Literal[
            "goal",
            "experience",
            "workouts_per_week",
            "training_location",
            "available_equipment",
            "preferred_exercises",
            "avoided_exercises",
        ]
    ]


class ProgramRecommendationItem(BaseModel):
    template: ProgramTemplateResponse
    reason: str
    fit_facts: list[str]
    limitations: list[str]


class ProgramRecommendationResponse(BaseModel):
    status: Literal["recommended", "needs_input", "no_match"]
    criteria: ProgramRecommendationCriteria
    missing_fields: list[Literal["goal", "experience", "workouts_per_week"]]
    message: str
    recommendation: ProgramRecommendationItem | None = None
    alternatives: list[ProgramRecommendationItem] = Field(default_factory=list)
    requires_explicit_start: bool = True


class ProgramTargetUserResponse(BaseModel):
    id: int
    telegram_user_id: int | None = None
    full_name: str | None = None


class ProgramTemplateCreateResponse(BaseModel):
    template: ProgramTemplateResponse
    assigned_program_id: int | None = None
    workouts_created: int = 0
    target_user: ProgramTargetUserResponse


class ProgramAssignmentResponse(BaseModel):
    user_program_id: int
    workouts_created: int
    status: Literal["scheduled", "active", "completed", "archived"]
    start_date: date
    duration_weeks: int


class CoachAssignedProgramResponse(BaseModel):
    id: int
    client_id: int
    client_telegram_user_id: int | None = None
    client_username: str | None = None
    client_full_name: str | None = None
    template_id: int | None = None
    title: str
    goal: str | None = None
    level: str | None = None
    assigned_at: datetime
    is_active: bool
    status: ProgramLifecycleStatus
    start_date: date
    duration_weeks: int
    schedule_weekdays: list[int]
    completed_at: datetime | None = None
    workouts_total: int
    workouts_completed: int
    workouts_planned: int
    next_workout_date: date | None = None
    current_revision_number: int


ProgramRevisionActorRole = Literal["self", "trainer", "admin", "system"]
ProgramRevisionChangeKind = Literal[
    "assigned",
    "program_archived",
    "plan_updated",
    "block_created",
    "block_updated",
    "block_status_changed",
    "program_lifecycle",
    "program_restarted",
]
TrainingBlockStatus = Literal["planned", "active", "completed", "archived"]


class ProgramRevisionResponse(BaseModel):
    id: int
    user_program_id: int
    revision_number: int
    changed_by_user_id: int | None = None
    actor_role: ProgramRevisionActorRole
    change_kind: ProgramRevisionChangeKind
    reason: str | None = None
    changed_fields: dict
    snapshot: dict
    created_at: datetime


class ProgramLifecycleActionRequest(BaseModel):
    expected_revision_number: int = Field(ge=0)
    action: Literal["pause", "resume", "complete", "terminate", "restart"]
    reason: str = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def validate_reason(self):
        if not self.reason.strip():
            raise ValueError("reason is required")
        return self


class ProgramLifecycleBlockSummary(BaseModel):
    id: int
    title: str
    start_date: date
    end_date: date
    week_start: int | None = None
    week_end: int | None = None
    is_deload: bool
    status: TrainingBlockStatus


class ProgramLifecycleWorkoutSummary(BaseModel):
    id: int
    scheduled_date: date
    week_number: int
    day_number: int
    title: str
    status: str


class ProgramLifecycleResponse(BaseModel):
    program_id: int
    status: ProgramLifecycleStatus
    is_active: bool
    start_date: date
    duration_weeks: int
    schedule_mode: Literal["calendar", "rotation"] = "calendar"
    rotation_current_title: str | None = None
    rotation_status: str | None = None
    current_revision_number: int
    current_week_number: int | None = None
    current_block: ProgramLifecycleBlockSummary | None = None
    next_block: ProgramLifecycleBlockSummary | None = None
    next_workout: ProgramLifecycleWorkoutSummary | None = None
    next_deload: ProgramLifecycleBlockSummary | None = None
    restarted_from_program_id: int | None = None


class ProgramLifecycleMutationResponse(BaseModel):
    program_id: int
    status: ProgramLifecycleStatus
    is_active: bool
    current_revision_number: int
    restarted_from_program_id: int | None = None
    new_program_id: int | None = None


class TrainingBlockActionRequest(BaseModel):
    expected_revision_number: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def validate_reason(self):
        if not self.reason.strip():
            raise ValueError("reason is required")
        return self


class TrainingBlockAdvanceResponse(BaseModel):
    completed_block_id: int
    block: TrainingBlockResponse
    current_revision_number: int


class TrainingBlockRepeatResponse(BaseModel):
    source_block_id: int
    block: TrainingBlockResponse
    duration_weeks: int
    current_revision_number: int


class TrainingBlockCreate(BaseModel):
    expected_revision_number: int = Field(ge=0)
    title: str = Field(min_length=1, max_length=128)
    start_date: date
    end_date: date
    purpose: str = Field(min_length=1, max_length=500)
    priority_muscle_ids: list[str] = Field(default_factory=list, max_length=20)
    notes: str | None = Field(default=None, max_length=2000)
    is_deload: bool = False
    reason: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_dates_and_muscles(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        if len(set(self.priority_muscle_ids)) != len(self.priority_muscle_ids):
            raise ValueError("priority_muscle_ids must be unique")
        return self


class TrainingBlockUpdate(BaseModel):
    expected_revision_number: int = Field(ge=0)
    title: str | None = Field(default=None, min_length=1, max_length=128)
    start_date: date | None = None
    end_date: date | None = None
    purpose: str | None = Field(default=None, min_length=1, max_length=500)
    priority_muscle_ids: list[str] | None = Field(default=None, max_length=20)
    notes: str | None = Field(default=None, max_length=2000)
    is_deload: bool | None = None
    status: TrainingBlockStatus | None = None
    reason: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_update(self):
        if (
            self.start_date is not None
            and self.end_date is not None
            and self.end_date < self.start_date
        ):
            raise ValueError("end_date must be on or after start_date")
        if self.priority_muscle_ids is not None and len(set(self.priority_muscle_ids)) != len(
            self.priority_muscle_ids
        ):
            raise ValueError("priority_muscle_ids must be unique")
        change_fields = self.model_fields_set - {"expected_revision_number", "reason"}
        if not change_fields:
            raise ValueError("at least one block field must be changed")
        return self


class TrainingBlockResponse(BaseModel):
    id: int
    user_program_id: int
    title: str
    start_date: date
    end_date: date
    duration_days: int
    purpose: str
    priority_muscle_ids: list[str]
    notes: str | None = None
    is_deload: bool
    status: TrainingBlockStatus
    created_by_user_id: int | None = None
    created_at: datetime
    updated_at: datetime | None = None


class TrainingBlockMutationResponse(BaseModel):
    block: TrainingBlockResponse
    current_revision_number: int


class TrainingBlockAnalyticsSummary(BaseModel):
    block_id: int
    title: str
    start_date: date
    end_date: date
    completed_workout_count: int
    working_session_count: int
    unverified_workout_count: int
    working_set_count: int
    volume_recorded_set_count: int
    external_load_volume_kg: float | None


class TrainingBlockComparisonResponse(BaseModel):
    baseline: TrainingBlockAnalyticsSummary
    comparison: TrainingBlockAnalyticsSummary
    comparable: bool
    volume_comparable: bool
    reason_keys: list[str]
    working_set_count_change: int | None
    external_load_volume_kg_change: float | None


class CoachProgramExerciseCreate(BaseModel):
    expected_revision_number: int = Field(ge=0)
    effective_scope: Literal["next_workout", "current_block", "future_program"]
    from_week: int | None = Field(default=None, ge=1, strict=True)
    source_cycle_week: int | None = Field(default=None, ge=1, strict=True)
    occurrence_weeks: list[Annotated[int, Field(strict=True, ge=1)]] | None = Field(
        default=None, min_length=1, max_length=100
    )
    skip_protected: bool = False
    effective_date: date | None = None
    exercise_id: int = Field(ge=1)
    day_number: int | None = Field(default=None, ge=1, le=2_147_483_647)
    prescribed_sets: int | None = Field(default=None, ge=1, le=10)
    prescribed_reps: str | None = Field(default=None, min_length=1, max_length=32)
    prescribed_duration_minutes: int | None = Field(default=None, ge=1, le=600)
    rest_seconds: int = Field(default=90, ge=0, le=600)
    notes: str | None = Field(default=None, max_length=2000)
    superset_group: int | None = Field(default=None, ge=1)
    superset_order: int | None = Field(default=None, ge=1, le=2)
    prescription: ExercisePrescriptionPlan | None = None
    group_id: int | None = Field(default=None, ge=1)
    group_kind: PrescriptionGroupKind | None = None
    group_order: int | None = Field(default=None, ge=1, le=100)
    target_template_exercise_id: int | None = Field(default=None, ge=1)
    target_assignment_slot_id: UUID4 | None = None
    reason: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_superset_pair(self):
        if (
            self.target_template_exercise_id is not None
            and self.target_assignment_slot_id is not None
        ):
            raise ValueError("Укажите только одну позицию упражнения")
        if self.skip_protected and (
            self.effective_scope != "future_program"
            or (
                self.occurrence_weeks is None
                and self.source_cycle_week is None
                and self.from_week is None
            )
        ):
            raise ValueError("skip_protected requires an explicit future cycle scope")
        if self.effective_scope == "next_workout" and self.effective_date is not None:
            raise ValueError("effective_date cannot be combined with next_workout scope")
        if self.effective_scope == "current_block" and self.effective_date is not None:
            raise ValueError("effective_date cannot be combined with current_block scope")
        if (self.superset_group is None) != (self.superset_order is None):
            raise ValueError("superset_group and superset_order must be provided together")
        group_values = (self.group_id, self.group_kind, self.group_order)
        if any(value is not None for value in group_values) and any(
            value is None for value in group_values
        ):
            raise ValueError("group_id, group_kind and group_order must be provided together")
        if (
            self.group_id is not None
            and self.superset_group is not None
            and (
                self.group_id != self.superset_group
                or self.group_kind != "superset"
                or self.group_order != self.superset_order
            )
        ):
            raise ValueError("superset fields must match the structured superset group")
        return self


class CoachProgramExerciseAssignmentResponse(BaseModel):
    workouts_updated: int
    current_revision_number: int


class TemplateExerciseReplacementRequest(BaseModel):
    replacement_exercise_id: int = Field(ge=1)
    reason: str | None = Field(default=None, max_length=500)


class AssignTemplateRequest(BaseModel):
    target_telegram_user_id: int = Field(ge=1)
    target_full_name: str | None = Field(default=None, max_length=128)


class AssignmentScheduleRequest(BaseModel):
    start_date: date | None = None
    duration_weeks: int = Field(default=1, ge=1)
    schedule_weekdays: list[int] | None = Field(default=None, min_length=1, max_length=7)
    replace_active: bool = False

    @model_validator(mode="after")
    def validate_weekdays(self):
        weekdays = self.schedule_weekdays
        if weekdays is None:
            return self
        if any(day < 0 or day > 6 for day in weekdays):
            raise ValueError("schedule_weekdays values must be between 0 and 6")
        if len(set(weekdays)) != len(weekdays):
            raise ValueError("schedule_weekdays must be unique")
        return self


class SessionRotationDay(BaseModel):
    day_number: int
    title: str
    workout_id: int | None = None
    status: str | None = None
    from_template: bool = False
    exercise_count: int | None = None
    set_count: int | None = None
    default_plan_week: int | None = None


class SessionRotationSettingsRequest(BaseModel):
    mode: Literal["calendar", "rotation"]
    expected_revision_number: int = Field(ge=0)
    first_day_number: int | None = Field(default=None, ge=1)
    resume_calendar_week: int | None = Field(default=None, ge=1)
    resume_calendar_day: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def validate_first_day(self):
        if (self.mode == "rotation") != (self.first_day_number is not None):
            raise ValueError("Выберите первую тренировку для режима по очереди")
        if (self.resume_calendar_week is None) != (self.resume_calendar_day is None):
            raise ValueError("Выберите тренировку для возвращения к расписанию")
        if self.mode == "rotation" and self.resume_calendar_week is not None:
            raise ValueError("Выбор календарной тренировки доступен только для расписания")
        return self


class SessionRotationApplyRequest(SessionRotationSettingsRequest):
    preview_token: str = Field(min_length=64, max_length=64)


class SessionRotationExtendRequest(BaseModel):
    expected_revision_number: int = Field(ge=0)
    expected_cursor: str = Field(min_length=64, max_length=64)
    duration_weeks: int = Field(ge=1, strict=True)
    mutation_id: str = Field(min_length=16, max_length=64)


class SessionRotationReminder(BaseModel):
    workout_id: int
    title: str
    scheduled_date: date
    status: str


class SessionRotationCalendarOption(BaseModel):
    week_number: int
    day_number: int
    scheduled_date: date
    title: str


class SessionRotationSupplementExercise(BaseModel):
    title: str
    prescribed_sets: int | None = None
    prescribed_reps: str | None = None


class SessionRotationSupplementPlan(BaseModel):
    day_number: int
    title: str
    week_number: int
    exercises: list[SessionRotationSupplementExercise]


class SessionRotationSettingsResponse(BaseModel):
    program_id: int
    mode: Literal["calendar", "rotation"]
    revision_number: int
    days: list[SessionRotationDay]
    first_day_number: int | None = None
    future_reminders: int = 0
    reminders: list[SessionRotationReminder] = Field(default_factory=list)
    calendar_options: list[SessionRotationCalendarOption] = Field(default_factory=list)
    calendar_resume: SessionRotationCalendarOption | None = None
    template_plans: list[SessionRotationSupplementPlan] = Field(default_factory=list)
    preview_token: str | None = None


class AssignTemplateSelfRequest(AssignmentScheduleRequest):
    public_handoff: bool = False


class AssignTemplateToClientRequest(AssignmentScheduleRequest):
    link_id: int | None = Field(default=None, strict=True, gt=0, le=2_147_483_647)
    groups: dict[
        Annotated[int, Field(gt=0, le=2_147_483_647)],
        Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)],
    ] = Field(default_factory=dict, max_length=100)

    @model_validator(mode="after")
    def validate_recipient(self):
        if self.model_fields_set & {"link_id", "groups"}:
            if self.link_id is None:
                raise ValueError("Проверьте получателя назначения")
            if self.replace_active:
                raise ValueError("При назначении нельзя заменять активную программу")
        return self


class ProgramAssignedResponse(BaseModel):
    program_id: int
    title: str
    workouts_created: int


class ExerciseGuideMuscle(BaseModel):
    identifier: str | None = None
    name: str
    role_id: Literal["primary", "secondary"]
    role: str
    function: str


class ExerciseTaxonomyItem(BaseModel):
    identifier: str
    name: str


class ExerciseAlternativeItem(BaseModel):
    id: int
    slug: str
    title: str


class ExerciseGuideImage(BaseModel):
    phase: str
    url: str
    alt: str


class ExerciseGuideMediaSource(BaseModel):
    url: str
    mime_type: str
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    byte_size: int = Field(gt=0)


class ExerciseGuideMedia(BaseModel):
    type: Literal["image", "animation"]
    url: str
    poster: str
    phase_id: str
    phase: str
    alt: str
    asset_id: str | None = None
    asset_version: str | None = None
    variant_key: str | None = None
    source_name: str
    source_url: str
    source_license: str
    source_license_url: str | None = None
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    byte_size: int = Field(gt=0)
    sort_order: int = Field(ge=0)
    sources: list[ExerciseGuideMediaSource] = Field(min_length=1)
    # Responsive HD poster variants; old clients can continue using `poster`.
    poster_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)
    poster_width: int | None = Field(default=None, gt=0)
    poster_height: int | None = Field(default=None, gt=0)
    poster_preferred: bool | None = None
    # Optional additive H.264 delivery; old clients continue to use the GIF in `url`.
    video_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)


class ExerciseGuide(BaseModel):
    technique_steps: list[str]
    breathing: str
    common_mistakes: list[str]
    muscles: list[ExerciseGuideMuscle]
    equipment: list[ExerciseTaxonomyItem]
    safety_notes: list[str]
    alternatives: list[ExerciseAlternativeItem]
    media: list[ExerciseGuideMedia]
    images: list[ExerciseGuideImage]
    media_reference: str
    source_name: str
    source_url: str
    source_license: str
    source_license_url: str | None = None


class ExerciseCatalogItem(BaseModel):
    id: int
    title: str
    primary_muscle: str | None = None
    equipment: str | None = None
    metric_type: ExerciseMetricType
    primary_muscle_ids: list[str]
    secondary_muscle_ids: list[str]
    equipment_ids: list[str]
    required_equipment_ids: list[str] | None = None
    aliases: list[str] = Field(default_factory=list)
    movement_pattern: ExerciseMovementPattern | None = None
    machine_variant_tags: list[ExerciseMachineVariantTag] = Field(default_factory=list)
    execution_variant_tags: list[ExerciseExecutionVariantTag] = Field(default_factory=list)
    alternatives: list[ExerciseAlternativeItem]
    difficulty_level: Literal["beginner", "intermediate", "advanced"]
    edit_target_id: int | None = None
    slug: str | None = None
    canonical_slug: str | None = None
    is_custom: bool = False
    is_personalized: bool = False
    created_by_user_id: int | None = None
    source_exercise_id: int | None = None
    has_guide: bool = False
    media_state: Literal["approved_animated", "approved_static", "blocked"] | None = None
    media_thumbnail_url: str | None = None
    media_thumbnail_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)
    media_preferred_mode: Literal["static", "animation"] | None = None
    media_animation_url: str | None = None
    media_video_sources: list[ExerciseGuideMediaSource] = Field(default_factory=list)
    guide: ExerciseGuide | None = None


class ExerciseCatalogCreate(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    primary_muscle: str | None = Field(default=None, max_length=64)
    equipment: str | None = Field(default=None, max_length=64)
    metric_type: ExerciseMetricType | None = None
    difficulty_level: Literal["beginner", "intermediate", "advanced"] = "intermediate"
    target_telegram_user_id: int | None = Field(default=None, ge=1)


class ExerciseCatalogCreateResponse(ExerciseCatalogItem):
    slug: str


class ClientResponse(BaseModel):
    program_status: Literal["none", "personal", "coach", "unavailable"] | None = None
    id: int | None = None
    invite_id: int | None = None
    telegram_user_id: int | None = None
    username: str | None = None
    full_name: str | None = None
    birth_date: date | None = None
    goal: str | None = None
    level: str | None = None
    height_cm: float | None = Field(default=None, ge=100, le=250, allow_inf_nan=False)
    weight_kg: float | None = Field(default=None, ge=20, le=350, allow_inf_nan=False)
    workouts_per_week: int | None = None
    cardio_trainings_per_week: int | None = None
    resting_heart_rate: int | None = None
    body_priority: BodyPriorityPreference | None = None
    training_preferences: TrainingPreferencesResponse | None = None
    timezone: str | None = None
    kbju: NutritionTargetResponse | None = None
    labels: list[str] = Field(default_factory=list, max_length=20)
    status: Literal["active", "pending"]
    operational_status: Literal["active", "paused", "archived"] = "active"


class ProgramCycleRevisionRequest(BaseModel):
    expected_revision_number: int = Field(ge=0)
    effective_from_week: int = Field(ge=1, strict=True)
    duration_weeks: int | None = Field(default=None, ge=1, strict=True)
    source_week_order: list[Annotated[int, Field(ge=1, strict=True)]] | None = Field(
        default=None, min_length=1, max_length=20000
    )
    remove_day_number: int | None = Field(default=None, ge=1, le=2_147_483_647, strict=True)
    copy_day_number: int | None = Field(default=None, ge=1, le=2_147_483_647, strict=True)
    new_day_weekday: int | None = Field(default=None, ge=0, le=6, strict=True)
    new_day_title: str | None = Field(default=None, min_length=1, max_length=128)
    swap_day_number: int | None = Field(default=None, ge=1, le=2_147_483_647, strict=True)
    swap_with_day_number: int | None = Field(default=None, ge=1, le=2_147_483_647, strict=True)
    occurrence_weeks: list[Annotated[int, Field(ge=1, strict=True)]] | None = Field(
        default=None, min_length=1, max_length=100
    )
    source_cycle_week: int | None = Field(default=None, ge=1, strict=True)
    week_types: list[Literal["light", "medium", "heavy"] | None] | None = None
    repeat: bool | None = Field(default=None, strict=True)
    reason: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_day_change(self):
        day_change = any(
            value is not None
            for value in (
                self.remove_day_number,
                self.copy_day_number,
                self.swap_day_number,
            )
        )
        if self.occurrence_weeks is not None and self.source_cycle_week is not None:
            raise ValueError("Выберите отдельные недели или повторение исходной недели")
        if (
            self.occurrence_weeks is not None or self.source_cycle_week is not None
        ) and not day_change:
            raise ValueError("Область недель применяется только к изменению дней")
        if (
            self.occurrence_weeks is not None
            and min(self.occurrence_weeks) != self.effective_from_week
        ):
            raise ValueError("Начало области должно совпадать с первой выбранной неделей")
        if day_change and (
            self.source_week_order is not None
            or self.repeat is not None
            or self.duration_weeks is not None
            or "week_types" in self.model_fields_set
        ):
            raise ValueError("Изменение дней нужно проверять отдельно от изменения цикла")
        if (self.swap_day_number is None) != (self.swap_with_day_number is None):
            raise ValueError("Укажите оба тренировочных дня")
        if self.swap_day_number is not None and (
            self.swap_day_number == self.swap_with_day_number
            or self.remove_day_number is not None
            or self.copy_day_number is not None
            or self.source_week_order is not None
            or self.repeat is not None
            or self.duration_weeks is not None
            or "week_types" in self.model_fields_set
        ):
            raise ValueError("Перестановку дней нужно проверять отдельно")
        if self.copy_day_number is None:
            if self.new_day_weekday is not None or self.new_day_title is not None:
                raise ValueError("Укажите исходный день для копирования")
        elif (
            self.remove_day_number is not None
            or self.new_day_weekday is None
            or not self.new_day_title
            or not self.new_day_title.strip()
        ):
            raise ValueError("Укажите название и день недели новой тренировки")
        return self


class ProgramCycleRevisionPreviewRequest(ProgramCycleRevisionRequest):
    model_config = ConfigDict(extra="forbid")

    offset: int = Field(default=0, ge=0)


class ProgramWeekTypeRevisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_revision_number: int = Field(ge=0)
    week_type: Literal["light", "medium", "heavy"] | None
    occurrence_weeks: list[Annotated[int, Field(ge=1, strict=True)]] | None = Field(
        default=None, min_length=1, max_length=100
    )
    from_week: int | None = Field(default=None, ge=1, strict=True)
    source_cycle_week: int | None = Field(default=None, ge=1, strict=True)
    offset: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def validate_scope(self):
        if (self.occurrence_weeks is None) == (self.from_week is None):
            raise ValueError("Выберите недели или начало повторения")
        if self.occurrence_weeks is not None and self.source_cycle_week is not None:
            raise ValueError("Нельзя совмещать отдельные недели и повторение")
        return self


class ProgramCycleImpactPreviewRequest(BaseModel):
    """Read-only impact view; unlike a week-type mutation it may cover all future weeks."""

    model_config = ConfigDict(extra="forbid")

    expected_revision_number: int = Field(ge=0)
    week_type: Literal["light", "medium", "heavy"] | None = None
    occurrence_weeks: list[Annotated[int, Field(ge=1, strict=True)]] | None = Field(
        default=None, min_length=1, max_length=100
    )
    from_week: int | None = Field(default=None, ge=1, strict=True)
    source_cycle_week: int | None = Field(default=None, ge=1, strict=True)
    offset: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def validate_scope(self):
        if (self.occurrence_weeks is None) == (self.from_week is None):
            raise ValueError("Выберите недели или начало будущей области")
        if self.occurrence_weeks is not None and self.source_cycle_week is not None:
            raise ValueError("Нельзя совмещать отдельные недели и повторение")
        return self


class ProgramCycleStructureRequest(ProgramCycleImpactPreviewRequest):
    operation: Literal["add_exercise", "remove_exercise", "move_earlier", "move_later"]
    day_number: int = Field(ge=1, le=2_147_483_647, strict=True)
    target_template_exercise_id: int | None = Field(default=None, ge=1, strict=True)
    target_assignment_slot_id: UUID4 | None = None
    assignment_slot_id: UUID4 | None = None
    exercise: ProgramTemplateExerciseCreate | None = None

    @model_validator(mode="after")
    def validate_structure_operation(self):
        if self.operation == "add_exercise":
            if (
                self.assignment_slot_id is None
                or self.exercise is None
                or self.target_template_exercise_id is not None
                or self.target_assignment_slot_id is not None
            ):
                raise ValueError("Укажите новое упражнение и его позицию")
            if (
                self.exercise.weekly_prescriptions
                or self.exercise.group_id is not None
                or self.exercise.superset_group is not None
            ):
                raise ValueError("Новое упражнение нельзя добавлять в группу без её настройки")
        elif (
            (self.target_template_exercise_id is None) == (self.target_assignment_slot_id is None)
            or self.assignment_slot_id is not None
            or self.exercise is not None
        ):
            raise ValueError("Укажите одну исходную позицию упражнения")
        return self


class ProgramCycleDisableRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_revision_number: int = Field(ge=0)
    effective_from_week: int = Field(ge=1, strict=True)
    offset: int = Field(default=0, ge=0)


class ProgramCycleDurationPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_revision_number: int = Field(ge=0)
    effective_from_week: int = Field(ge=1, strict=True)
    duration_weeks: int = Field(ge=1, strict=True)
    offset: int = Field(default=0, ge=0)


class ProgramCycleEnableRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_revision_number: int = Field(ge=0)
    effective_from_week: int = Field(ge=1, strict=True)
    duration_weeks: int = Field(ge=1, strict=True)
    week_cycle: ProgramWeekCycle
    offset: int = Field(default=0, ge=0)
