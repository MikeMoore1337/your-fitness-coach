from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

AdminOperationReason = Literal[
    "security_incident",
    "abuse",
    "account_recovery",
    "support_request",
    "relationship_safety",
]


class AdminOperationRequest(BaseModel):
    reason: AdminOperationReason


class AdminUserStatusUpdate(AdminOperationRequest):
    is_active: bool


class AdminTrainerCapabilityUpdate(AdminOperationRequest):
    is_active: bool


class AdminUserSearchRow(BaseModel):
    id: int
    telegram_user_id: int | None = None
    username: str | None = None
    display_name: str
    is_active: bool
    is_trainer: bool
    is_root: bool
    created_at: datetime
    linked_providers: list[str] = Field(default_factory=list)


class AdminIdentityRow(BaseModel):
    provider: str
    identifier: str
    verified: bool
    last_login_at: datetime


class AdminRelationshipRow(BaseModel):
    id: int
    account_role: Literal["trainer", "client"]
    counterparty_user_id: int
    counterparty_name: str
    status: str
    created_at: datetime
    accepted_at: datetime | None = None
    ended_at: datetime | None = None
    ended_reason: str | None = None
    can_end: bool


class AdminJobRow(BaseModel):
    job_id: str
    kind: Literal["notification", "account_export"]
    user_id: int
    status: str
    created_at: datetime
    scheduled_for: datetime | None = None
    completed_at: datetime | None = None
    attempt_count: int | None = None
    error_code: str | None = None
    retry_allowed: bool


class AdminAuditRow(BaseModel):
    id: int
    action: str
    actor_user_id: int | None = None
    target_user_id: int | None = None
    resource_type: str
    resource_id: str | None = None
    reason: AdminOperationReason | None = None
    created_at: datetime


class AdminUserDetail(AdminUserSearchRow):
    identities: list[AdminIdentityRow] = Field(default_factory=list)
    relationships: list[AdminRelationshipRow] = Field(default_factory=list)
    jobs: list[AdminJobRow] = Field(default_factory=list)
    audit_history: list[AdminAuditRow] = Field(default_factory=list)


AdminLifecycleKpiKey = Literal[
    "activation_rate",
    "time_to_first_useful_action",
    "first_workout_completion_rate",
    "first_week_value_rate",
    "d1_meaningful_return",
    "d7_meaningful_return",
    "d30_meaningful_return",
    "missed_workout_recovery_conversion",
    "recovery_to_completion_rate",
    "time_to_recovery",
    "nutrition_repeat_rate",
    "progress_next_action_completion_rate",
    "weekly_loop_completion",
]


class AdminLifecycleKpi(BaseModel):
    key: AdminLifecycleKpiKey
    numerator: int
    denominator: int
    cohort_size: int
    rate_percent: float | None = None
    median_seconds: float | None = None
    window: str


class AdminLifecycleDataQuality(BaseModel):
    status: Literal["clean", "attention"]
    total_milestones: int = Field(ge=0)
    authoritative_success_count: int = Field(ge=0)
    authoritative_success_rate_percent: float | None = Field(default=None, ge=0, le=100)
    duplicate_milestones: int
    duplicate_web_tma_outcomes: int = Field(ge=0)
    impossible_order: int
    demo_test_contamination: int = Field(ge=0)
    client_success_without_server: int
    post_deletion_milestones: int = Field(ge=0)
    unauthorized_cross_account_outcomes: int = Field(ge=0)
    malformed_schema_versions: int = Field(ge=0)
    retention_expired_milestones: int = Field(ge=0)
    invalid_milestones: int
    excluded_role_accounts: int
    timezone_fallback_accounts: int


class AdminNutritionRepeatMetrics(BaseModel):
    eligible_opportunities: int
    confirmed_repeats: int
    repeat_rate_percent: float | None = None
    preview_count: int
    confirmed_preview_count: int
    preview_to_confirmed_percent: float | None = None
    median_seconds: float | None = None
    persistence_failures: int
    persistence_failure_rate_percent: float | None = None
    duplicate_prevention_count: int


class AdminFirstWeekWorkouts(BaseModel):
    """Distinct identified workouts in [registration, registration + 168 hours)."""

    eligible_accounts: int = Field(ge=0)
    completed_one_or_more: int | None = Field(ge=0)
    completed_two_or_more: int | None = Field(ge=0)
    second_among_first_percent: float | None = Field(ge=0, le=100)


class AdminWeeklyActivity(BaseModel):
    window: Literal["seven_completed_account_local_days"]
    meaningful_active_users: int = Field(ge=0)
    training_action_users: int | None = Field(ge=0)
    progress_action_users: int | None = Field(ge=0)
    coached_clients: int | None = Field(ge=0)
    active_coached_clients: int | None = Field(ge=0)
    monthly_active_users: int | None = Field(ge=0)
    wau_mau_percent: float | None = Field(ge=0, le=100)
    workout_starts_evaluable: int = Field(ge=0)
    workout_starts_without_identity: int = Field(ge=0)
    workouts_completed_within_72h: int = Field(ge=0)
    workout_completion_rate_percent: float | None = Field(default=None, ge=0, le=100)
    nutrition_logging_users: int = Field(ge=0)
    nutrition_logging_days: int = Field(ge=0)
    nutrition_logging_days_per_user: float | None = Field(default=None, ge=0, le=7)


class AdminProgramImportMetrics(BaseModel):
    scope: Literal["client_valid_program_previews"]
    mature_previews: int = Field(ge=0)
    confirmed_previews: int = Field(ge=0)
    confirmation_rate_percent: float | None = Field(default=None, ge=0, le=100)
    rejected_uploads_included: Literal[False]


class AdminObservedImportMetrics(BaseModel):
    scope: Literal["observed_keyed_imports_24h"]
    sample_status: Literal["NOT_ENOUGH_DATA", "ENOUGH_OBSERVED_DATA"]
    mature_attempts: int = Field(ge=0)
    mature_accounts: int = Field(ge=0)
    completed_weekly_cohorts: int = Field(ge=0)
    completed_attempts: int = Field(ge=0)
    censored_attempts: int = Field(ge=0)
    unkeyed_attempts: int = Field(ge=0)
    ambiguous_attempts: int = Field(ge=0)
    duplicate_attempts: int = Field(ge=0)
    client_rejected_attempts: int = Field(ge=0)
    malformed_events: int = Field(ge=0)
    observed_completion_percent: float | None = Field(default=None, ge=0, le=100)
    coverage_complete: Literal[False]


class AdminAssistanceActivity(BaseModel):
    counters: dict[str, int]
    provider: str | None
    model: str | None
    attempts: int = Field(ge=0)
    finalized: int = Field(ge=0)
    mean_ms: int | None
    p95_ms: int | None


class ScenarioRepeat(BaseModel):
    accounts: int = Field(default=0, ge=0)
    history_missing: int = Field(default=0, ge=0)
    immature: int = Field(default=0, ge=0)
    numerator: int = Field(default=0, ge=0)
    denominator: int = Field(default=0, ge=0)
    rate_percent: float | None = None


class AdminFunnelResponse(BaseModel):
    observed_day_one_repeat_v1: dict[str, ScenarioRepeat] = Field(default_factory=dict)
    period_days: int
    cohort_since: datetime
    cohort_until: datetime
    as_of: datetime
    milestone_retention_days: int = Field(ge=180, le=3650)
    aggregate_retention_days: int = Field(ge=180, le=730)
    cohort_size: int
    legacy_first_workout_unattributed: int = Field(ge=0)
    cohort_accounts_outside_milestone_retention: int = Field(ge=0)
    unattributed_weekly_reviews: int = Field(ge=0)
    complete_weekly_cohorts: int
    sample_status: Literal["INSUFFICIENT_SAMPLE", "READY_FOR_EFFECT_REVIEW"]
    sample_note: str
    eligible_real_account_count: int
    recovery_eligible_real_account_count: int
    nutrition_repeat_metrics: AdminNutritionRepeatMetrics
    weekly_activity: AdminWeeklyActivity
    first_week_workouts: AdminFirstWeekWorkouts
    program_import_metrics: AdminProgramImportMetrics
    observed_import_metrics: AdminObservedImportMetrics
    analytics_provider_status: Literal["not_connected"]
    coverage_note: str
    effect_status: Literal["NOT_YET_PROVEN", "BASELINE_ONLY"]
    effect_note: str
    exclusions: list[str]
    data_quality: AdminLifecycleDataQuality
    kpis: list[AdminLifecycleKpi]


class AdminTrainerCapacityBand(BaseModel):
    band: Literal["0_9", "10_29", "30_99", "100_plus"]
    trainer_count: int = Field(ge=0)
    active_client_count: int = Field(ge=0)


class AdminTrainerCapacityResponse(BaseModel):
    period_days: int = Field(ge=7, le=730)
    cohort_since: datetime
    cohort_until: datetime
    as_of: datetime
    eligible_account_count: int = Field(ge=0)
    activated_trainer_count: int = Field(ge=0)
    trainer_activation_rate_percent: float | None = Field(default=None, ge=0, le=100)
    coach_activation_cohort_since: datetime
    coach_activation_eligible_trainers: int = Field(ge=0)
    coach_activated_with_action: int = Field(ge=0)
    coach_activation_rate_percent: float | None = Field(default=None, ge=0, le=100)
    trainers_with_first_client_action: int = Field(ge=0)
    time_to_first_client_action_median_seconds: float | None = Field(default=None, ge=0)
    active_trainer_count: int = Field(ge=0)
    active_client_count: int = Field(ge=0)
    pending_invite_count: int = Field(ge=0)
    open_task_count: int = Field(ge=0)
    authorized_client_action_success_count: int = Field(ge=0)
    authorized_client_action_failure_count: int | None = Field(default=None, ge=0)
    authorized_client_action_failure_status: Literal["not_recorded"]
    response_time_p50_ms: float | None = Field(default=None, ge=0)
    response_time_p95_ms: float | None = Field(default=None, ge=0)
    response_time_status: Literal["not_measured"]
    capacity_bands: list[AdminTrainerCapacityBand]
    coverage_note: str
    exclusions: list[str]
