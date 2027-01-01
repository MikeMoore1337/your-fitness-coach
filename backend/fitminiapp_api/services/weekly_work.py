"""Factual work for one person's current week. Never infer a plan from recorded sets."""

from datetime import date

from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from fitminiapp_api.models.program import (
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
)
from fitminiapp_api.models.workout_history_import import ImportedWorkout
from fitminiapp_api.schemas.workout import WorkoutSideResults
from fitminiapp_api.services.workout_ownership import workout_owner_id
from fitminiapp_api.services.workout_sides import completed_set_reps, serialize_sides


class PerformedSet(BaseModel):
    reps: int | None
    weight_kg: float | None
    warmup: bool
    set_id: int | None = None
    set_number: int | None = None
    workout_exercise_id: int | None = None
    exercise_id: int | None = None
    exercise_order: int | None = None
    exercise_title: str | None = None
    catalog_title: str | None = None
    set_kind: str | None = None
    sides: WorkoutSideResults | None = None
    duration_minutes: int | None = None
    hold_seconds: int | None = None


class HistoricalSet(BaseModel):
    day: date
    workout_id: int
    workout_title: str
    entry: PerformedSet


def _performed(exercise: UserWorkoutExercise, row: UserWorkoutSet) -> PerformedSet:
    sides = serialize_sides(row)
    return PerformedSet(
        set_id=row.id,
        set_number=row.set_number,
        workout_exercise_id=exercise.id,
        exercise_id=exercise.exercise_id,
        exercise_order=exercise.sort_order,
        exercise_title=exercise.completed_title,
        catalog_title=exercise.exercise.title
        if not exercise.completed_title and exercise.exercise
        else None,
        set_kind=None if row.set_kind_known is False else row.set_kind,
        sides=WorkoutSideResults.model_validate(sides) if sides else None,
        duration_minutes=row.duration_minutes,
        hold_seconds=row.hold_seconds,
        reps=completed_set_reps(row),
        weight_kg=float(row.actual_weight) if row.actual_weight is not None else None,
        warmup=row.set_kind == "warmup" or row.planned_role == "warmup",
    )


def historical_set(db: Session, user_id: int, set_id: int) -> HistoricalSet | None:
    result = (
        db.query(UserWorkout, UserWorkoutExercise, UserWorkoutSet)
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .join(UserWorkoutExercise, UserWorkoutExercise.workout_id == UserWorkout.id)
        .join(UserWorkoutSet, UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id)
        .filter(
            workout_owner_id() == user_id,
            UserWorkout.status == "completed",
            UserWorkoutSet.id == set_id,
            UserWorkoutSet.is_completed.is_(True),
        )
        .one_or_none()
    )
    if result is None:
        return None
    workout, exercise, row = result
    return HistoricalSet(
        day=workout.scheduled_date,
        workout_id=workout.id,
        workout_title=workout.title,
        entry=_performed(exercise, row),
    )


class WorkFacts(BaseModel):
    performed_sets: int
    planned_sets: int | None
    additional_sets: int
    warmup_sets: int
    repetitions: int | None
    partial_repetitions: bool
    unfinished_sets: int


class SessionWork(WorkFacts):
    workout_id: int
    day: date
    title: str
    status: str
    sets: list[PerformedSet]


class WeeklyWork(WorkFacts):
    start: date
    end: date
    completed_workouts: int
    planned_workouts: int | None
    sessions: list[SessionWork]


def _session(workout: UserWorkout) -> SessionWork:
    performed: list[PerformedSet] = []
    planned = additional = finished_plan = 0
    known = bool(workout.exercises) and not workout.history_imported
    for exercise in sorted(workout.exercises, key=lambda e: (e.sort_order, e.id)):
        # Snapshot on the exercise, independent of later edits to the template.
        target = exercise.prescribed_sets
        if not target or exercise.history_imported:
            known = False
        else:
            planned += target
        positions: set[int] = set()
        for row in exercise.sets:
            if not row.is_completed or workout.status != "completed":
                continue
            position = row.planned_position or row.set_number
            if target and 1 <= position <= target and position not in positions:
                positions.add(position)
                finished_plan += 1
            elif target:
                additional += 1
            performed.append(_performed(exercise, row))
    reps = [row.reps for row in performed if row.reps is not None]
    return SessionWork(
        workout_id=workout.id,
        day=workout.scheduled_date,
        title=workout.title,
        status=workout.status,
        performed_sets=len(performed),
        planned_sets=planned if known else None,
        additional_sets=additional,
        warmup_sets=sum(row.warmup for row in performed),
        repetitions=sum(reps) if reps else None,
        partial_repetitions=bool(reps) and len(reps) < len(performed),
        unfinished_sets=planned - finished_plan if known and workout.status == "completed" else 0,
        sets=performed,
    )


def weekly_work(
    db: Session,
    user_id: int,
    start: date,
    end: date,
    evaluated_ids: list[int],
    planned_workouts: int,
) -> WeeklyWork:
    """Reuse the adherence service's calendar, rotation and cycle decisions."""
    rows = (
        db.query(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .filter(
            workout_owner_id() == user_id,
            UserWorkout.scheduled_date.between(start, end),
            or_(UserWorkout.id.in_(evaluated_ids), UserWorkout.status == "completed"),
        )
        .options(
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            joinedload(UserWorkout.exercises)
            .joinedload(UserWorkoutExercise.sets)
            .joinedload(UserWorkoutSet.side_results),
        )
        .order_by(UserWorkout.scheduled_date, UserWorkout.id)
        .all()
    )
    sessions = [_session(row) for row in rows]
    # Imports and unmaterialised cycle slots cannot supply a reliable denominator.
    known = bool(sessions) and len(evaluated_ids) == planned_workouts == len(sessions)
    plans = [s.planned_sets for s in sessions if s.planned_sets is not None]
    reps = [s.repetitions for s in sessions if s.repetitions is not None]
    return WeeklyWork(
        start=start,
        end=end,
        sessions=sessions,
        completed_workouts=sum(s.status == "completed" for s in sessions),
        planned_workouts=planned_workouts if len(sessions) == len(evaluated_ids) else None,
        performed_sets=sum(s.performed_sets for s in sessions),
        planned_sets=sum(plans) if known and len(plans) == len(sessions) else None,
        additional_sets=sum(s.additional_sets for s in sessions),
        warmup_sets=sum(s.warmup_sets for s in sessions),
        repetitions=sum(reps) if reps else None,
        partial_repetitions=bool(reps)
        and any(
            s.partial_repetitions or (s.performed_sets and s.repetitions is None) for s in sessions
        ),
        unfinished_sets=sum(s.unfinished_sets for s in sessions),
    )
