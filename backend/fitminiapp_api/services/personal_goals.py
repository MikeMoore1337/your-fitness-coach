from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import today_for_user
from fitminiapp_api.models.personal_goal import PersonalGoalVersion as Goal
from fitminiapp_api.models.user import BodyMeasurement, User
from fitminiapp_api.services.progress import BODY_METRIC_UNITS


class GoalEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=100)
    target: Decimal = Field(gt=0, max_digits=6, decimal_places=2)
    deadline: date


class GoalCreate(GoalEdit):
    metric: Literal["weight_kg", "waist_cm", "chest_cm", "hips_cm", "biceps_cm", "thigh_cm"]
    baseline: Decimal = Field(gt=0, max_digits=6, decimal_places=2)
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


class GoalView(BaseModel):
    goal: GoalRecord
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
        unit=BODY_METRIC_UNITS[goal.metric],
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
    metrics = sorted({g.metric for g in latest})
    columns = [getattr(BodyMeasurement, k) for k in metrics]
    points: dict[str, tuple[Decimal, date]] = {}
    for row in (
        db.query(BodyMeasurement.measured_on, *columns)
        .filter(
            BodyMeasurement.user_id == user.id,
            BodyMeasurement.measured_on >= min(g.started_on for g in latest),
            BodyMeasurement.measured_on <= today,
        )
        .order_by(BodyMeasurement.measured_on.desc())
        .yield_per(64)
    ):
        for key in metrics:
            if getattr(row, key) is not None:
                points.setdefault(key, (getattr(row, key), row.measured_on))
        if len(points) == len(metrics):
            break
    result = []
    for goal in latest:
        value, day = points.get(goal.metric, (None, None))
        if day is not None and day < goal.started_on:
            value, day = None, None
        result.append(evaluate(GoalRecord.model_validate(goal), value, day, today))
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
            metric=prev.metric,
            started_on=prev.started_on,
            **data.model_dump(exclude={"version"}),
        )
    if item.deadline < item.started_on or item.started_on > today_for_user(user):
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
