from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from typing import Literal

from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import Session, joinedload

from fitminiapp_api.core.timezone import today_for_user
from fitminiapp_api.models.exercise import (
    Equipment,
    Exercise,
    ExerciseEquipment,
    ExerciseMuscle,
    Muscle,
)
from fitminiapp_api.models.program import (
    ProgramRevision,
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
    UserWorkoutSetSide,
)
from fitminiapp_api.models.user import BodyMeasurement, User
from fitminiapp_api.models.workout_history_import import ImportedWorkout
from fitminiapp_api.services.data_quality import (
    build_training_data_sufficiency,
    collect_training_data_counts,
)
from fitminiapp_api.services.exercise_catalog import get_visible_exercise_display_map
from fitminiapp_api.services.period_bounds import MAX_REPORT_DAYS, resolve_progress_bounds
from fitminiapp_api.services.program_common import ProgramError
from fitminiapp_api.services.program_versioning import (
    get_program_for_actor,
    list_training_blocks,
    workout_cycle_week_type,
)
from fitminiapp_api.services.progression_guidance import (
    _canonical_json,
    _revision_for_completion,
    _snapshot_block_context,
)
from fitminiapp_api.services.workout_ownership import workout_owner_id
from fitminiapp_api.services.workout_sides import (
    SIDE_MODES,
    completed_set_volume,
    serialize_side_results,
    serialize_sides,
    sql_common_rir,
    sql_completed_set_reps,
    sql_completed_set_volume,
    sql_side_rir_count,
)
from fitminiapp_api.services.workouts import (
    counts_toward_working_volume,
    is_pr_record_set,
    set_analytics_bucket,
    working_volume_set_filter,
)


def _completed_set_volume(workout_set) -> float:
    if not workout_set.is_completed or not counts_toward_working_volume(workout_set):
        return 0.0
    return float(completed_set_volume(workout_set) or 0)


def _load_workouts(
    db: Session,
    user: User,
    *,
    workout_id: int | None = None,
) -> list[UserWorkout]:
    query = (
        db.query(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .options(
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.sets),
            joinedload(UserWorkout.exercises)
            .joinedload(UserWorkoutExercise.sets)
            .joinedload(UserWorkoutSet.side_results),
        )
    )
    filters = [workout_owner_id() == user.id]
    if workout_id is not None:
        filters.append(UserWorkout.id == workout_id)
    return (
        query.filter(*filters)
        .order_by(UserWorkout.scheduled_date.asc(), UserWorkout.id.asc())
        .all()
    )


def build_user_progress(db: Session, user: User) -> dict:
    today = today_for_user(user)
    workouts = _load_workouts(db, user)
    due_workouts = [
        workout
        for workout in workouts
        if workout.user_program_id is not None
        and workout.scheduled_date <= today
        and workout.status != "cancelled"
    ]
    scheduled_completed = [workout for workout in due_workouts if workout.status == "completed"]
    completed = [
        workout
        for workout in workouts
        if workout.scheduled_date <= today and workout.status == "completed"
    ]
    skipped = [workout for workout in due_workouts if workout.status == "skipped"]
    missed = [
        workout
        for workout in due_workouts
        if workout.status in {"planned", "in_progress"} and workout.scheduled_date < today
    ]
    adherence_base = len(scheduled_completed) + len(skipped) + len(missed)
    adherence = round(len(scheduled_completed) * 100 / adherence_base, 1) if adherence_base else 0.0

    streak = 0
    for workout in reversed(due_workouts):
        if workout.status == "completed":
            streak += 1
        elif workout.scheduled_date == today and workout.status in {"planned", "in_progress"}:
            continue
        elif workout.status in {"skipped", "planned", "in_progress"}:
            break

    measurements = (
        db.query(BodyMeasurement)
        .filter(
            BodyMeasurement.user_id == user.id,
            BodyMeasurement.measured_on <= today,
            BodyMeasurement.weight_kg.is_not(None),
        )
        .order_by(BodyMeasurement.measured_on.asc(), BodyMeasurement.id.asc())
        .all()
    )
    weight_points = [
        (row.measured_on, float(row.weight_kg)) for row in measurements if row.weight_kg is not None
    ]
    weights = [
        {"measured_on": measured_on, "weight_kg": weight_kg}
        for measured_on, weight_kg in weight_points
    ]
    weight_change = (
        round(weight_points[-1][1] - weight_points[0][1], 2) if len(weight_points) >= 2 else None
    )

    weekly: dict = defaultdict(lambda: {"completed_workouts": 0, "volume_kg": 0.0})
    display_map = get_visible_exercise_display_map(db, user)
    records: dict[int, dict] = {}
    for workout in completed:
        week_start = workout.scheduled_date - timedelta(days=workout.scheduled_date.weekday())
        weekly[week_start]["completed_workouts"] += 1
        for exercise in workout.exercises:
            exercise_title = (
                display_map[exercise.exercise_id].title
                if exercise.exercise_id in display_map
                else (
                    exercise.exercise.title
                    if exercise.exercise is not None
                    else f"Упражнение {exercise.exercise_id}"
                )
            )
            has_side_set = any(item.execution_mode in SIDE_MODES for item in exercise.sets)
            has_scalar_record = any(
                item.execution_mode not in SIDE_MODES
                and item.is_completed
                and is_pr_record_set(item)
                and (item.actual_weight is not None or item.actual_reps is not None)
                for item in exercise.sets
            )
            record = (
                records.setdefault(
                    exercise.exercise_id,
                    {
                        "exercise_id": exercise.exercise_id,
                        "exercise_title": exercise_title,
                        "max_weight_kg": None,
                        "best_set_volume_kg": 0.0,
                        "last_performed_on": workout.scheduled_date,
                    },
                )
                if not has_side_set or has_scalar_record
                else None
            )
            if record is not None:
                record["last_performed_on"] = max(
                    record["last_performed_on"], workout.scheduled_date
                )
            for workout_set in exercise.sets:
                volume = _completed_set_volume(workout_set)
                weekly[week_start]["volume_kg"] += volume
                if (
                    workout_set.is_completed
                    and workout_set.execution_mode in SIDE_MODES
                    and counts_toward_working_volume(workout_set)
                    and completed_set_volume(workout_set) is None
                ):
                    weekly[week_start]["volume_incomplete"] = True
                if record is not None and workout_set.execution_mode not in SIDE_MODES:
                    record["best_set_volume_kg"] = max(record["best_set_volume_kg"], volume)
                if (
                    record is not None
                    and workout_set.execution_mode not in SIDE_MODES
                    and workout_set.is_completed
                    and is_pr_record_set(workout_set)
                    and workout_set.actual_weight is not None
                ):
                    current_max = record["max_weight_kg"]
                    record["max_weight_kg"] = max(
                        float(workout_set.actual_weight),
                        float(current_max) if current_max is not None else 0.0,
                    )

    return {
        "workouts_total": len(due_workouts) + sum(w.user_program_id is None for w in completed),
        "workouts_completed": len(completed),
        "workouts_skipped": len(skipped),
        "workouts_missed": len(missed),
        "adherence_percent": adherence,
        "current_streak": streak,
        "weight_change_kg": weight_change,
        "weights": weights,
        "weekly_volume": [
            {
                "week_start": week_start,
                "completed_workouts": values["completed_workouts"],
                "volume_kg": round(values["volume_kg"], 2),
                "volume_incomplete": values.get("volume_incomplete"),
            }
            for week_start, values in sorted(weekly.items())
        ],
        "personal_records": sorted(
            records.values(),
            key=lambda item: (item["last_performed_on"], item["exercise_title"]),
            reverse=True,
        ),
    }


RIR_VALUES = ("0", "1", "2", "3", "4+")


def _period_exercise_aggregates(
    db: Session, user: User, period_start, period_end, *, workout_ids: list[int] | None = None
) -> list:
    set_reps = sql_completed_set_reps()
    set_volume = sql_completed_set_volume()
    common_rir = sql_common_rir()
    query = (
        db.query(
            UserWorkoutExercise.exercise_id.label("exercise_id"),
            func.count(func.distinct(UserWorkoutExercise.id)).label("performed_session_count"),
            func.count(UserWorkoutSet.id).label("completed_set_count"),
            func.min(UserWorkout.scheduled_date).label("first_performed_on"),
            func.max(UserWorkout.scheduled_date).label("last_performed_on"),
            func.sum(set_reps).label("reps_total"),
            func.count(set_reps).label("reps_recorded_sets"),
            func.max(UserWorkoutSet.actual_weight).label("max_external_load_kg"),
            func.max(UserWorkoutSet.actual_reps * UserWorkoutSet.actual_weight).label(
                "best_set_volume_kg"
            ),
            func.sum(set_volume).label("external_load_volume_kg"),
            func.count(set_volume).label("volume_recorded_sets"),
            func.sum(case((common_rir == "0", 1), else_=0)).label("rir_0"),
            func.sum(case((common_rir == "1", 1), else_=0)).label("rir_1"),
            func.sum(case((common_rir == "2", 1), else_=0)).label("rir_2"),
            func.sum(case((common_rir == "3", 1), else_=0)).label("rir_3"),
            func.sum(case((common_rir == "4+", 1), else_=0)).label("rir_4_plus"),
            func.sum(
                case(
                    (
                        and_(
                            UserWorkoutSet.execution_mode.in_(SIDE_MODES),
                            sql_side_rir_count() == 2,
                            common_rir.is_(None),
                        ),
                        1,
                    ),
                    else_=0,
                )
            ).label("rir_mixed"),
        )
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .join(UserWorkoutExercise, UserWorkoutExercise.workout_id == UserWorkout.id)
        .join(UserWorkoutSet, UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id)
        .filter(
            workout_owner_id() == user.id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(period_start, period_end),
            UserWorkoutSet.is_completed.is_(True),
            working_volume_set_filter(),
        )
    )
    if workout_ids is not None:
        query = query.filter(UserWorkout.id.in_(workout_ids))
    return query.group_by(UserWorkoutExercise.exercise_id).all()


def _period_exercise_session_aggregates(
    db: Session,
    user: User,
    period_start,
    period_end,
) -> list:
    """Return one row per exercise session with completed working sets."""

    return (
        db.query(
            UserWorkoutExercise.exercise_id.label("exercise_id"),
            UserWorkoutExercise.id.label("workout_exercise_id"),
            UserWorkout.id.label("workout_id"),
            UserWorkout.scheduled_date.label("performed_on"),
            func.count(UserWorkoutSet.id).label("completed_set_count"),
        )
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .join(UserWorkoutExercise, UserWorkoutExercise.workout_id == UserWorkout.id)
        .join(UserWorkoutSet, UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id)
        .filter(
            workout_owner_id() == user.id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(period_start, period_end),
            UserWorkoutSet.is_completed.is_(True),
            working_volume_set_filter(),
        )
        .group_by(
            UserWorkoutExercise.exercise_id,
            UserWorkoutExercise.id,
            UserWorkout.id,
            UserWorkout.scheduled_date,
        )
        .all()
    )


def _completed_workout_dates(db: Session, user: User, period_start, period_end) -> list:
    return (
        db.query(UserWorkout.scheduled_date)
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .filter(
            workout_owner_id() == user.id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(period_start, period_end),
        )
        .order_by(UserWorkout.scheduled_date, UserWorkout.id)
        .all()
    )


def _bounded_exercise_history(
    db: Session,
    user: User,
    period_start,
    period_end,
    history_limit: int,
    *,
    workout_ids: list[int] | None = None,
) -> list:
    performed_query = (
        db.query(
            UserWorkoutExercise.id.label("workout_exercise_id"),
            UserWorkoutExercise.exercise_id.label("exercise_id"),
            UserWorkout.id.label("workout_id"),
            UserWorkout.scheduled_date.label("performed_on"),
        )
        .select_from(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .join(UserWorkoutExercise, UserWorkoutExercise.workout_id == UserWorkout.id)
        .join(UserWorkoutSet, UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id)
        .filter(
            workout_owner_id() == user.id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(period_start, period_end),
            UserWorkoutSet.is_completed.is_(True),
            working_volume_set_filter(),
        )
    )
    if workout_ids is not None:
        performed_query = performed_query.filter(UserWorkout.id.in_(workout_ids))
    performed = performed_query.group_by(
        UserWorkoutExercise.id,
        UserWorkoutExercise.exercise_id,
        UserWorkout.id,
        UserWorkout.scheduled_date,
    ).subquery()
    ranked = db.query(
        performed,
        func.row_number()
        .over(
            partition_by=performed.c.exercise_id,
            order_by=(
                performed.c.performed_on.desc(),
                performed.c.workout_id.desc(),
                performed.c.workout_exercise_id.desc(),
            ),
        )
        .label("history_position"),
    ).subquery()
    return (
        db.query(
            ranked.c.exercise_id,
            ranked.c.workout_id,
            ranked.c.workout_exercise_id,
            ranked.c.performed_on,
            UserWorkoutSet.id.label("set_id"),
            UserWorkoutSet.execution_mode,
            UserWorkoutSet.first_side,
            UserWorkoutSet.set_number,
            sql_completed_set_reps().label("actual_reps"),
            UserWorkoutSet.actual_weight,
            sql_completed_set_volume().label("set_volume"),
            UserWorkoutSet.rir,
            UserWorkoutSet.set_kind,
            UserWorkoutSet.reached_failure,
            UserWorkoutSet.planned_role,
            UserWorkoutSet.planned_position,
        )
        .join(
            UserWorkoutSet,
            UserWorkoutSet.workout_exercise_id == ranked.c.workout_exercise_id,
        )
        .filter(
            ranked.c.history_position <= history_limit,
            UserWorkoutSet.is_completed.is_(True),
            working_volume_set_filter(),
        )
        .order_by(
            ranked.c.exercise_id,
            ranked.c.performed_on.desc(),
            ranked.c.workout_id.desc(),
            ranked.c.workout_exercise_id.desc(),
            UserWorkoutSet.set_number.asc(),
            UserWorkoutSet.id.asc(),
        )
        .all()
    )


def _exercise_metadata(db: Session, user: User, exercise_ids: set[int]) -> dict[int, dict]:
    if not exercise_ids:
        return {}
    rows = (
        db.query(
            Exercise.id.label("exercise_id"),
            Exercise.source_exercise_id,
            Exercise.created_by_user_id,
            Exercise.title,
            Exercise.is_deleted,
            ExerciseMuscle.role.label("muscle_role"),
            Muscle.identifier.label("muscle_id"),
            Muscle.name.label("muscle_name"),
            Equipment.identifier.label("equipment_id"),
        )
        .select_from(Exercise)
        .outerjoin(ExerciseMuscle, ExerciseMuscle.exercise_id == Exercise.id)
        .outerjoin(Muscle, Muscle.id == ExerciseMuscle.muscle_id)
        .outerjoin(ExerciseEquipment, ExerciseEquipment.exercise_id == Exercise.id)
        .outerjoin(Equipment, Equipment.id == ExerciseEquipment.equipment_id)
        .filter(
            or_(
                Exercise.id.in_(exercise_ids),
                and_(
                    Exercise.created_by_user_id == user.id,
                    Exercise.source_exercise_id.in_(exercise_ids),
                ),
            )
        )
        .order_by(Exercise.id)
        .all()
    )
    stored: dict[int, dict] = {}
    for row in rows:
        item = stored.setdefault(
            row.exercise_id,
            {
                "id": row.exercise_id,
                "source_exercise_id": row.source_exercise_id,
                "created_by_user_id": row.created_by_user_id,
                "title": row.title,
                "is_deleted": row.is_deleted,
                "muscles": set(),
                "equipment": set(),
            },
        )
        if row.muscle_id is not None:
            item["muscles"].add((row.muscle_role, row.muscle_id, row.muscle_name))
        if row.equipment_id is not None:
            item["equipment"].add(row.equipment_id)

    overrides = {
        item["source_exercise_id"]: item
        for item in stored.values()
        if item["source_exercise_id"] in exercise_ids
        and item["created_by_user_id"] == user.id
        and not item["is_deleted"]
    }
    return {
        exercise_id: overrides.get(exercise_id, stored.get(exercise_id, {}))
        for exercise_id in exercise_ids
    }


def _history_sides(db: Session, rows: list) -> dict[int, list[UserWorkoutSetSide]]:
    side_set_ids = [row.set_id for row in rows if row.execution_mode in SIDE_MODES]
    if not side_set_ids:
        return {}
    result: dict[int, list[UserWorkoutSetSide]] = defaultdict(list)
    for side in db.query(UserWorkoutSetSide).filter(
        UserWorkoutSetSide.workout_set_id.in_(side_set_ids)
    ):
        result[side.workout_set_id].append(side)
    return result


def _serialize_training_session(rows: list, sides: dict[int, list[UserWorkoutSetSide]]) -> dict:
    sets: list[dict] = []
    reps_total = 0
    reps_recorded_sets = 0
    max_external_load: float | None = None
    external_load_volume = 0.0
    volume_recorded_sets = 0
    for row in rows:
        reps = row.actual_reps
        external_load = float(row.actual_weight) if row.actual_weight is not None else None
        set_volume = float(row.set_volume) if row.set_volume is not None else None
        if reps is not None:
            reps_total += reps
            reps_recorded_sets += 1
        if external_load is not None:
            max_external_load = (
                external_load
                if max_external_load is None
                else max(max_external_load, external_load)
            )
        if set_volume is not None:
            external_load_volume += set_volume
            volume_recorded_sets += 1
        serialized = {
            "set_number": row.set_number,
            "reps": reps,
            "external_load_kg": external_load,
            "external_load_volume_kg": (round(set_volume, 2) if set_volume is not None else None),
            "rir": row.rir,
            "set_kind": row.set_kind,
            "reached_failure": row.reached_failure,
        }
        if row.execution_mode in SIDE_MODES:
            serialized.update(
                {
                    "execution_mode": row.execution_mode,
                    "first_side": row.first_side,
                    "sides": serialize_side_results(sides.get(row.set_id, [])),
                }
            )
        if row.planned_role is not None:
            serialized.update(
                {
                    "planned_role": row.planned_role,
                    "planned_position": row.planned_position,
                    "analytics_bucket": set_analytics_bucket(row),
                }
            )
        sets.append(serialized)
    first = rows[0]
    return {
        "workout_id": first.workout_id,
        "workout_exercise_id": first.workout_exercise_id,
        "performed_on": first.performed_on,
        "completed_set_count": len(rows),
        "reps_total": reps_total if reps_recorded_sets else None,
        "reps_recorded_sets": reps_recorded_sets,
        "max_external_load_kg": max_external_load,
        "external_load_volume_kg": (
            round(external_load_volume, 2) if volume_recorded_sets else None
        ),
        "volume_recorded_sets": volume_recorded_sets,
        "sets": sets,
    }


def build_week_type_training_analytics(
    db: Session,
    user: User,
    period_start: date,
    period_end: date,
    *,
    week_type: Literal["light", "medium", "heavy"],
    exercise_history_limit: int,
) -> dict:
    workouts = (
        db.query(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .options(joinedload(UserWorkout.user_program))
        .filter(
            workout_owner_id() == user.id,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(period_start, period_end),
        )
        .all()
    )
    program_ids = {item.user_program_id for item in workouts if item.user_program_id is not None}
    revisions_by_program: dict[int, list[ProgramRevision]] = defaultdict(list)
    if program_ids:
        revisions = (
            db.query(ProgramRevision)
            .filter(ProgramRevision.user_program_id.in_(program_ids))
            .order_by(ProgramRevision.user_program_id, ProgramRevision.revision_number)
            .all()
        )
        for revision in revisions:
            revisions_by_program[revision.user_program_id].append(revision)
    selected_ids = []
    untyped = unknown = 0
    for workout in workouts:
        if workout.user_program_id is None:
            untyped += 1
            continue
        actual_type, known = workout_cycle_week_type(
            db, workout, revisions_by_program[workout.user_program_id]
        )
        if not known:
            unknown += 1
        elif actual_type is None:
            untyped += 1
        elif actual_type == week_type:
            selected_ids.append(workout.id)

    aggregates = _period_exercise_aggregates(
        db, user, period_start, period_end, workout_ids=selected_ids
    )
    history = _bounded_exercise_history(
        db, user, period_start, period_end, exercise_history_limit, workout_ids=selected_ids
    )
    sides = _history_sides(db, history)
    metadata = _exercise_metadata(db, user, {row.exercise_id for row in aggregates})
    history_groups: dict[tuple[int, int], list] = defaultdict(list)
    for row in history:
        history_groups[(row.exercise_id, row.workout_exercise_id)].append(row)
    sessions: dict[int, list[dict]] = defaultdict(list)
    for (exercise_id, _), rows in history_groups.items():
        sessions[exercise_id].append(_serialize_training_session(rows, sides))
    exercises = []
    for row in aggregates:
        details = metadata.get(row.exercise_id, {})
        exercise_sessions = sessions[row.exercise_id]
        exercise_sessions.sort(
            key=lambda item: (
                item["performed_on"],
                item["workout_id"],
                item["workout_exercise_id"],
            ),
            reverse=True,
        )
        exercises.append(
            {
                "exercise_id": row.exercise_id,
                "exercise_title": details.get("title", f"Упражнение {row.exercise_id}"),
                "uses_bodyweight_equipment": "bodyweight" in details.get("equipment", set()),
                "performed_session_count": row.performed_session_count,
                "completed_set_count": row.completed_set_count,
                "first_performed_on": row.first_performed_on,
                "last_performed_on": row.last_performed_on,
                "reps_total": int(row.reps_total) if row.reps_total is not None else None,
                "reps_recorded_sets": row.reps_recorded_sets,
                "max_external_load_kg": float(row.max_external_load_kg)
                if row.max_external_load_kg is not None
                else None,
                "best_set_volume_kg": round(float(row.best_set_volume_kg), 2)
                if row.best_set_volume_kg is not None
                else None,
                "external_load_volume_kg": round(float(row.external_load_volume_kg), 2)
                if row.external_load_volume_kg is not None
                else None,
                "volume_recorded_sets": row.volume_recorded_sets,
                "history_truncated": row.performed_session_count > len(exercise_sessions),
                "sessions": exercise_sessions,
            }
        )
    exercises.sort(
        key=lambda item: (item["last_performed_on"], item["exercise_title"]), reverse=True
    )
    volume_count = sum(row.volume_recorded_sets for row in aggregates)
    return {
        "week_type": week_type,
        "period_start": period_start,
        "period_end": period_end,
        "exercise_history_limit": exercise_history_limit,
        "completed_workout_count": len(selected_ids),
        "completed_set_count": sum(row.completed_set_count for row in aggregates),
        "external_load_volume_kg": round(
            sum(float(row.external_load_volume_kg or 0) for row in aggregates), 2
        )
        if volume_count
        else None,
        "volume_recorded_sets": volume_count,
        "untyped_workout_count": untyped,
        "unknown_type_workout_count": unknown,
        "exercises": exercises,
    }


def build_training_analytics(
    db: Session,
    user: User,
    period_days: int,
    *,
    exercise_history_limit: int,
) -> dict:
    bounds = resolve_progress_bounds(user, period_days)
    return _build_training_analytics(
        db,
        user,
        bounds.start,
        bounds.end,
        exercise_history_limit=exercise_history_limit,
    )


def compare_training_blocks(
    db: Session, actor: User, program_id: int, baseline_id: int, comparison_id: int
) -> dict:
    program, _role = get_program_for_actor(db, actor, program_id)
    owner = db.query(User).filter(User.id == program.user_id).one()
    blocks = {block["id"]: block for block in list_training_blocks(db, actor, program_id)}
    if baseline_id not in blocks or comparison_id not in blocks:
        raise ProgramError("Training block not found")
    baseline, comparison = blocks[baseline_id], blocks[comparison_id]
    if any(block["duration_days"] > MAX_REPORT_DAYS for block in (baseline, comparison)):
        raise ProgramError("Слишком длинный период для сравнения блоков")

    revisions = (
        db.query(ProgramRevision).filter(ProgramRevision.user_program_id == program_id).all()
    )
    revision_by_number = {item.revision_number: item for item in revisions}

    def summarize(block: dict) -> tuple[dict, set[int]]:
        workouts = (
            db.query(UserWorkout)
            .filter(
                UserWorkout.user_program_id == program_id,
                UserWorkout.status == "completed",
                UserWorkout.scheduled_date.between(block["start_date"], block["end_date"]),
            )
            .all()
        )
        expected_context = tuple(
            _canonical_json(
                block[field].isoformat() if field in {"start_date", "end_date"} else block[field]
            )
            for field in (
                "id",
                "start_date",
                "end_date",
                "purpose",
                "is_deload",
                "priority_muscle_ids",
            )
        )
        workout_ids = []
        for workout in workouts:
            revision_number = workout.plan_revision_number or _revision_for_completion(
                revisions, workout.completed_at
            )
            revision = revision_by_number.get(revision_number)
            if (
                revision is not None
                and _snapshot_block_context(revision, workout) == expected_context
            ):
                workout_ids.append(workout.id)
        aggregates = _period_exercise_aggregates(
            db, owner, block["start_date"], block["end_date"], workout_ids=workout_ids
        )
        working_session_count = (
            db.query(func.count(func.distinct(UserWorkoutExercise.workout_id)))
            .join(UserWorkoutSet, UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id)
            .filter(
                UserWorkoutExercise.workout_id.in_(workout_ids),
                UserWorkoutSet.is_completed.is_(True),
                working_volume_set_filter(),
            )
            .scalar()
        )
        set_count = sum(row.completed_set_count for row in aggregates)
        volume_count = sum(row.volume_recorded_sets for row in aggregates)
        summary = {
            "block_id": block["id"],
            "title": block["title"],
            "start_date": block["start_date"],
            "end_date": block["end_date"],
            "completed_workout_count": len(workout_ids),
            "working_session_count": working_session_count,
            "unverified_workout_count": len(workouts) - len(workout_ids),
            "working_set_count": set_count,
            "volume_recorded_set_count": volume_count,
            "external_load_volume_kg": round(
                sum(float(row.external_load_volume_kg or 0) for row in aggregates), 2
            )
            if volume_count
            else None,
        }
        return summary, {row.exercise_id for row in aggregates}

    baseline_summary, baseline_exercises = summarize(baseline)
    comparison_summary, comparison_exercises = summarize(comparison)
    reasons = []
    if baseline["end_date"] >= comparison["start_date"]:
        reasons.append("non_sequential_blocks")
    if baseline["duration_days"] != comparison["duration_days"]:
        reasons.append("different_duration")
    if any(
        block["status"] != "completed" or block["end_date"] >= today_for_user(owner)
        for block in (baseline, comparison)
    ):
        reasons.append("block_not_completed")
    if any(
        baseline[field] != comparison[field]
        for field in ("is_deload", "purpose", "priority_muscle_ids")
    ):
        reasons.append("different_block_context")
    if any(
        summary["unverified_workout_count"] for summary in (baseline_summary, comparison_summary)
    ):
        reasons.append("unverified_workout_context")
    if any(
        summary["working_session_count"] < 2 for summary in (baseline_summary, comparison_summary)
    ):
        reasons.append("insufficient_working_sets")
    if baseline_exercises != comparison_exercises:
        reasons.append("different_exercises")
    complete_volume = all(
        summary["volume_recorded_set_count"] == summary["working_set_count"]
        and summary["external_load_volume_kg"] is not None
        for summary in (baseline_summary, comparison_summary)
    )
    return {
        "baseline": baseline_summary,
        "comparison": comparison_summary,
        "reason_keys": reasons,
        "comparable": not reasons,
        "volume_comparable": not reasons and complete_volume,
        "working_set_count_change": comparison_summary["working_set_count"]
        - baseline_summary["working_set_count"]
        if not reasons
        else None,
        "external_load_volume_kg_change": round(
            comparison_summary["external_load_volume_kg"]
            - baseline_summary["external_load_volume_kg"],
            2,
        )
        if not reasons and complete_volume
        else None,
    }


def build_training_analytics_for_range(
    db: Session,
    user: User,
    period_start,
    period_end,
    *,
    exercise_history_limit: int,
) -> dict:
    if period_end < period_start:
        raise ValueError("period_end must not be before period_start")
    if (period_end - period_start).days + 1 > MAX_REPORT_DAYS:
        raise ValueError(f"period cannot exceed {MAX_REPORT_DAYS} days")
    return _build_training_analytics(
        db,
        user,
        period_start,
        period_end,
        exercise_history_limit=exercise_history_limit,
    )


def _build_training_analytics(
    db: Session,
    user: User,
    period_start,
    period_end,
    *,
    exercise_history_limit: int,
) -> dict:
    if not 1 <= exercise_history_limit <= 100:
        raise ValueError("exercise_history_limit must be between 1 and 100")

    period_days = (period_end - period_start).days + 1
    previous_period_start = period_start - timedelta(days=period_days)
    previous_period_end = period_start - timedelta(days=1)
    training_counts = collect_training_data_counts(
        db,
        user_ids=[user.id],
        period_starts={user.id: period_start},
        period_ends={user.id: period_end},
    )[user.id]
    aggregates = _period_exercise_aggregates(db, user, period_start, period_end)
    period_session_rows = _period_exercise_session_aggregates(
        db,
        user,
        previous_period_start,
        period_end,
    )
    previous_workout_dates = _completed_workout_dates(
        db,
        user,
        previous_period_start,
        previous_period_end,
    )
    exercise_ids = {row.exercise_id for row in aggregates}
    exercise_ids.update(row.exercise_id for row in period_session_rows)
    history_rows = _bounded_exercise_history(
        db,
        user,
        period_start,
        period_end,
        exercise_history_limit,
    )
    metadata = _exercise_metadata(db, user, exercise_ids)

    history_groups: dict[tuple[int, int], list] = defaultdict(list)
    sides = _history_sides(db, history_rows)
    for row in history_rows:
        history_groups[(row.exercise_id, row.workout_exercise_id)].append(row)
    sessions_by_exercise: dict[int, list[dict]] = defaultdict(list)
    for (exercise_id, _workout_exercise_id), rows in history_groups.items():
        sessions_by_exercise[exercise_id].append(_serialize_training_session(rows, sides))

    workload_buckets: dict[tuple[str, str], dict[str, dict | None]] = {}
    workload_contributors: dict[tuple[str, str], dict[int, dict]] = defaultdict(dict)

    for row in period_session_rows:
        item_metadata = metadata.get(row.exercise_id, {})
        muscle_roles: dict[tuple[str, str], set[str]] = defaultdict(set)
        for role, muscle_id, muscle_name in item_metadata.get("muscles", set()):
            muscle_roles[(muscle_id, muscle_name)].add(role)
        period_key = "current" if period_start <= row.performed_on <= period_end else "previous"
        for muscle_key, roles in muscle_roles.items():
            workload = workload_buckets.setdefault(
                muscle_key,
                {"current": None, "previous": None},
            )
            period_workload = workload[period_key]
            if period_workload is None:
                period_workload = {
                    "completed_set_count": 0,
                    "primary_completed_set_count": 0,
                    "secondary_completed_set_count": 0,
                    "workout_ids": set(),
                }
                workload[period_key] = period_workload
            set_count = int(row.completed_set_count)
            period_workload["completed_set_count"] += set_count
            period_workload["workout_ids"].add(row.workout_id)
            if "primary" in roles:
                period_workload["primary_completed_set_count"] += set_count
            if "secondary" in roles:
                period_workload["secondary_completed_set_count"] += set_count

            if period_key == "current":
                contributor = workload_contributors[muscle_key].setdefault(
                    row.exercise_id,
                    {
                        "workout_ids": set(),
                        "completed_set_count": 0,
                        "contribution_roles": set(),
                    },
                )
                contributor["workout_ids"].add(row.workout_id)
                contributor["completed_set_count"] += set_count
                contributor["contribution_roles"].update(roles)

    completed_sets_without_muscle_metadata = 0
    rir_distribution = dict.fromkeys(RIR_VALUES, 0)
    exercises: list[dict] = []
    exercise_payloads: dict[int, dict] = {}

    for row in aggregates:
        item_metadata = metadata.get(row.exercise_id, {})
        muscles = item_metadata.get("muscles", set())
        if not muscles:
            completed_sets_without_muscle_metadata += row.completed_set_count

        for value in RIR_VALUES:
            rir_distribution[value] += int(getattr(row, f"rir_{value.replace('+', '_plus')}") or 0)

        sessions = sessions_by_exercise[row.exercise_id]
        sessions.sort(
            key=lambda session: (
                session["performed_on"],
                session["workout_id"],
                session["workout_exercise_id"],
            ),
            reverse=True,
        )
        exercise_payloads[row.exercise_id] = {
            "exercise_id": row.exercise_id,
            "exercise_title": item_metadata.get("title", f"Упражнение {row.exercise_id}"),
            "uses_bodyweight_equipment": "bodyweight" in item_metadata.get("equipment", set()),
            "performed_session_count": row.performed_session_count,
            "completed_set_count": row.completed_set_count,
            "first_performed_on": row.first_performed_on,
            "last_performed_on": row.last_performed_on,
            "reps_total": int(row.reps_total) if row.reps_total is not None else None,
            "reps_recorded_sets": row.reps_recorded_sets,
            "max_external_load_kg": (
                float(row.max_external_load_kg) if row.max_external_load_kg is not None else None
            ),
            "best_set_volume_kg": (
                round(float(row.best_set_volume_kg), 2)
                if row.best_set_volume_kg is not None
                else None
            ),
            "external_load_volume_kg": (
                round(float(row.external_load_volume_kg), 2)
                if row.external_load_volume_kg is not None
                else None
            ),
            "volume_recorded_sets": row.volume_recorded_sets,
            "history_truncated": row.performed_session_count > len(sessions),
            "sessions": sessions,
        }
        exercises.append(exercise_payloads[row.exercise_id])

    exercises.sort(
        key=lambda item: (item["last_performed_on"], item["exercise_title"]),
        reverse=True,
    )
    completed_set_count = sum(row.completed_set_count for row in aggregates)
    reps_recorded_sets = sum(row.reps_recorded_sets for row in aggregates)
    volume_recorded_sets = sum(row.volume_recorded_sets for row in aggregates)
    rir_mixed_sets = sum(int(row.rir_mixed or 0) for row in aggregates)
    rir_recorded_sets = sum(rir_distribution.values()) + rir_mixed_sets

    def workload_period_payload(values: dict | None) -> dict | None:
        if values is None:
            return None
        completed_session_count = len(values["workout_ids"])
        return {
            "completed_set_count": values["completed_set_count"],
            "primary_completed_set_count": values["primary_completed_set_count"],
            "secondary_completed_set_count": values["secondary_completed_set_count"],
            "completed_session_count": completed_session_count,
            "frequency_per_week": round(completed_session_count * 7 / period_days, 2),
        }

    muscle_group_workload: list[dict] = []

    def workload_sort_key(
        item: tuple[tuple[str, str], dict[str, dict | None]],
    ) -> tuple[int, str]:
        period = item[1]["current"] or item[1]["previous"]
        if period is None:
            raise AssertionError("workload bucket has no period")
        return (-int(period["completed_set_count"]), item[0][1])

    for (muscle_id, muscle_name), workload in sorted(
        workload_buckets.items(),
        key=workload_sort_key,
    ):
        current = workload_period_payload(workload["current"])
        previous = workload_period_payload(workload["previous"])
        if current is not None and previous is not None:
            completed_set_count_change = (
                current["completed_set_count"] - previous["completed_set_count"]
            )
            frequency_per_week_change = round(
                current["frequency_per_week"] - previous["frequency_per_week"],
                2,
            )
            trend = (
                "increased"
                if completed_set_count_change > 0
                else "decreased"
                if completed_set_count_change < 0
                else "unchanged"
            )
        else:
            completed_set_count_change = None
            frequency_per_week_change = None
            trend = "no_comparable_data"

        contributors: list[dict] = []
        for exercise_id, contributor in workload_contributors[(muscle_id, muscle_name)].items():
            exercise = exercise_payloads.get(exercise_id)
            if exercise is None:
                continue
            contributors.append(
                {
                    "exercise_id": exercise_id,
                    "exercise_title": exercise["exercise_title"],
                    "contribution_roles": sorted(contributor["contribution_roles"]),
                    "completed_set_count": contributor["completed_set_count"],
                    "performed_session_count": len(contributor["workout_ids"]),
                    "history_truncated": exercise["history_truncated"],
                    "sessions": exercise["sessions"],
                }
            )
        contributors.sort(
            key=lambda item: (
                exercise_payloads[item["exercise_id"]]["last_performed_on"],
                item["exercise_title"],
            ),
            reverse=True,
        )
        muscle_group_workload.append(
            {
                "muscle_id": muscle_id,
                "muscle_name": muscle_name,
                "current": current,
                "previous": previous,
                "completed_set_count_change": completed_set_count_change,
                "frequency_per_week_change": frequency_per_week_change,
                "trend": trend,
                "contributing_exercises": contributors,
            }
        )

    def exposure_payload(role: str) -> list[dict]:
        values = {
            key: workload["current"][f"{role}_completed_set_count"]
            for key, workload in workload_buckets.items()
            if workload["current"] is not None
            and workload["current"][f"{role}_completed_set_count"] > 0
        }
        return [
            {
                "muscle_id": muscle_id,
                "muscle_name": muscle_name,
                "completed_set_count": completed_sets,
            }
            for (muscle_id, muscle_name), completed_sets in sorted(
                values.items(), key=lambda item: (-item[1], item[0][1])
            )
        ]

    return {
        "period_days": period_days,
        "period_start": period_start,
        "period_end": period_end,
        "previous_period_start": previous_period_start,
        "previous_period_end": previous_period_end,
        "exercise_history_limit": exercise_history_limit,
        "completed_set_count": completed_set_count,
        "completed_workout_count": training_counts.completed_workout_count,
        "frequency_per_week": round(training_counts.completed_workout_count * 7 / period_days, 2),
        "previous_completed_workout_count": len(previous_workout_dates),
        "previous_frequency_per_week": round(len(previous_workout_dates) * 7 / period_days, 2),
        "reps_total": (
            sum(int(row.reps_total or 0) for row in aggregates) if reps_recorded_sets else None
        ),
        "reps_recorded_sets": reps_recorded_sets,
        "external_load_volume_kg": (
            round(sum(float(row.external_load_volume_kg or 0) for row in aggregates), 2)
            if volume_recorded_sets
            else None
        ),
        "volume_recorded_sets": volume_recorded_sets,
        "exercises": exercises,
        "rir": {
            "completed_set_count": completed_set_count,
            "recorded_set_count": rir_recorded_sets,
            "missing_set_count": completed_set_count - rir_recorded_sets,
            "mixed_side_set_count": rir_mixed_sets,
            "distribution": [
                {"value": value, "completed_set_count": rir_distribution[value]}
                for value in RIR_VALUES
            ],
        },
        "primary_muscle_exposure": exposure_payload("primary"),
        "secondary_muscle_exposure": exposure_payload("secondary"),
        "muscle_group_workload": muscle_group_workload,
        "completed_sets_without_muscle_metadata": completed_sets_without_muscle_metadata,
        "data_sufficiency": build_training_data_sufficiency(training_counts),
    }


def build_workout_timeline(
    db: Session,
    user: User,
    limit: int = 30,
    *,
    workout_id: int | None = None,
) -> list[dict]:
    display_map = get_visible_exercise_display_map(db, user)
    workouts = list(reversed(_load_workouts(db, user, workout_id=workout_id)))[:limit]
    result: list[dict] = []
    for workout in workouts:
        completed_sets = 0
        volume = 0.0
        volume_incomplete = False
        exercises: list[dict] = []
        for exercise in sorted(workout.exercises, key=lambda item: item.sort_order):
            sets = []
            for workout_set in sorted(exercise.sets, key=lambda item: item.set_number):
                completed_sets += int(workout_set.is_completed)
                volume += _completed_set_volume(workout_set)
                if (
                    workout_set.is_completed
                    and workout_set.execution_mode in SIDE_MODES
                    and counts_toward_working_volume(workout_set)
                    and completed_set_volume(workout_set) is None
                ):
                    volume_incomplete = True
                serialized_set: dict[str, object] = {
                    "set_number": workout_set.set_number,
                    "actual_reps": workout_set.actual_reps,
                    "actual_weight": workout_set.actual_weight,
                    "rir": workout_set.rir,
                    "set_kind": workout_set.set_kind,
                    "reached_failure": workout_set.reached_failure,
                    "is_completed": workout_set.is_completed,
                }
                if workout_set.execution_mode in SIDE_MODES:
                    serialized_set.update(
                        {
                            "execution_mode": workout_set.execution_mode,
                            "first_side": workout_set.first_side,
                            "sides": serialize_sides(workout_set),
                        }
                    )
                if workout_set.planned_role is not None:
                    serialized_set.update(
                        {
                            "planned_role": workout_set.planned_role,
                            "planned_position": workout_set.planned_position,
                        }
                    )
                sets.append(serialized_set)
            exercises.append(
                {
                    "workout_exercise_id": exercise.id,
                    "exercise_id": exercise.exercise_id,
                    "exercise_title": (
                        display_map[exercise.exercise_id].title
                        if exercise.exercise_id in display_map
                        else (
                            exercise.exercise.title
                            if exercise.exercise is not None
                            else f"Упражнение {exercise.exercise_id}"
                        )
                    ),
                    "notes": exercise.notes,
                    "superset_group": exercise.superset_group,
                    "superset_order": exercise.superset_order,
                    "sets": sets,
                }
            )
        result.append(
            {
                "id": workout.id,
                "scheduled_date": workout.scheduled_date,
                "scheduled_time": workout.scheduled_time,
                "title": workout.title,
                "status": workout.status,
                "completed_at": workout.completed_at,
                "completed_sets": completed_sets,
                "volume_kg": round(volume, 2),
                "volume_incomplete": volume_incomplete or None,
                "completion_feedback": workout.completion_feedback,
                "completion_note": workout.completion_note,
                "exercises": exercises,
            }
        )
    return result
