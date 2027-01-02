from __future__ import annotations

from collections import Counter, defaultdict
from datetime import UTC, date, datetime, time, timedelta
from statistics import median
from typing import TypedDict
from zoneinfo import ZoneInfo

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, aliased, joinedload

from fitminiapp_api.core.config import settings
from fitminiapp_api.core.timezone import (
    DEFAULT_TIMEZONE,
    get_timezone,
    is_valid_timezone,
    local_naive_to_utc_naive,
    now_msk_naive,
)
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.food_diary import FoodDiaryCopyOperation, FoodDiaryRepeatPreview
from fitminiapp_api.models.lifecycle_milestone import (
    LIFECYCLE_MILESTONE_SCHEMA_VERSIONS,
    LIFECYCLE_MILESTONE_TYPES,
    LifecycleMilestone,
)
from fitminiapp_api.models.program import UserProgram, UserWorkout
from fitminiapp_api.models.program_import import ProgramImport
from fitminiapp_api.models.user import CoachClient, User, UserProfile
from fitminiapp_api.services.lifecycle_milestones import (
    MEANINGFUL_MILESTONE_TYPES,
)
from fitminiapp_api.services.scenario_repeat import observed_repeat
from fitminiapp_api.services.workout_recovery import (
    missed_at_for_workout,
    recoverable_missed_workouts,
)

LIFECYCLE_KPI_KEYS = (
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
)

MINIMUM_COMPLETED_WEEKLY_COHORTS = 4
PREFERRED_REAL_ACCOUNT_COUNT = 100


_UserEvents = dict[str, list[datetime]]


class _RecoveryMetrics(TypedDict):
    missed_denominator: int
    missed_numerator: int
    completion_denominator: int
    completion_numerator: int
    recovery_count: int
    median_recovery_seconds: float | None


class _NutritionRepeatMetrics(TypedDict):
    eligible_opportunities: int
    confirmed_repeats: int
    repeat_rate_percent: float | None
    preview_count: int
    confirmed_preview_count: int
    preview_to_confirmed_percent: float | None
    median_seconds: float | None
    persistence_failures: int
    persistence_failure_rate_percent: float | None
    duplicate_prevention_count: int


def _empty_events() -> _UserEvents:
    return {milestone_type: [] for milestone_type in LIFECYCLE_MILESTONE_TYPES}


def _as_utc_naive(value: datetime) -> datetime:
    return value.astimezone(UTC).replace(tzinfo=None) if value.tzinfo else value


def _unambiguous_local_to_utc(value: datetime, timezone_name: str) -> datetime | None:
    """Reject wall times that cannot be mapped to exactly one UTC instant."""
    if not is_valid_timezone(timezone_name):
        return None
    zone = ZoneInfo(timezone_name)
    candidates = set()
    for fold in (0, 1):
        local = value.replace(tzinfo=zone, fold=fold)
        instant = local.astimezone(UTC)
        if instant.astimezone(zone).replace(tzinfo=None) == value:
            candidates.add(instant.replace(tzinfo=None))
    return next(iter(candidates)) if len(candidates) == 1 else None


def _report_timezone(user: User) -> tuple[ZoneInfo, bool]:
    raw_timezone = getattr(getattr(user, "profile", None), "timezone", None)
    if raw_timezone and is_valid_timezone(raw_timezone):
        return get_timezone(raw_timezone), False
    return ZoneInfo("UTC"), True


def _registration_at_utc(user: User) -> datetime:
    # User.created_at predates this ledger and is stored as Moscow wall time in
    # the current account contract. Keep that conversion explicit at the report
    # boundary; milestone evidence itself is UTC-naive.
    return local_naive_to_utc_naive(user.created_at, DEFAULT_TIMEZONE)


def _local_date(value: datetime, zone: ZoneInfo) -> date:
    return value.replace(tzinfo=UTC).astimezone(zone).date()


def _in_window(value: datetime, start: datetime, end: datetime) -> bool:
    return start <= value < end


def _first_after(values: list[datetime], start: datetime) -> datetime | None:
    return next((value for value in values if value >= start), None)


def _first_program_backed_start(
    events: _UserEvents,
    *,
    not_before: datetime,
) -> datetime | None:
    for started_at in events["workout_started"]:
        if started_at >= not_before and any(
            not_before <= activated_at <= started_at for activated_at in events["program_activated"]
        ):
            return started_at
    return None


def _in_first_use_window(
    kind: str, value: datetime, registration_at: datetime, zone: ZoneInfo, duration_days: int
) -> bool:
    # These milestones retain only a local date, not the actual time of the action.
    if kind in {"nutrition_entry_confirmed", "weekly_review_completed"}:
        first_day = _local_date(registration_at, zone)
        return first_day <= _local_date(value, zone) < first_day + timedelta(days=duration_days)
    return _in_window(value, registration_at, registration_at + timedelta(days=duration_days))


def _window_dates(
    events: _UserEvents,
    *,
    registration_at: datetime,
    zone: ZoneInfo,
    duration_days: int,
) -> set[date]:
    return {
        _local_date(value, zone)
        for milestone_type in MEANINGFUL_MILESTONE_TYPES
        for value in events[milestone_type]
        if _in_first_use_window(milestone_type, value, registration_at, zone, duration_days)
    }


def _kpi(
    *,
    key: str,
    numerator: int,
    denominator: int,
    cohort_size: int,
    window: str,
    median_seconds: float | None = None,
    include_rate: bool = True,
) -> dict[str, object]:
    return {
        "key": key,
        "numerator": numerator,
        "denominator": denominator,
        "cohort_size": cohort_size,
        "rate_percent": (
            round(numerator * 100 / denominator, 1) if denominator and include_rate else None
        ),
        "median_seconds": round(median_seconds, 1) if median_seconds is not None else None,
        "window": window,
    }


def _weekly_activity(
    users: list[User],
    rows: list[LifecycleMilestone],
    *,
    now: datetime,
    coached: frozenset[int] = frozenset(),
) -> dict[str, object]:
    """Aggregate seven and thirty completed account-local days without exposing identities."""
    user_by_id = {user.id: user for user in users}
    bounds = {}
    for user in users:
        zone, _ = _report_timezone(user)
        today = now.astimezone(zone).date()
        registration_day = _local_date(_registration_at_utc(user), zone)
        bounds[user.id] = (zone, today - timedelta(days=7), today, registration_day)
    active: set[int] = set()
    monthly: set[int] = set()
    training: set[int] = set()
    progress: set[int] = set()
    nutrition_days: dict[int, set[date]] = defaultdict(set)
    completions: dict[tuple[int, int], list[datetime]] = defaultdict(list)
    for row in rows:
        if row.milestone_type == "workout_completed" and row.workout_id is not None:
            completions[(row.user_id, row.workout_id)].append(row.occurred_at)
    starts: list[tuple[int, int, datetime]] = []
    starts_without_identity = 0
    now_utc = now.astimezone(UTC).replace(tzinfo=None)
    for row in rows:
        if row.user_id not in user_by_id or row.milestone_type not in MEANINGFUL_MILESTONE_TYPES:
            continue
        zone, start, end, registration_day = bounds[row.user_id]
        day = _local_date(row.occurred_at, zone)
        if max(registration_day, end - timedelta(days=30)) <= day < end:
            monthly.add(row.user_id)
        if not (start <= day < end and day >= registration_day):
            continue
        active.add(row.user_id)
        if row.milestone_type in {"workout_started", "workout_completed"}:
            training.add(row.user_id)
        if row.milestone_type in {"weekly_review_completed", "progress_next_action_completed"}:
            progress.add(row.user_id)
        if row.milestone_type == "nutrition_entry_confirmed":
            nutrition_days[row.user_id].add(day)
        if (
            row.milestone_type == "workout_started"
            and row.occurred_at + timedelta(hours=72) <= now_utc
        ):
            if row.workout_id is None:
                starts_without_identity += 1
            else:
                starts.append((row.user_id, row.workout_id, row.occurred_at))
    completed_workouts = sum(
        1
        for user_id, workout_id, started in starts
        if any(
            started <= finished <= started + timedelta(hours=72)
            for finished in completions[(user_id, workout_id)]
        )
    )
    nutrition_user_count = len(nutrition_days)
    logging_day_count = sum(len(days) for days in nutrition_days.values())
    return {
        "window": "seven_completed_account_local_days",
        "meaningful_active_users": len(active),
        "training_action_users": len(training) if users else None,
        "progress_action_users": len(progress) if users else None,
        "coached_clients": len(coached) if users else None,
        "active_coached_clients": len(active & coached) if coached else None,
        "monthly_active_users": len(monthly) if users else None,
        "wau_mau_percent": round(100 * len(active) / len(monthly), 1) if monthly else None,
        "workout_starts_evaluable": len(starts),
        "workout_starts_without_identity": starts_without_identity,
        "workouts_completed_within_72h": completed_workouts,
        "workout_completion_rate_percent": (
            round(completed_workouts * 100 / len(starts), 1) if starts else None
        ),
        "nutrition_logging_users": nutrition_user_count,
        "nutrition_logging_days": logging_day_count,
        "nutrition_logging_days_per_user": (
            round(logging_day_count / nutrition_user_count, 2) if nutrition_user_count else None
        ),
    }


def _program_import_metrics(
    db: Session, *, period_start: datetime, as_of: datetime
) -> dict[str, object]:
    """Count confirmed, mature valid previews, not rejected upload attempts."""
    if settings.app_env == "prod":
        mature_previews, confirmed_previews = (
            db.query(
                func.count(ProgramImport.id),
                func.coalesce(func.sum(case((ProgramImport.status == "confirmed", 1), else_=0)), 0),
            )
            .join(User, User.id == ProgramImport.owner_user_id)
            .filter(
                User.is_coach.is_(False),
                User.is_admin.is_(False),
                (
                    User.telegram_user_id.is_(None)
                    | User.telegram_user_id.notin_(settings.admin_telegram_id_set)
                ),
                User.measurement_eligibility == "real_client",
                ProgramImport.created_at >= period_start,
                ProgramImport.created_at <= as_of,
                ProgramImport.expires_at <= as_of,
            )
            .one()
        )
    else:
        mature_previews = confirmed_previews = 0
    return {
        "scope": "client_valid_program_previews",
        "mature_previews": mature_previews,
        "confirmed_previews": confirmed_previews,
        "confirmation_rate_percent": (
            round(confirmed_previews * 100 / mature_previews, 1) if mature_previews else None
        ),
        "rejected_uploads_included": False,
    }


def _observed_import_metrics(
    db: Session, *, period_start: datetime, as_of: datetime
) -> dict[str, object]:
    """Aggregate observed keyed imports without exposing identities or source data.

    This is deliberately marked incomplete: validation before endpoint entry,
    telemetry failures and older clients are not fully observable.
    """
    groups: dict[tuple[int, str, str], list[AuditEvent]] = defaultdict(list)
    confirmations: dict[tuple[int, str, str], list[datetime]] = defaultdict(list)
    unkeyed: set[tuple[int, str]] = set()
    malformed = 0
    if settings.app_env == "prod":
        rows = (
            db.query(AuditEvent)
            .join(User, User.id == AuditEvent.actor_user_id)
            .filter(
                User.is_coach.is_(False),
                User.is_admin.is_(False),
                (
                    User.telegram_user_id.is_(None)
                    | User.telegram_user_id.notin_(settings.admin_telegram_id_set)
                ),
                User.measurement_eligibility == "real_client",
                AuditEvent.action.in_(
                    (
                        "import_measurement.attempt",
                        "import_measurement.confirmed",
                    )
                ),
                AuditEvent.created_at
                >= as_of - timedelta(days=settings.audit_event_retention_days),
                AuditEvent.created_at <= as_of,
            )
            .all()
        )
        confirmation_kinds = {
            "program": "program",
            "nutrition_diary": "nutrition",
            "nutrition_history": "nutrition",
            "nutrition_catalog": "nutrition",
            "workout_history": "workout_history",
        }
        for row in rows:
            if row.actor_user_id is None or not row.resource_id:
                malformed += 1
                continue
            if row.action != "import_measurement.attempt":
                kind = confirmation_kinds.get(row.resource_type)
                if kind:
                    confirmations[(row.actor_user_id, kind, row.resource_id)].append(row.created_at)
                continue
            details = row.details if isinstance(row.details, dict) else {}
            kind = details.get("kind")
            outcome = details.get("outcome")
            keyed = details.get("keyed")
            if (
                row.resource_type != "import_attempt"
                or kind not in {"program", "nutrition", "workout_history", "shared_program"}
                or outcome not in {"preview", "rejected", "completed", "duplicate"}
                or (kind == "shared_program" and outcome == "preview")
                or (kind != "shared_program" and outcome in {"completed", "duplicate"})
                or not isinstance(keyed, bool)
            ):
                malformed += 1
                continue
            if not keyed:
                if row.created_at >= period_start:
                    unkeyed.add((row.actor_user_id, row.resource_id))
                continue
            groups[(row.actor_user_id, row.resource_id, kind)].append(row)

    mature = completed = censored = ambiguous = duplicate = client_rejections = 0
    mature_accounts: set[int] = set()
    completed_weeks: set[date] = set()
    for (actor, _attempt, kind), events in groups.items():
        start = min(event.created_at for event in events)
        if start < period_start:
            continue
        deadline = start + timedelta(hours=24)
        if deadline > as_of:
            censored += 1
            continue
        drafts: set[str] = set()
        invalid_draft = False
        for event in events:
            if event.details.get("outcome") != "preview" or event.created_at >= deadline:
                continue
            draft_id = event.details.get("draft_id")
            if not isinstance(draft_id, str) or not draft_id:
                invalid_draft = True
                break
            drafts.add(draft_id)
        if invalid_draft or len(drafts) > 1:
            ambiguous += 1
            continue
        direct_completed = kind == "shared_program" and any(
            event.details.get("outcome") == "completed" and event.created_at < deadline
            for event in events
        )
        direct_duplicate = kind == "shared_program" and any(
            event.details.get("outcome") == "duplicate" and event.created_at < deadline
            for event in events
        )
        if direct_duplicate and not direct_completed:
            duplicate += 1
            continue
        mature += 1
        mature_accounts.add(actor)
        week_start = start.date() - timedelta(days=start.weekday())
        if (
            datetime.combine(week_start, time.min) >= period_start
            and datetime.combine(week_start + timedelta(days=7), time.min) <= as_of
        ):
            completed_weeks.add(week_start)
        if (
            not drafts
            and not direct_completed
            and any(
                event.details.get("source") == "client_validation"
                and event.details.get("outcome") == "rejected"
                and event.created_at < deadline
                for event in events
            )
        ):
            client_rejections += 1
        if direct_completed:
            completed += 1
        elif drafts:
            draft_id = next(iter(drafts))
            if any(
                start <= occurred < deadline
                for occurred in confirmations.get((actor, kind, draft_id), [])
            ):
                completed += 1
    return {
        "scope": "observed_keyed_imports_24h",
        "sample_status": (
            "ENOUGH_OBSERVED_DATA"
            if len(mature_accounts) >= PREFERRED_REAL_ACCOUNT_COUNT
            and len(completed_weeks) >= MINIMUM_COMPLETED_WEEKLY_COHORTS
            else "NOT_ENOUGH_DATA"
        ),
        "mature_attempts": mature,
        "mature_accounts": len(mature_accounts),
        "completed_weekly_cohorts": len(completed_weeks),
        "completed_attempts": completed,
        "censored_attempts": censored,
        "unkeyed_attempts": len(unkeyed),
        "ambiguous_attempts": ambiguous,
        "duplicate_attempts": duplicate,
        "client_rejected_attempts": client_rejections,
        "malformed_events": malformed,
        "observed_completion_percent": round(completed * 100 / mature, 1) if mature else None,
        "coverage_complete": False,
    }


def _recovery_timezone_name(user: User) -> str:
    raw_timezone = getattr(getattr(user, "profile", None), "timezone", None)
    return raw_timezone if raw_timezone and is_valid_timezone(raw_timezone) else "UTC"


def _nutrition_repeat_metrics(
    db: Session,
    *,
    eligible_users: list[User],
    period_start: datetime,
    period_end: datetime,
) -> _NutritionRepeatMetrics:
    user_ids = [user.id for user in eligible_users]
    if not user_ids:
        return {
            "eligible_opportunities": 0,
            "confirmed_repeats": 0,
            "repeat_rate_percent": None,
            "preview_count": 0,
            "confirmed_preview_count": 0,
            "preview_to_confirmed_percent": None,
            "median_seconds": None,
            "persistence_failures": 0,
            "persistence_failure_rate_percent": None,
            "duplicate_prevention_count": 0,
        }

    previews = (
        db.query(FoodDiaryRepeatPreview)
        .filter(
            FoodDiaryRepeatPreview.user_id.in_(user_ids),
            FoodDiaryRepeatPreview.created_at >= period_start,
            FoodDiaryRepeatPreview.created_at <= period_end,
        )
        .all()
    )
    preview_by_id = {preview.id: preview for preview in previews}
    operations = (
        db.query(FoodDiaryCopyOperation)
        .filter(
            FoodDiaryCopyOperation.user_id.in_(user_ids),
            FoodDiaryCopyOperation.preview_id.in_(list(preview_by_id)),
            FoodDiaryCopyOperation.created_at >= period_start,
            FoodDiaryCopyOperation.created_at <= period_end,
        )
        .all()
        if preview_by_id
        else []
    )
    durations = [
        (operation.created_at - preview_by_id[operation.preview_id].created_at).total_seconds()
        for operation in operations
        if operation.preview_id in preview_by_id
        and operation.created_at >= preview_by_id[operation.preview_id].created_at
    ]
    confirmed_repeats = len(operations)
    eligible_opportunities = len(previews)
    persistence_failures = sum(preview.persistence_failure_count for preview in previews)
    persistence_attempts = confirmed_repeats + persistence_failures
    duplicate_prevention_count = sum(operation.replay_count or 0 for operation in operations)
    return {
        "eligible_opportunities": eligible_opportunities,
        "confirmed_repeats": confirmed_repeats,
        "repeat_rate_percent": (
            round(confirmed_repeats * 100 / eligible_opportunities, 1)
            if eligible_opportunities
            else None
        ),
        "preview_count": eligible_opportunities,
        "confirmed_preview_count": confirmed_repeats,
        "preview_to_confirmed_percent": (
            round(confirmed_repeats * 100 / eligible_opportunities, 1)
            if eligible_opportunities
            else None
        ),
        "median_seconds": median(durations) if durations else None,
        "persistence_failures": persistence_failures,
        "persistence_failure_rate_percent": (
            round(persistence_failures * 100 / persistence_attempts, 1)
            if persistence_attempts
            else None
        ),
        "duplicate_prevention_count": duplicate_prevention_count,
    }


def _recovery_metrics(
    db: Session,
    *,
    eligible_users: list[User],
    period_start: datetime,
    now: datetime,
    retention_cutoff: datetime,
) -> _RecoveryMetrics:
    """Calculate instance-level recovery facts without exposing identifiers."""

    user_by_id = {user.id: user for user in eligible_users}
    missed_instances: dict[int, tuple[int, datetime]] = {}
    missed_rows = (
        db.query(LifecycleMilestone)
        .join(UserWorkout, UserWorkout.id == LifecycleMilestone.workout_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            LifecycleMilestone.user_id.in_(user_by_id),
            UserProgram.user_id == LifecycleMilestone.user_id,
            LifecycleMilestone.milestone_type == "workout_missed",
            LifecycleMilestone.workout_id.is_not(None),
            LifecycleMilestone.missed_at.is_not(None),
            LifecycleMilestone.missed_at >= period_start,
            LifecycleMilestone.missed_at <= now,
            LifecycleMilestone.missed_at >= retention_cutoff,
            LifecycleMilestone.schema_version.in_(LIFECYCLE_MILESTONE_SCHEMA_VERSIONS),
            LifecycleMilestone.surface == "server",
            LifecycleMilestone.server_confirmed.is_(True),
            LifecycleMilestone.authoritative_outcome_status == "confirmed",
        )
        .order_by(LifecycleMilestone.missed_at.asc(), LifecycleMilestone.id.asc())
        .all()
        if user_by_id
        else []
    )
    for row in missed_rows:
        if row.workout_id is not None and row.missed_at is not None:
            missed_instances.setdefault(row.workout_id, (row.user_id, row.missed_at))

    # A currently outstanding missed workout has no ledger row until the user
    # confirms an action, so derive it from the authoritative schedule too.
    for user in eligible_users:
        for workout in recoverable_missed_workouts(db, user):
            if workout.id in missed_instances:
                continue
            missed_at = missed_at_for_workout(workout, user)
            if period_start <= missed_at <= now:
                missed_instances[workout.id] = (user.id, missed_at)

    recovery_rows = (
        db.query(LifecycleMilestone)
        .join(UserWorkout, UserWorkout.id == LifecycleMilestone.workout_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            LifecycleMilestone.user_id.in_(user_by_id),
            UserProgram.user_id == LifecycleMilestone.user_id,
            LifecycleMilestone.milestone_type == "recovery_action_confirmed",
            LifecycleMilestone.workout_id.is_not(None),
            LifecycleMilestone.missed_at.is_not(None),
            LifecycleMilestone.occurred_at >= period_start,
            LifecycleMilestone.occurred_at <= now,
            LifecycleMilestone.occurred_at >= retention_cutoff,
            LifecycleMilestone.schema_version.in_(LIFECYCLE_MILESTONE_SCHEMA_VERSIONS),
            LifecycleMilestone.surface == "server",
            LifecycleMilestone.server_confirmed.is_(True),
            LifecycleMilestone.authoritative_outcome_status == "confirmed",
        )
        .order_by(LifecycleMilestone.occurred_at.asc(), LifecycleMilestone.id.asc())
        .all()
        if user_by_id
        else []
    )
    confirmed_recoveries: dict[int, LifecycleMilestone] = {}
    for row in recovery_rows:
        if row.workout_id is None or row.missed_at is None:
            continue
        if not row.missed_at <= row.occurred_at <= row.missed_at + timedelta(days=7):
            continue
        confirmed_recoveries.setdefault(row.workout_id, row)

    recovery_workout_ids = set(confirmed_recoveries)
    workout_rows = (
        db.query(UserWorkout, UserProgram)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(UserWorkout.id.in_(recovery_workout_ids))
        .all()
        if recovery_workout_ids
        else []
    )
    completed_by_id: dict[int, datetime] = {}
    for workout, program in workout_rows:
        account = user_by_id.get(program.user_id)
        if account is None or workout.status != "completed" or workout.completed_at is None:
            continue
        completed_by_id[workout.id] = local_naive_to_utc_naive(
            workout.completed_at,
            _recovery_timezone_name(account),
        )

    mature_missed_instances = {
        workout_id
        for workout_id, (_, missed_at) in missed_instances.items()
        if missed_at + timedelta(days=7) <= now
    }
    mature_recoveries = {
        workout_id: recovery
        for workout_id, recovery in confirmed_recoveries.items()
        if recovery.occurred_at + timedelta(days=7) <= now
    }
    recovered_missed_instances = set(confirmed_recoveries).intersection(mature_missed_instances)
    completion_denominator = len(mature_recoveries)
    completion_numerator = sum(
        1
        for workout_id, recovery in mature_recoveries.items()
        if workout_id in completed_by_id
        and recovery.occurred_at
        <= completed_by_id[workout_id]
        <= recovery.occurred_at + timedelta(days=7)
    )
    recovery_durations = [
        (recovery.occurred_at - recovery.missed_at).total_seconds()
        for recovery in confirmed_recoveries.values()
        if recovery.missed_at is not None
    ]
    return {
        "missed_denominator": len(mature_missed_instances),
        "missed_numerator": len(recovered_missed_instances),
        "completion_denominator": completion_denominator,
        "completion_numerator": completion_numerator,
        "recovery_count": len(confirmed_recoveries),
        "median_recovery_seconds": median(recovery_durations) if recovery_durations else None,
    }


def _reconcile_rows(
    db: Session,
    *,
    rows: list[LifecycleMilestone],
    retention_cutoff: datetime,
) -> tuple[dict[str, object], set[int]]:
    """Reconcile persisted lifecycle facts without returning account identity.

    The ledger is server-owned and constrained, so most counters should remain
    zero.  Keeping the checks in the report makes a broken import, legacy row or
    failed cleanup visible instead of silently turning it into KPI evidence.
    """

    fresh_rows = [row for row in rows if row.occurred_at >= retention_cutoff]
    row_user_ids = {int(row.user_id) for row in rows}
    known_users = (
        db.query(
            User.id,
            User.is_coach,
            User.is_admin,
            User.measurement_eligibility,
            User.telegram_user_id,
        )
        .filter(User.id.in_(row_user_ids))
        .all()
        if row_user_ids
        else []
    )
    user_roles = {
        int(user_id): (
            bool(is_coach),
            bool(is_admin) or telegram_id in settings.admin_telegram_id_set,
            str(measurement_eligibility),
        )
        for user_id, is_coach, is_admin, measurement_eligibility, telegram_id in known_users
    }

    program_ids = {int(row.program_id) for row in fresh_rows if row.program_id is not None}
    workout_ids = {int(row.workout_id) for row in fresh_rows if row.workout_id is not None}
    program_rows = (
        db.query(UserProgram.id, UserProgram.user_id).filter(UserProgram.id.in_(program_ids)).all()
        if program_ids
        else []
    )
    program_owners = {int(program_id): int(user_id) for program_id, user_id in program_rows}
    workout_rows = (
        db.query(UserWorkout.id, UserWorkout.user_program_id, UserProgram.user_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(UserWorkout.id.in_(workout_ids))
        .all()
        if workout_ids
        else []
    )
    workout_context = {
        int(workout_id): (int(program_id), int(user_id))
        for workout_id, program_id, user_id in workout_rows
    }

    duplicate_counts = Counter(
        (row.user_id, row.milestone_type, row.occurred_at) for row in fresh_rows
    )
    duplicate_milestones = sum(count - 1 for count in duplicate_counts.values() if count > 1)
    malformed_schema_versions = sum(
        1 for row in fresh_rows if row.schema_version not in LIFECYCLE_MILESTONE_SCHEMA_VERSIONS
    )
    post_deletion_milestones = sum(1 for row in rows if row.user_id not in user_roles)
    retention_expired_milestones = sum(1 for row in rows if row.occurred_at < retention_cutoff)
    demo_test_contamination = 0
    client_success_without_server = 0
    unauthorized_cross_account_outcomes = 0
    invalid_milestones = 0
    authoritative_row_ids: set[int] = set()

    for row in fresh_rows:
        role = user_roles.get(row.user_id)
        is_role_account = role is not None and (role[0] or role[1])
        is_measurement_excluded = role is not None and role[2] != "real_client"
        if is_role_account or is_measurement_excluded:
            demo_test_contamination += 1

        client_only = (
            row.surface != "server"
            or not row.server_confirmed
            or row.authoritative_outcome_status != "confirmed"
        )
        if client_only:
            client_success_without_server += 1

        cross_account = False
        if row.program_id is not None and program_owners.get(row.program_id) != row.user_id:
            cross_account = True
        if row.workout_id is not None:
            context = workout_context.get(row.workout_id)
            if (
                context is None
                or context[1] != row.user_id
                or (row.program_id is not None and context[0] != row.program_id)
            ):
                cross_account = True
        if cross_account:
            unauthorized_cross_account_outcomes += 1

        valid_server_row = (
            row.milestone_type in LIFECYCLE_MILESTONE_TYPES
            and row.schema_version in LIFECYCLE_MILESTONE_SCHEMA_VERSIONS
            and not client_only
            and role is not None
            and not is_role_account
            and not is_measurement_excluded
            and not cross_account
        )
        if not valid_server_row:
            invalid_milestones += 1
        else:
            authoritative_row_ids.add(int(row.id))

    total_milestones = len(fresh_rows)
    authoritative_success_count = len(authoritative_row_ids)
    authoritative_success_rate_percent = (
        round(authoritative_success_count * 100 / total_milestones, 1) if total_milestones else None
    )
    return (
        {
            "total_milestones": total_milestones,
            "authoritative_success_count": authoritative_success_count,
            "authoritative_success_rate_percent": authoritative_success_rate_percent,
            "duplicate_milestones": duplicate_milestones,
            # Web and TMA intentionally share this server-side key.  A
            # persisted duplicate is therefore the observable reconciliation
            # signal for a duplicate authoritative emission.
            "duplicate_web_tma_outcomes": duplicate_milestones,
            "demo_test_contamination": demo_test_contamination,
            "client_success_without_server": client_success_without_server,
            "post_deletion_milestones": post_deletion_milestones,
            "unauthorized_cross_account_outcomes": unauthorized_cross_account_outcomes,
            "malformed_schema_versions": malformed_schema_versions,
            "retention_expired_milestones": retention_expired_milestones,
            "invalid_milestones": invalid_milestones,
        },
        authoritative_row_ids,
    )


def _quality_report(
    db: Session,
    *,
    eligible_users: list[User],
    events: dict[int, _UserEvents],
    cohort_since_msk: datetime,
    now: datetime,
    reconciliation: dict[str, object],
) -> dict[str, object]:
    impossible_order = 0
    for user in eligible_users:
        user_events = events[user.id]
        registration_at = _registration_at_utc(user)
        first_program = (
            user_events["program_activated"][0] if user_events["program_activated"] else None
        )
        first_start = user_events["workout_started"][0] if user_events["workout_started"] else None
        first_complete = (
            user_events["workout_completed"][0] if user_events["workout_completed"] else None
        )
        zone, _ = _report_timezone(user)
        registration_day = _local_date(registration_at, zone)
        impossible_order += sum(
            1
            for kind, values in user_events.items()
            for value in values
            if (
                value > now + timedelta(minutes=5)
                or (
                    value < registration_at
                    and not (
                        kind in {"nutrition_entry_confirmed", "weekly_review_completed"}
                        and _local_date(value, zone) == registration_day
                    )
                )
            )
        )
        if first_program is not None and first_program < registration_at:
            impossible_order += 1
        if first_start is not None and (
            first_start < registration_at
            or (first_program is not None and first_start < first_program)
        ):
            impossible_order += 1
        if first_complete is not None and (
            first_complete < registration_at
            or (first_start is not None and first_complete < first_start)
        ):
            impossible_order += 1

    excluded_role_accounts = (
        db.query(User.id)
        .filter(
            User.created_at >= cohort_since_msk,
            User.created_at <= now_msk_naive(),
            (
                User.is_coach.is_(True)
                | User.is_admin.is_(True)
                | User.telegram_user_id.in_(settings.admin_telegram_id_set)
            ),
        )
        .count()
    )
    timezone_fallback_accounts = sum(1 for user in eligible_users if _report_timezone(user)[1])
    status = (
        "attention"
        if any(
            (
                reconciliation["duplicate_milestones"],
                reconciliation["duplicate_web_tma_outcomes"],
                impossible_order,
                reconciliation["demo_test_contamination"],
                reconciliation["client_success_without_server"],
                reconciliation["post_deletion_milestones"],
                reconciliation["unauthorized_cross_account_outcomes"],
                reconciliation["malformed_schema_versions"],
                reconciliation["retention_expired_milestones"],
                reconciliation["invalid_milestones"],
            )
        )
        else "clean"
    )
    return {
        "status": status,
        **reconciliation,
        "impossible_order": impossible_order,
        "excluded_role_accounts": excluded_role_accounts,
        "timezone_fallback_accounts": timezone_fallback_accounts,
    }


def lifecycle_funnel_report(db: Session, *, period_days: int) -> dict[str, object]:
    if period_days < 7 or period_days > settings.lifecycle_aggregate_retention_days:
        raise ValueError(
            f"period_days must be between 7 and {settings.lifecycle_aggregate_retention_days}"
        )

    now_aware = datetime.now(UTC)
    now = now_aware.replace(tzinfo=None)
    cohort_until_msk = now_msk_naive()
    cohort_since_msk = cohort_until_msk - timedelta(days=period_days)
    users = (
        db.query(User)
        .options(joinedload(User.profile))
        .filter(
            User.created_at >= cohort_since_msk,
            User.created_at <= cohort_until_msk,
            User.is_coach.is_(False),
            User.is_admin.is_(False),
            (
                User.telegram_user_id.is_(None)
                | User.telegram_user_id.notin_(settings.admin_telegram_id_set)
            ),
            User.measurement_eligibility == "real_client",
        )
        .order_by(User.created_at.asc(), User.id.asc())
        .all()
        if settings.app_env == "prod"
        else []
    )
    scenario_accounts = {
        user.id: (_registration_at_utc(user), _report_timezone(user)[0])
        for user in users
        if user.is_active
    }
    if settings.app_env == "prod":
        for uid, created, timezone in (
            db.query(User.id, User.created_at, UserProfile.timezone)
            .outerjoin(UserProfile, UserProfile.user_id == User.id)
            .filter(
                User.created_at.between(cohort_since_msk, cohort_until_msk),
                User.is_coach.is_(True),
                User.is_active.is_(True),
                User.is_admin.is_(False),
                User.measurement_eligibility == "real_client",
                User.telegram_user_id.is_(None)
                | User.telegram_user_id.notin_(settings.admin_telegram_id_set),
            )
        ):
            scenario_accounts[uid] = (
                local_naive_to_utc_naive(created, DEFAULT_TIMEZONE),
                get_timezone(timezone)
                if timezone and is_valid_timezone(timezone)
                else ZoneInfo("UTC"),
            )
    user_ids = [user.id for user in users]
    coach = aliased(User)
    linked = (
        select(CoachClient.id)
        .join(coach, coach.id == CoachClient.coach_user_id)
        .where(
            CoachClient.client_user_id == User.id,
            CoachClient.status == "active",
            func.coalesce(CoachClient.operational_status, "active") == "active",
            CoachClient.ended_at.is_(None),
            coach.is_coach.is_(True),
            coach.is_active.is_(True),
            coach.is_admin.is_(False),
            coach.measurement_eligibility == "real_client",
            coach.telegram_user_id.is_(None)
            | coach.telegram_user_id.notin_(settings.admin_telegram_id_set),
        )
        .correlate(User)
        .exists()
    )
    recovery_rows = (
        db.query(User, linked)
        .options(joinedload(User.profile))
        .filter(
            User.created_at <= cohort_until_msk,
            User.is_coach.is_(False),
            User.is_admin.is_(False),
            (
                User.telegram_user_id.is_(None)
                | User.telegram_user_id.notin_(settings.admin_telegram_id_set)
            ),
            User.measurement_eligibility == "real_client",
        )
        .order_by(User.id.asc())
        .all()
        if settings.app_env == "prod"
        else []
    )
    recovery_accounts = [account for account, _ in recovery_rows]
    coached = frozenset(
        account.id for account, linked_now in recovery_rows if linked_now and account.is_active
    )
    all_rows = (
        db.query(LifecycleMilestone)
        .order_by(LifecycleMilestone.user_id.asc(), LifecycleMilestone.occurred_at.asc())
        .all()
        if settings.app_env == "prod"
        else []
    )
    retention_cutoff = now - timedelta(days=settings.lifecycle_milestone_retention_days)
    reconciliation, authoritative_row_ids = _reconcile_rows(
        db,
        rows=all_rows,
        retention_cutoff=retention_cutoff,
    )
    rows = [
        row
        for row in all_rows
        if row.user_id in user_ids
        and row.occurred_at >= retention_cutoff
        and row.id in authoritative_row_ids
    ]
    events: dict[int, _UserEvents] = defaultdict(_empty_events)
    for row in rows:
        if row.user_id in user_ids and row.milestone_type in LIFECYCLE_MILESTONE_TYPES:
            events[row.user_id][row.milestone_type].append(row.occurred_at)

    workout_start_ids = {
        (row.user_id, row.occurred_at): row.workout_id
        for row in rows
        if row.milestone_type == "workout_started"
    }
    identified_completions: dict[int, list[tuple[int, datetime]]] = defaultdict(list)
    workout_completion_times: dict[tuple[int, int], list[datetime]] = defaultdict(list)
    for row in rows:
        if row.milestone_type == "workout_completed" and row.workout_id is not None:
            workout_completion_times[(row.user_id, row.workout_id)].append(row.occurred_at)
            identified_completions[row.user_id].append((row.workout_id, row.occurred_at))

    # Read only timing metadata, not check-in summaries, notes or health fields.
    check_ins: dict[int, list[tuple[datetime, str, datetime | None]]] = defaultdict(list)
    if user_ids:
        timing_rows = (
            db.query(
                WeeklyCheckIn.user_id,
                WeeklyCheckIn.created_at,
                WeeklyCheckIn.timezone,
                WeeklyCheckIn.progress_action_completed_at,
            )
            .filter(
                WeeklyCheckIn.user_id.in_(user_ids),
                WeeklyCheckIn.status == "completed",
                WeeklyCheckIn.created_at >= cohort_since_msk - timedelta(days=2),
                WeeklyCheckIn.created_at <= cohort_until_msk + timedelta(days=2),
            )
            .all()
        )
        for user_id, created_at, timezone_name, completed_at in timing_rows:
            check_ins[user_id].append((created_at, timezone_name, completed_at))

    unattributed_weekly_reviews = 0
    cohort_accounts_outside_milestone_retention = 0
    activation_count = 0
    activation_denominator = 0
    first_useful_times: list[float] = []
    first_useful_users: set[int] = set()
    first_workout_completed = 0
    one_or_more = two_or_more = 0
    legacy_first_workout_unattributed = 0
    first_week_users: list[int] = []
    first_week_value = 0
    d1_denominator = d1_return = 0
    d7_denominator = d7_return = 0
    d30_denominator = d30_return = 0
    nutrition_denominator = nutrition_repeat = 0
    weekly_denominator = weekly_loop = 0
    progress_action_denominator = progress_action_completed = 0
    progress_action_times: list[float] = []
    complete_week_starts: set[date] = set()

    for user in users:
        # Keep future-dated facts in data-quality checks, but never count them as outcomes.
        user_events = {
            kind: [value for value in values if value <= now]
            for kind, values in events[user.id].items()
        }
        registration_at = _registration_at_utc(user)
        zone, _timezone_fallback = _report_timezone(user)
        registration_day = _local_date(registration_at, zone)
        # Daily milestones are stored at the beginning of the local day.
        # The account is observable only if that whole day is still retained.
        registration_day_start = local_naive_to_utc_naive(
            datetime.combine(registration_day, time.min), zone.key
        )
        if registration_day_start < retention_cutoff:
            cohort_accounts_outside_milestone_retention += 1
            continue
        now_local_day = now_aware.astimezone(zone).date()

        onboarding_at = _first_after(user_events["onboarding_completed"], registration_at)
        program_at = _first_after(user_events["program_activated"], registration_at)
        useful_at = _first_program_backed_start(user_events, not_before=registration_at)
        activation_ready = (
            onboarding_at is not None
            and program_at is not None
            and useful_at is not None
            and onboarding_at <= registration_at + timedelta(hours=24)
            and program_at <= registration_at + timedelta(hours=24)
            and useful_at <= registration_at + timedelta(hours=24)
        )
        if registration_at + timedelta(hours=24) <= now:
            activation_denominator += 1
            if activation_ready:
                activation_count += 1

        if useful_at is not None:
            first_useful_times.append((useful_at - registration_at).total_seconds())
            if useful_at + timedelta(hours=72) <= now:
                first_workout_id = workout_start_ids.get((user.id, useful_at))
                if first_workout_id is None:
                    legacy_first_workout_unattributed += 1
                else:
                    first_useful_users.add(user.id)
                    completions = workout_completion_times[(user.id, first_workout_id)]
                    if any(
                        useful_at <= value <= useful_at + timedelta(hours=72)
                        for value in completions
                    ):
                        first_workout_completed += 1

        first_week_matured = registration_at + timedelta(days=7) <= now
        if first_week_matured:
            first_week_users.append(user.id)
            complete_week_starts.add(registration_day - timedelta(days=registration_day.weekday()))
            week_end = registration_at + timedelta(days=7)
            distinct_workouts = {
                workout_id
                for workout_id, occurred in identified_completions[user.id]
                if registration_at <= occurred < week_end
            }
            one_or_more += int(bool(distinct_workouts))
            two_or_more += int(len(distinct_workouts) >= 2)
            completed_workout = any(
                _in_window(value, registration_at, week_end)
                for value in user_events["workout_completed"]
            )
            additional_action = any(
                _in_first_use_window(milestone_type, value, registration_at, zone, 7)
                for milestone_type in (
                    "nutrition_entry_confirmed",
                    "weekly_review_completed",
                    "recovery_action_confirmed",
                    "progress_next_action_completed",
                )
                for value in user_events[milestone_type]
            )
            meaningful_days = _window_dates(
                user_events,
                registration_at=registration_at,
                zone=zone,
                duration_days=7,
            )
            if completed_workout and additional_action and len(meaningful_days) >= 2:
                first_week_value += 1

        for offset, target in ((1, "d1"), (7, "d7"), (30, "d30")):
            if registration_day + timedelta(days=offset) >= now_local_day:
                continue
            target_day = registration_day + timedelta(days=offset)
            returned = any(
                _local_date(value, zone) == target_day
                for milestone_type in MEANINGFUL_MILESTONE_TYPES
                for value in user_events[milestone_type]
            )
            if target == "d1":
                d1_denominator += 1
                d1_return += int(returned)
            elif target == "d7":
                d7_denominator += 1
                d7_return += int(returned)
            else:
                d30_denominator += 1
                d30_return += int(returned)

        nutrition_dates = {
            _local_date(value, zone)
            for value in user_events["nutrition_entry_confirmed"]
            if _in_first_use_window("nutrition_entry_confirmed", value, registration_at, zone, 7)
        }
        if first_week_matured and nutrition_dates:
            nutrition_denominator += 1
            nutrition_repeat += int(len(nutrition_dates) >= 2)

        if first_week_matured:
            week_end = registration_at + timedelta(days=7)
            actual_reviews: list[tuple[datetime, str, datetime | None]] = []
            ambiguous_review = False
            for created_at, review_timezone, completed_at in check_ins[user.id]:
                review_at = _unambiguous_local_to_utc(created_at, review_timezone)
                if review_at is None:
                    # Consider only wall times that could overlap this UTC window.
                    if (
                        registration_at - timedelta(days=1)
                        <= created_at
                        <= week_end + timedelta(days=1)
                    ):
                        ambiguous_review = True
                elif _in_window(review_at, registration_at, week_end):
                    actual_reviews.append((review_at, review_timezone, completed_at))
            has_daily_review = any(
                _in_first_use_window("weekly_review_completed", value, registration_at, zone, 7)
                for value in user_events["weekly_review_completed"]
            )
            if ambiguous_review or (has_daily_review and not actual_reviews):
                unattributed_weekly_reviews += 1
                continue
            if actual_reviews:
                review_at, review_timezone, completed_at = min(
                    actual_reviews, key=lambda row: row[0]
                )
                action_at = (
                    _unambiguous_local_to_utc(completed_at, review_timezone)
                    if completed_at is not None
                    else None
                )
                if completed_at is not None and (
                    action_at is None
                    or action_at < review_at
                    or action_at not in user_events["progress_next_action_completed"]
                ):
                    # The action may have been recorded after a timezone change.
                    unattributed_weekly_reviews += 1
                    continue
                progress_action_denominator += 1
                if action_at is not None and _in_window(action_at, review_at, week_end):
                    progress_action_completed += 1
                    progress_action_times.append((action_at - review_at).total_seconds())
                    weekly_loop += 1
            weekly_denominator += 1

    cohort_size = len(users)
    recovery_metrics = _recovery_metrics(
        db,
        eligible_users=recovery_accounts,
        period_start=now - timedelta(days=period_days),
        now=now,
        retention_cutoff=retention_cutoff,
    )
    repeat_metrics = _nutrition_repeat_metrics(
        db,
        eligible_users=users,
        period_start=cohort_since_msk,
        period_end=now_msk_naive(),
    )
    weekly_activity = _weekly_activity(
        recovery_accounts,
        [row for row in all_rows if row.id in authoritative_row_ids],
        now=now_aware,
        coached=coached,
    )
    quality = _quality_report(
        db,
        eligible_users=users,
        events=events,
        cohort_since_msk=cohort_since_msk,
        now=now,
        reconciliation=reconciliation,
    )
    complete_weekly_cohorts = len(complete_week_starts)
    sample_ready = (
        complete_weekly_cohorts >= MINIMUM_COMPLETED_WEEKLY_COHORTS
        and cohort_size - cohort_accounts_outside_milestone_retention
        >= PREFERRED_REAL_ACCOUNT_COUNT
    )
    sample_status = "READY_FOR_EFFECT_REVIEW" if sample_ready else "INSUFFICIENT_SAMPLE"
    sample_note = (
        "Есть минимум четыре полные недельные когорты и предпочтительный объём в 100 реальных аккаунтов; "
        "это только готовность к проверке эффекта, а не доказательство uplift."
        if sample_ready
        else "Недостаточно выборки: нужны минимум четыре полные недельные когорты и предпочтительно 100 реальных аккаунтов; "
        "процентные значения остаются описательными."
    )
    effect_status = "NOT_YET_PROVEN"
    effect_note = (
        "Эффект можно оценивать только после baseline и минимум четырёх полных недельных когорт; "
        "текущий отчёт показывает факты без проверки значимости."
    )

    kpis = [
        _kpi(
            key="activation_rate",
            numerator=activation_count,
            denominator=activation_denominator,
            cohort_size=cohort_size,
            window="после регистрации, полные первые 24 часа",
        ),
        _kpi(
            key="time_to_first_useful_action",
            numerator=len(first_useful_times),
            denominator=cohort_size,
            cohort_size=cohort_size,
            window="от регистрации до первой начатой тренировки",
            median_seconds=median(first_useful_times) if first_useful_times else None,
        ),
        _kpi(
            key="first_workout_completion_rate",
            numerator=first_workout_completed,
            denominator=len(first_useful_users),
            cohort_size=cohort_size,
            window="первая начатая тренировка, полное окно 72 часа",
        ),
        _kpi(
            key="first_week_value_rate",
            numerator=first_week_value,
            denominator=len(first_week_users),
            cohort_size=cohort_size,
            window="первые 7 дней, только полные окна",
        ),
        _kpi(
            key="d1_meaningful_return",
            numerator=d1_return,
            denominator=d1_denominator,
            cohort_size=cohort_size,
            window="следующий календарный день",
        ),
        _kpi(
            key="d7_meaningful_return",
            numerator=d7_return,
            denominator=d7_denominator,
            cohort_size=cohort_size,
            window="седьмой календарный день",
        ),
        _kpi(
            key="d30_meaningful_return",
            numerator=d30_return,
            denominator=d30_denominator,
            cohort_size=cohort_size,
            window="тридцатый календарный день",
        ),
        _kpi(
            key="missed_workout_recovery_conversion",
            numerator=recovery_metrics["missed_numerator"],
            denominator=recovery_metrics["missed_denominator"],
            cohort_size=len(recovery_accounts),
            window="тот же пропущенный экземпляр, полное окно 7 дней после missed_at",
        ),
        _kpi(
            key="recovery_to_completion_rate",
            numerator=recovery_metrics["completion_numerator"],
            denominator=recovery_metrics["completion_denominator"],
            cohort_size=len(recovery_accounts),
            window="тот же восстановленный экземпляр, полное окно 7 дней",
        ),
        _kpi(
            key="time_to_recovery",
            numerator=recovery_metrics["recovery_count"],
            denominator=recovery_metrics["recovery_count"],
            cohort_size=len(recovery_accounts),
            window="от missed_at до серверного подтверждения восстановления",
            median_seconds=(
                float(recovery_metrics["median_recovery_seconds"])
                if recovery_metrics["median_recovery_seconds"] is not None
                else None
            ),
            include_rate=False,
        ),
        _kpi(
            key="nutrition_repeat_rate",
            numerator=nutrition_repeat,
            denominator=nutrition_denominator,
            cohort_size=cohort_size,
            window="минимум два календарных дня записи питания в первые 7 дней",
        ),
        _kpi(
            key="progress_next_action_completion_rate",
            numerator=progress_action_completed,
            denominator=progress_action_denominator,
            cohort_size=cohort_size,
            window="серверное подтверждение выбранного шага после недельного обзора, первые 7 дней",
            median_seconds=median(progress_action_times) if progress_action_times else None,
        ),
        _kpi(
            key="weekly_loop_completion",
            numerator=weekly_loop,
            denominator=weekly_denominator,
            cohort_size=cohort_size,
            window="недельный обзор и выбранный шаг подтверждены в первые 7 дней",
        ),
    ]

    coverage_note = (
        "Когортные KPI считают серверно подтверждённые агрегаты по новым аккаунтам-клиентам; "
        "показатели восстановления — по всем доступным клиентским аккаунтам за период. Демо-сессии не создают "
        "аккаунты и события; root- и trainer-аккаунты исключены. D1/D7/D30 и recovery используют "
        "часовой пояс профиля, а при его отсутствии — UTC. Raw events, идентификаторы и данные "
        "питания в отчёт не попадают. Repeat-метрики используют только серверные preview/confirmation "
        "факты и не включают названия, количества или nutrient payload."
    )
    exclusions = [
        "root/admin и trainer-аккаунты",
        "demo/test/staging/synthetic/load/technical данные вне production client-когорты",
        "просмотры, открытия, показы, неуспешные отправки и неподтверждённые preview",
        "устаревшие account-level milestones старше настроенного retention window",
    ]
    if settings.app_env != "prod":
        coverage_note = (
            "Отчёт доступен только в production: non-production окружение исключено fail-closed, "
            "чтобы demo/test/staging данные не попали в KPI."
        )
        exclusions.insert(0, "любые аккаунты и события non-production окружений")

    return {
        "period_days": period_days,
        "observed_day_one_repeat_v1": observed_repeat(
            db, scenario_accounts, rows, cohort_since_msk, cohort_until_msk, now, retention_cutoff
        ),
        "cohort_since": now_aware - timedelta(days=period_days),
        "cohort_until": now_aware,
        "as_of": now_aware,
        "milestone_retention_days": settings.lifecycle_milestone_retention_days,
        "aggregate_retention_days": settings.lifecycle_aggregate_retention_days,
        "cohort_size": cohort_size,
        "legacy_first_workout_unattributed": legacy_first_workout_unattributed,
        "cohort_accounts_outside_milestone_retention": cohort_accounts_outside_milestone_retention,
        "unattributed_weekly_reviews": unattributed_weekly_reviews,
        "complete_weekly_cohorts": complete_weekly_cohorts,
        "sample_status": sample_status,
        "sample_note": sample_note,
        "eligible_real_account_count": cohort_size,
        "recovery_eligible_real_account_count": len(recovery_accounts),
        "nutrition_repeat_metrics": repeat_metrics,
        "weekly_activity": weekly_activity,
        "first_week_workouts": {
            "eligible_accounts": len(first_week_users),
            "completed_one_or_more": one_or_more if first_week_users else None,
            "completed_two_or_more": two_or_more if first_week_users else None,
            "second_among_first_percent": round(100 * two_or_more / one_or_more, 1)
            if one_or_more
            else None,
        },
        "program_import_metrics": _program_import_metrics(
            db, period_start=cohort_since_msk, as_of=cohort_until_msk
        ),
        "observed_import_metrics": _observed_import_metrics(
            db,
            period_start=_as_utc_naive(now_aware - timedelta(days=period_days)),
            as_of=_as_utc_naive(now_aware),
        ),
        "analytics_provider_status": "not_connected",
        "effect_status": effect_status,
        "effect_note": effect_note,
        "coverage_note": coverage_note,
        "exclusions": exclusions,
        "data_quality": quality,
        "kpis": kpis,
    }
