from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import (
    get_user_timezone_name,
    local_naive_to_utc_naive,
    today_for_user,
    utc_naive_to_timezone_naive,
)
from fitminiapp_api.models.cardio import CardioSession
from fitminiapp_api.models.personal_goal import PersonalGoalVersion as Goal
from fitminiapp_api.models.program import (
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
)
from fitminiapp_api.models.user import BodyMeasurement, User
from fitminiapp_api.models.workout_history_import import ImportedWorkout
from fitminiapp_api.services.exercise_catalog import get_visible_exercise_display_map
from fitminiapp_api.services.progress import BODY_METRIC_UNITS, _elapsed_seconds
from fitminiapp_api.services.workout_ownership import workout_owner_id

TOTALS = {"workouts", "active_weeks", "cardio_minutes"}
EXERCISE = {"working_kg", "reps"}
UNITS = {
    **BODY_METRIC_UNITS,
    "working_kg": "kg",
    "reps": "reps",
    "workouts": "sessions",
    "active_weeks": "weeks",
    "cardio_minutes": "min",
}


class GoalEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=100)
    target: Decimal = Field(gt=0, max_digits=6, decimal_places=2)
    deadline: date


class GoalCreate(GoalEdit):
    metric: Literal[
        "weight_kg",
        "waist_cm",
        "chest_cm",
        "hips_cm",
        "biceps_cm",
        "thigh_cm",
        "working_kg",
        "reps",
        "active_weeks",
        "workouts",
        "cardio_minutes",
    ]
    exercise_id: int | None = Field(default=None, ge=1, le=2147483647)
    condition_value: Decimal | None = Field(default=None, ge=0, max_digits=6, decimal_places=2)
    baseline_set_id: int | None = Field(default=None, ge=1, le=2147483647)
    baseline: Decimal = Field(ge=0, max_digits=6, decimal_places=2)
    started_on: date


class GoalUpdate(GoalEdit):
    version: int = Field(ge=1)
    archived: bool = False


class GoalRecord(GoalCreate):
    model_config = ConfigDict(from_attributes=True)
    version: int
    goal_id: str
    archived: bool
    created_at: datetime


class StrengthResult(BaseModel):
    day: date
    value: Decimal
    set_id: int
    set_number: int
    workout_title: str
    exercise_title: str | None


class GoalView(BaseModel):
    goal: GoalRecord
    exercise_title: str | None = None
    credited_set: StrengthResult | None = None
    unit: str
    current: Decimal | None
    measured_on: date | None
    percent: float | None
    status: Literal["active", "achieved", "overdue", "archived", "insufficient"]


def evaluate(goal: GoalRecord, current: Decimal | None, day: date | None, today: date) -> GoalView:
    ratio = None
    if current is not None:
        span = goal.target - goal.baseline
        if span:
            ratio = float((current - goal.baseline) * 100 / span)
        elif current == goal.target:
            ratio = 100.0
    result = GoalView(
        goal=goal,
        unit=UNITS[goal.metric],
        current=current,
        measured_on=day,
        percent=ratio,
        status="active",
    )
    if goal.archived:
        result.status = "archived"
    elif current is None:
        result.status = "insufficient"
    elif ratio is not None and ratio >= 100:
        result.status = "achieved"
    elif goal.deadline < today:
        result.status = "overdue"
    return result


def _strength_rows(db: Session, user_id: int, exercise_ids: set[int], end: date):
    return (
        db.query(
            UserWorkout.scheduled_date,
            UserWorkout.title,
            UserWorkoutExercise.exercise_id,
            UserWorkoutExercise.completed_title,
            UserWorkoutSet.id,
            UserWorkoutSet.set_number,
            UserWorkoutSet.actual_reps,
            UserWorkoutSet.actual_weight,
        )
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .join(UserWorkoutExercise, UserWorkoutExercise.workout_id == UserWorkout.id)
        .join(UserWorkoutSet, UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id)
        .filter(
            workout_owner_id() == user_id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date <= end,
            UserWorkoutExercise.exercise_id.in_(exercise_ids),
            UserWorkoutSet.is_completed.is_(True),
            UserWorkoutSet.set_kind == "working",
            func.coalesce(UserWorkoutSet.execution_mode, "bilateral") == "bilateral",
            UserWorkoutSet.actual_reps > 0,
            UserWorkoutSet.actual_weight.is_not(None),
        )
    )


def _strength_result(row, metric: str) -> StrengthResult:
    day, title, _, name, set_id, number, reps, kg = row
    return StrengthResult(
        day=day,
        workout_title=title,
        exercise_title=name,
        set_id=set_id,
        set_number=number,
        value=kg if metric == "working_kg" else Decimal(reps),
    )


def strength_baseline(
    db: Session,
    user: User,
    metric: str,
    exercise_id: int,
    condition_value: Decimal,
    started_on: date,
) -> StrengthResult | None:
    if started_on > today_for_user(user) or started_on.year < 2:
        raise HTTPException(422, "Проверьте дату начала")
    if metric == "working_kg" and (condition_value < 1 or condition_value != int(condition_value)):
        raise HTTPException(422, "Укажите целое число повторений")
    condition = (
        UserWorkoutSet.actual_reps if metric == "working_kg" else UserWorkoutSet.actual_weight
    )
    value = UserWorkoutSet.actual_weight if metric == "working_kg" else UserWorkoutSet.actual_reps
    row = (
        _strength_rows(db, user.id, {exercise_id}, started_on)
        .filter(condition == condition_value)
        .order_by(UserWorkout.scheduled_date.desc(), value.desc(), UserWorkoutSet.id.desc())
        .first()
    )
    return _strength_result(row, metric) if row else None


def training_points(
    db: Session, user: User, goals: list[Goal], today: date, credited: dict[str, StrengthResult]
) -> dict[str, tuple[Decimal, date]]:
    facts: dict[str, tuple[Decimal, date]] = {}
    if not goals:
        return facts
    start = min(g.started_on for g in goals)
    if any(g.metric == "cardio_minutes" for g in goals):
        zone = get_user_timezone_name(user)
        rows = (
            db.query(CardioSession)
            .filter(
                CardioSession.user_id == user.id,
                CardioSession.status == "completed",
                CardioSession.scheduled_at
                >= local_naive_to_utc_naive(datetime.combine(start, time.min), zone),
                CardioSession.scheduled_at
                < local_naive_to_utc_naive(
                    datetime.combine(today + timedelta(days=1), time.min), zone
                ),
            )
            .yield_per(64)
        )
        cardio = [
            (utc_naive_to_timezone_naive(r.scheduled_at, zone).date(), _elapsed_seconds(r))
            for r in rows
        ]
        for g in goals:
            if g.metric == "cardio_minutes":
                seconds = [(d, s) for d, s in cardio if g.started_on <= d <= g.deadline]
                if seconds:
                    facts[g.goal_id] = (
                        Decimal(sum(s for _, s in seconds)) / 60,
                        max(d for d, _ in seconds),
                    )
    base = (
        db.query(UserWorkout.scheduled_date)
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .filter(
            workout_owner_id() == user.id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(start, today),
        )
    )
    if any(g.metric in ("workouts", "active_weeks") for g in goals):
        days = [d for (d,) in base]
        for g in goals:
            if g.metric in ("workouts", "active_weeks"):
                active = [d for d in days if g.started_on <= d <= g.deadline]
                if active:
                    n = (
                        len(active)
                        if g.metric == "workouts"
                        else len({d.isocalendar()[:2] for d in active})
                    )
                    facts[g.goal_id] = (Decimal(n), max(active))
    exercises = [g for g in goals if g.metric in EXERCISE]
    if exercises:
        sets = _strength_rows(
            db, user.id, {g.exercise_id for g in exercises if g.exercise_id is not None}, today
        ).filter(UserWorkout.scheduled_date >= start)
        for row in sets.yield_per(128):
            day, _, exercise, _, set_id, _, reps, kg = row
            for g in exercises:
                if exercise != g.exercise_id or not g.started_on <= day <= g.deadline:
                    continue
                condition = reps if g.metric == "working_kg" else kg
                if condition != g.condition_value:
                    continue
                candidate = _strength_result(row, g.metric)
                best = credited.get(g.goal_id)
                if best is None or (candidate.value, day, set_id) > (
                    best.value,
                    best.day,
                    best.set_id,
                ):
                    credited[g.goal_id] = candidate
                    facts[g.goal_id] = (candidate.value, day)
    return facts


def views(db: Session, user: User) -> list[GoalView]:
    today = today_for_user(user)
    versions = (
        db.query(Goal.goal_id, func.max(Goal.version).label("latest"))
        .filter(Goal.user_id == user.id)
        .group_by(Goal.goal_id)
        .subquery()
    )
    latest = (
        db.query(Goal)
        .join(versions, (versions.c.goal_id == Goal.goal_id) & (versions.c.latest == Goal.version))
        .filter(Goal.user_id == user.id)
        .order_by(Goal.archived, Goal.deadline, Goal.goal_id)
        .all()
    )
    if not latest:
        return []
    credited: dict[str, StrengthResult] = {}
    names = (
        get_visible_exercise_display_map(db, user)
        if any(g.metric in EXERCISE for g in latest)
        else {}
    )
    training = training_points(
        db, user, [g for g in latest if g.metric not in BODY_METRIC_UNITS], today, credited
    )
    metrics = sorted({g.metric for g in latest if g.metric in BODY_METRIC_UNITS})
    columns = [getattr(BodyMeasurement, k) for k in metrics]
    points: dict[str, tuple[Decimal, date]] = {}
    for row in (
        (
            db.query(BodyMeasurement.measured_on, *columns)
            .filter(
                BodyMeasurement.user_id == user.id,
                BodyMeasurement.measured_on >= min(g.started_on for g in latest),
                BodyMeasurement.measured_on <= today,
            )
            .order_by(BodyMeasurement.measured_on.desc())
            .yield_per(64)
        )
        if metrics
        else ()
    ):
        for key in metrics:
            if getattr(row, key) is not None:
                points.setdefault(key, (getattr(row, key), row.measured_on))
        if len(points) == len(metrics):
            break
    result = []
    for goal in latest:
        value, day = training.get(goal.goal_id, points.get(goal.metric, (None, None)))
        if day is not None and day < goal.started_on:
            value, day = None, None
        view = evaluate(GoalRecord.model_validate(goal), value, day, today)
        view.credited_set = credited.get(goal.goal_id)
        if goal.exercise_id is not None and goal.exercise_id in names:
            view.exercise_title = names[goal.exercise_id].title
        result.append(view)
    return result


def save(
    db: Session, user: User, data: GoalCreate | GoalUpdate, goal_id: str | None = None
) -> GoalRecord:
    if isinstance(data, GoalCreate):
        item = Goal(
            **data.model_dump(), user_id=user.id, goal_id=str(uuid4()), version=1, archived=False
        )
    else:
        prev = (
            db.query(Goal)
            .filter_by(user_id=user.id, goal_id=goal_id)
            .order_by(Goal.version.desc())
            .first()
        )
        if not prev:
            raise HTTPException(404, "Цель не найдена")
        if prev.archived or prev.version != data.version:
            raise HTTPException(409, "Цель изменилась. Обновите список.")
        item = Goal(
            user_id=user.id,
            goal_id=goal_id,
            version=prev.version + 1,
            baseline=prev.baseline,
            baseline_set_id=prev.baseline_set_id,
            metric=prev.metric,
            exercise_id=prev.exercise_id,
            condition_value=prev.condition_value,
            started_on=prev.started_on,
            **data.model_dump(exclude={"version"}),
        )
    if item.metric in TOTALS and item.baseline != 0:
        raise HTTPException(422, "Накопительная цель начинается с нуля")
    if item.metric in BODY_METRIC_UNITS and item.baseline <= 0:
        raise HTTPException(422, "Укажите исходный замер")
    if item.metric in ("active_weeks", "workouts", "reps") and (
        item.target != int(item.target) or item.baseline != int(item.baseline)
    ):
        raise HTTPException(422, "Укажите целое количество")
    if item.metric in EXERCISE:
        if item.condition_value is None or item.exercise_id is None or item.target <= item.baseline:
            raise HTTPException(422, "Проверьте упражнение, условия и цель роста")
        if item.metric == "working_kg" and (
            item.condition_value < 1 or int(item.condition_value) != item.condition_value
        ):
            raise HTTPException(422, "Укажите количество повторений")
        if isinstance(
            data, GoalCreate
        ) and item.exercise_id not in get_visible_exercise_display_map(db, user):
            raise HTTPException(404, "Упражнение не найдено")
        if isinstance(data, GoalCreate) and item.baseline_set_id is not None:
            source = strength_baseline(
                db, user, item.metric, item.exercise_id, item.condition_value, item.started_on
            )
            if (
                source is None
                or source.set_id != item.baseline_set_id
                or source.value != item.baseline
            ):
                raise HTTPException(
                    422, "Исходный подход не совпадает. Проверьте начальное значение."
                )
    elif (
        item.exercise_id is not None
        or item.condition_value is not None
        or item.baseline_set_id is not None
    ):
        raise HTTPException(422, "Для этого показателя не требуется упражнение")
    if (
        item.started_on.year < 2
        or item.deadline < item.started_on
        or item.started_on > today_for_user(user)
    ):
        raise HTTPException(422, "Проверьте даты цели")
    db.add(item)
    try:
        db.flush()
        result = GoalRecord.model_validate(item)
        db.commit()
    except IntegrityError:
        db.rollback()
        if db.get(Goal, (item.user_id, item.goal_id, item.version)) is None:
            raise
        raise HTTPException(409, "Цель изменилась. Обновите список.") from None
    return result
