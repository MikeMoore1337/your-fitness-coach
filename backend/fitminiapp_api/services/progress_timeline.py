from datetime import date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel
from sqlalchemy.orm import Session, aliased

from fitminiapp_api.core.timezone import MSK_TZ, get_timezone, get_user_timezone_name
from fitminiapp_api.models.nutrition import NutritionTarget
from fitminiapp_api.models.personal_goal import PersonalGoalVersion as Goal
from fitminiapp_api.models.program import (
    ProgramRevision,
    UserProgram,
    UserWorkout,
    WorkoutAdaptation,
)
from fitminiapp_api.models.user import User
from fitminiapp_api.schemas.progress import NutritionReportPeriod
from fitminiapp_api.services.period_bounds import PeriodBoundsError, resolve_report_bounds
from fitminiapp_api.services.personal_goals import UNITS

Source = Literal["program", "adaptation", "nutrition", "goal"]


class ProgressEvent(BaseModel):
    day: date
    source: Source
    object_id: int | str
    kind: str
    before: str | int | None = None
    after: str | int | None = None
    title: str | None = None
    version: int | None = None
    unit: str | None = None
    previous_title: str | None = None


def timeline(
    db: Session, user: User, start: date, end: date, source: Source | None = None
) -> list[ProgressEvent]:
    resolve_report_bounds(user, NutritionReportPeriod.CUSTOM, date_from=start, date_to=end)
    if start.year < 2:
        raise PeriodBoundsError("Дата вне диапазона")
    local = get_timezone(get_user_timezone_name(user))
    lo = datetime.combine(start, time.min)
    hi = datetime.combine(end + timedelta(days=1), time.min)
    events: list[ProgressEvent] = []

    def moscow(t: datetime) -> datetime:
        return t.replace(tzinfo=local).astimezone(MSK_TZ).replace(tzinfo=None)

    if source in (None, "goal"):
        previous_goal = aliased(Goal)
        goals = (
            db.query(Goal, previous_goal)
            .outerjoin(
                previous_goal,
                (previous_goal.user_id == Goal.user_id)
                & (previous_goal.goal_id == Goal.goal_id)
                & (previous_goal.version == Goal.version - 1),
            )
            .filter(
                Goal.user_id == user.id, Goal.created_at >= moscow(lo), Goal.created_at < moscow(hi)
            )
            .order_by(Goal.created_at, Goal.goal_id, Goal.version)
        )
        for goal, old in goals:
            changed = old is not None and old.target != goal.target and old.metric == goal.metric
            renamed = old is not None and old.title != goal.title
            events.append(
                ProgressEvent(
                    day=goal.created_at.replace(tzinfo=MSK_TZ).astimezone(local).date(),
                    source="goal",
                    object_id=goal.goal_id,
                    kind="archived"
                    if goal.archived
                    else "created"
                    if goal.version == 1
                    else "updated",
                    title=goal.title,
                    previous_title=old.title if renamed else None,
                    version=goal.version,
                    before=str(old.target) if changed else None,
                    after=str(goal.target) if changed or goal.version == 1 else None,
                    unit=UNITS.get(goal.metric),
                )
            )
    if source in (None, "program"):
        revisions = (
            db.query(
                ProgramRevision.user_program_id,
                ProgramRevision.created_at,
                ProgramRevision.change_kind,
                ProgramRevision.revision_number,
                ProgramRevision.snapshot["program"]["title"].as_string(),
            )
            .join(UserProgram, UserProgram.id == ProgramRevision.user_program_id)
            .filter(
                UserProgram.user_id == user.id,
                ProgramRevision.created_at >= moscow(lo),
                ProgramRevision.created_at < moscow(hi),
            )
            .order_by(ProgramRevision.created_at, ProgramRevision.id)
        )
        for program, stamp, kind, number, title in revisions:
            day = stamp.replace(tzinfo=MSK_TZ).astimezone(local).date()
            events.append(
                ProgressEvent(
                    day=day,
                    source="program",
                    object_id=program,
                    kind=kind,
                    version=number,
                    title=title,
                )
            )
    if source in (None, "adaptation"):
        rows = (
            db.query(
                WorkoutAdaptation.workout_id,
                WorkoutAdaptation.applied_at,
                WorkoutAdaptation.applied_diff,
            )
            .join(UserWorkout, UserWorkout.id == WorkoutAdaptation.workout_id)
            .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
            .filter(
                UserProgram.user_id == user.id,
                WorkoutAdaptation.applied_at >= lo,
                WorkoutAdaptation.applied_at < hi,
            )
            .order_by(WorkoutAdaptation.applied_at, WorkoutAdaptation.id)
        )
        for workout, stamp, changes in rows:
            for change in changes:
                kind = change.get("kind")
                if kind not in ("replaced", "reduced", "removed"):
                    continue
                suffix = "sets" if kind == "reduced" else "title"
                events.append(
                    ProgressEvent(
                        day=stamp.date(),
                        source="adaptation",
                        object_id=workout,
                        kind=kind,
                        title=change.get("from_title") if kind == "reduced" else None,
                        unit="sets" if kind == "reduced" else None,
                        before=change.get("from_" + suffix),
                        after=change.get("to_" + suffix) if kind != "removed" else None,
                    )
                )
    if source in (None, "nutrition"):
        targets = (
            db.query(NutritionTarget)
            .filter(
                NutritionTarget.user_id == user.id,
                NutritionTarget.effective_from <= end,
                (NutritionTarget.effective_to.is_(None))
                | (NutritionTarget.effective_to >= start - timedelta(days=1)),
            )
            .order_by(NutritionTarget.effective_from, NutritionTarget.id)
        )
        previous = None
        for target in targets:
            day = target.effective_from
            if day >= start:
                for key in ("calories", "protein_g", "fat_g", "carbs_g"):
                    old = (
                        getattr(previous, key)
                        if previous and previous.effective_to == day - timedelta(days=1)
                        else None
                    )
                    value = getattr(target, key)
                    if old != value:
                        events.append(
                            ProgressEvent(
                                day=day,
                                source="nutrition",
                                object_id=target.id,
                                kind=key,
                                unit="kcal" if key == "calories" else "g",
                                before=old,
                                after=value,
                            )
                        )
            previous = target
    return sorted(events, key=lambda e: e.day, reverse=True)
