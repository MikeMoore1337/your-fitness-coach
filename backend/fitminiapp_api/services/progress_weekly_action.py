from __future__ import annotations

from datetime import date, timedelta
from typing import Literal, cast

from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import (
    local_naive_to_utc_naive,
    now_for_user_naive,
    now_in_timezone_naive,
    today_for_user,
    user_local_naive_to_utc_naive,
)
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.food_diary import FoodDiaryDayStatus, FoodDiaryEntry
from fitminiapp_api.models.user import User
from fitminiapp_api.services.lifecycle_milestones import record_lifecycle_milestone

ProgressWeeklyActionKind = Literal[
    "weekly_review",
    "workout",
    "nutrition",
    "measurement",
    "none",
]
ProgressWeeklyActionStatus = Literal["available", "completed", "unavailable"]
ProgressWeeklyActionTarget = Literal["today", "nutrition", "body", "progress", "weekly_review"]
ProgressWeeklyActionReason = Literal[
    "review_required",
    "scheduled_training_gap",
    "nutrition_coverage_gap",
    "weight_trend_insufficient",
    "no_supported_action",
]

_PERSISTED_ACTION_KINDS = frozenset({"workout", "nutrition", "measurement", "none"})

_ACTION_COPY: dict[
    str,
    tuple[
        str,
        str,
        ProgressWeeklyActionTarget,
        ProgressWeeklyActionReason,
    ],
] = {
    "weekly_review": (
        "Пройти недельный обзор",
        "Сверьте факты недели и зафиксируйте следующий шаг.",
        "weekly_review",
        "review_required",
    ),
    "workout": (
        "Открыть план недели",
        "Завершите следующую запланированную тренировку и отметьте фактические подходы.",
        "today",
        "scheduled_training_gap",
    ),
    "nutrition": (
        "Записать питание",
        "Заполните пропущенный день, чтобы следующий обзор опирался на полный контекст.",
        "nutrition",
        "nutrition_coverage_gap",
    ),
    "measurement": (
        "Добавить замер",
        "Добавьте повторный замер веса: одна точка не образует тренд.",
        "body",
        "weight_trend_insufficient",
    ),
    "none": (
        "Отдельный шаг не выбран",
        "Данных для безопасного отдельного шага пока нет. Сохраняйте факты недели.",
        "progress",
        "no_supported_action",
    ),
}


def _current_week_start(user: User) -> date:
    submitted_on = today_for_user(user)
    return submitted_on - timedelta(days=submitted_on.weekday())


def derive_progress_weekly_action_kind(
    summary: dict,
) -> Literal["workout", "nutrition", "measurement", "none"]:
    training = summary.get("training") or {}
    if int(training.get("completed_workouts") or 0) < int(training.get("planned_workouts") or 0):
        return "workout"

    nutrition = summary.get("nutrition") or {}
    if int(nutrition.get("unlogged_days") or 0) > 0:
        return "nutrition"

    weight_trend = (summary.get("data_sufficiency") or {}).get("weight_trend") or {}
    if weight_trend.get("status") != "sufficient":
        return "measurement"

    return "none"


def _snapshot_gaps(row: WeeklyCheckIn) -> list[date]:
    """The review covers elapsed days only. Never reinterpret weekdays in a new zone."""
    nutrition = row.summary.get("nutrition") or {}
    count = nutrition.get("unlogged_days")
    if not isinstance(count, int) or count <= 0 or row.week_start.weekday() != 0:
        return []
    elapsed = (row.submitted_on - row.week_start).days
    if not 0 < elapsed <= 6 or count > elapsed:
        return []
    weekdays = nutrition.get("missing_weekdays")
    if weekdays is None:
        # Legacy summaries only stored a count. Require explicit selection from
        # days still missing within the original observation window.
        weekdays = list(range(elapsed))
    elif (
        not isinstance(weekdays, list)
        or len(weekdays) != count
        or any(type(day) is not int or not 0 <= day < elapsed for day in weekdays)
        or len(set(weekdays)) != count
    ):
        return []
    return [row.week_start + timedelta(days=day) for day in sorted(weekdays)]


def _observed_dates(db: Session, user_id: int, dates: list[date]) -> set[date]:
    # Match progress.unlogged_days: entries (even partial macros) and explicit
    # statuses are observations. Eligibility for averages is a separate rule.
    entries = db.query(FoodDiaryEntry.diary_date).filter(
        FoodDiaryEntry.user_id == user_id, FoodDiaryEntry.diary_date.in_(dates)
    )
    statuses = db.query(FoodDiaryDayStatus.diary_date).filter(
        FoodDiaryDayStatus.user_id == user_id, FoodDiaryDayStatus.diary_date.in_(dates)
    )
    return {day for (day,) in entries.union(statuses).all()}


def _available_gaps(db: Session, row: WeeklyCheckIn, today: date) -> list[date]:
    dates = [day for day in _snapshot_gaps(row) if day < today]
    if not dates:
        return []
    observed = _observed_dates(db, row.user_id, dates)
    return [day for day in dates if day not in observed]


def initialize_nutrition_target(row: WeeklyCheckIn) -> None:
    if row.progress_action_kind == "nutrition":
        gaps = _snapshot_gaps(row)
        if len(gaps) == 1 and row.summary["nutrition"].get("missing_weekdays") is not None:
            row.progress_action_diary_date = gaps[0]


def choose_nutrition_date(db: Session, user: User, check_in_id: int, diary_date: date) -> bool:
    # Same lock order as diary writes and weekly submission.
    db.query(User.id).filter(User.id == user.id).with_for_update().one()
    row = (
        db.query(WeeklyCheckIn)
        .filter_by(id=check_in_id, user_id=user.id, week_start=_current_week_start(user))
        .with_for_update()
        .first()
    )
    if row is None or row.status != "completed":
        return False
    if (row.progress_action_kind or derive_progress_weekly_action_kind(row.summary)) != "nutrition":
        return False
    if row.progress_action_diary_date is not None:
        return row.progress_action_diary_date == diary_date and diary_date < today_for_user(user)
    if row.progress_action_completed_at or diary_date not in _available_gaps(
        db, row, today_for_user(user)
    ):
        return False
    row.progress_action_diary_date = diary_date
    return True


def build_progress_weekly_action(
    db: Session,
    user: User,
    *,
    existing: WeeklyCheckIn | None,
) -> dict[str, object]:
    if existing is None:
        kind: ProgressWeeklyActionKind = "weekly_review"
        status: ProgressWeeklyActionStatus = "available"
        completed_at = None
    elif existing.status != "completed":
        kind = "none"
        status = "unavailable"
        completed_at = None
    else:
        stored_kind = existing.progress_action_kind
        kind = cast(
            ProgressWeeklyActionKind,
            stored_kind
            if stored_kind in _PERSISTED_ACTION_KINDS
            else derive_progress_weekly_action_kind(existing.summary),
        )
        completed_at = existing.progress_action_completed_at
        status = "completed" if completed_at is not None else "available"

    title, detail, target, reason = _ACTION_COPY[kind]
    diary_date = None
    missing_dates: list[date] = []
    if kind == "nutrition" and existing is not None and status == "available":
        today = today_for_user(user)
        target_date = existing.progress_action_diary_date
        if target_date is None:
            missing_dates = _available_gaps(db, existing, today)
        elif target_date < today and target_date in _snapshot_gaps(existing):
            diary_date = target_date
        if diary_date:
            detail = f"Заполните дневник за {diary_date:%d.%m.%Y}. Если не ели, отметьте «Без приёмов пищи»."
        elif missing_dates:
            title = "Выбрать день"
            detail = "Укажите, за какой день хотите заполнить дневник."
        else:
            status = "unavailable"
            title = "Нет доступных дней"
            detail = "В этом обзоре нет доступных пропусков. Менять прежние записи не нужно."
    elif status == "completed":
        title = "Шаг выполнен"
        detail = "Сервер подтвердил выполнение выбранного действия недели."
    elif status == "unavailable":
        title = "Действие недоступно"
        detail = "Эта неделя отмечена как пропущенная; новый шаг появится в следующем обзоре."

    return {
        "kind": kind,
        "status": status,
        "target": target,
        "reason": reason,
        "title": title,
        "detail": detail,
        "completed_at": completed_at,
        "diary_date": diary_date,
        "missing_dates": missing_dates,
    }


def record_progress_weekly_action_completion(
    db: Session,
    user: User,
    kind: Literal["workout", "nutrition", "measurement"],
    *,
    diary_dates: frozenset[date] = frozenset(),
) -> bool:
    """Confirm the selected action from the current weekly cycle once.

    The caller is already inside the authoritative mutation transaction. The
    weekly row is locked before changing its completion timestamp, so retries
    remain idempotent and only the selected action can satisfy the cycle.
    """

    week_start = _current_week_start(user)
    row = (
        db.query(WeeklyCheckIn)
        .filter(
            WeeklyCheckIn.user_id == user.id,
            WeeklyCheckIn.week_start == week_start,
        )
        .with_for_update()
        .first()
    )
    if row is None or row.status != "completed":
        return False
    selected_kind = row.progress_action_kind
    if selected_kind is None:
        selected_kind = derive_progress_weekly_action_kind(row.summary)
    if selected_kind != kind:
        return False
    if kind == "nutrition":
        target_date = row.progress_action_diary_date
        if (
            target_date is None
            or target_date not in diary_dates
            or target_date >= today_for_user(user)
            or target_date not in _snapshot_gaps(row)
        ):
            return False
        if row.progress_action_completed_at is not None:
            return True
        db.flush()
        if target_date not in _observed_dates(db, user.id, [target_date]):
            return False
    elif row.progress_action_completed_at is not None:
        return True

    completed_at = (
        now_in_timezone_naive(row.timezone) if kind == "nutrition" else now_for_user_naive(user)
    )
    if row.created_at and completed_at < row.created_at:
        return False
    row.progress_action_completed_at = completed_at
    record_lifecycle_milestone(
        db,
        user,
        "progress_next_action_completed",
        occurred_at=local_naive_to_utc_naive(completed_at, row.timezone)
        if kind == "nutrition"
        else user_local_naive_to_utc_naive(completed_at, user),
    )
    return True
