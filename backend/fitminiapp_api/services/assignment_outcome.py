"""A single, explicit assignment association. No inference from coach or exercise text."""

from datetime import UTC, datetime

from sqlalchemy import func
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import local_naive_to_utc_naive_strict
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback
from fitminiapp_api.models.exercise import Exercise
from fitminiapp_api.models.program import (
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
)
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.schemas.coach_reviews import (
    AssignmentSource,
    AssignmentTarget,
    CoachCheckInReviewRequest,
    PreviousAssignment,
    VerifyAssignment,
)
from fitminiapp_api.services.audit import record_audit_event


class CoachReviewError(Exception):
    def __init__(self, detail: str, status_code: int = 400):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _selected(
    db: Session,
    coach: User,
    client_id: int,
    check_in_id: int,
    relationship_id: int,
    *,
    lock: bool = False,
) -> WeeklyCheckIn:
    query = (
        db.query(WeeklyCheckIn)
        .join(User, User.id == WeeklyCheckIn.user_id)
        .join(CoachClient, CoachClient.client_user_id == User.id)
        .filter(
            WeeklyCheckIn.id == check_in_id,
            WeeklyCheckIn.status == "completed",
            User.id == client_id,
            User.is_active.is_(True),
            CoachClient.id == relationship_id,
            CoachClient.coach_user_id == coach.id,
            CoachClient.status == "active",
            CoachClient.nutrition_access.is_(True),
        )
    )
    if lock:
        query = query.with_for_update()
    current = query.one_or_none()
    if current is None:
        raise CoachReviewError("Анкета недоступна", 404)
    return current


def _targets(db: Session, client_id: int):
    return (
        db.query(UserWorkoutExercise, UserWorkout, Exercise)
        .select_from(UserWorkoutExercise)
        .join(UserWorkout, UserWorkout.id == UserWorkoutExercise.workout_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .join(Exercise, Exercise.id == UserWorkoutExercise.exercise_id)
        .filter(
            UserProgram.user_id == client_id,
            UserProgram.is_active.is_(True),
            UserWorkout.status == "planned",
            func.coalesce(UserWorkoutExercise.metric_type, Exercise.metric_type, "strength")
            == "strength",
        )
    )


def assignment_targets(
    db: Session, coach: User, client_id: int, check_in_id: int, relationship_id: int
) -> list[AssignmentTarget]:
    _selected(db, coach, client_id, check_in_id, relationship_id)
    rows = (
        _targets(db, client_id)
        .order_by(
            UserWorkout.scheduled_date,
            UserWorkout.id,
            UserWorkoutExercise.sort_order,
            UserWorkoutExercise.id,
        )
        .limit(100)
    )
    return [
        AssignmentTarget(
            id=entry.id,
            exercise_id=entry.exercise_id,
            scheduled_date=workout.scheduled_date,
            position=entry.sort_order,
            title=exercise.title,
            workout_title=workout.title,
        )
        for entry, workout, exercise in rows
    ]


def require_target(
    db: Session, client_id: int, relation: CoachClient, payload: CoachCheckInReviewRequest
) -> None:
    if relation.nutrition_access is not True:
        raise CoachReviewError("Задание недоступно", 404)
    match = (
        _targets(db, client_id)
        .filter(
            UserWorkoutExercise.id == payload.target_workout_exercise_id,
            UserWorkoutExercise.exercise_id == payload.target_exercise_id,
        )
        .with_for_update(of=(UserWorkoutExercise, UserWorkout, UserProgram))
        .one_or_none()
    )
    if not match:
        raise CoachReviewError("Упражнение недоступно. Проверьте план.", 409)


def _source(
    db: Session, row: ClientCheckInFeedback, current: WeeklyCheckIn, cutoff: datetime
) -> AssignmentSource | None:
    if not row.target_workout_exercise_id or not row.target_exercise_id:
        return None
    # Match the performed exercise in the selected reporting period, including extra sets.
    # Check RIR only AFTER choosing the last working set. Never fall back to an earlier RIR.
    match = (
        db.query(UserWorkoutSet, UserWorkoutExercise, UserWorkout)
        .select_from(UserWorkoutSet)
        .join(UserWorkoutExercise, UserWorkoutExercise.id == UserWorkoutSet.workout_exercise_id)
        .join(UserWorkout, UserWorkout.id == UserWorkoutExercise.workout_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == current.user_id,
            UserWorkoutExercise.id == row.target_workout_exercise_id,
            UserWorkoutExercise.exercise_id == row.target_exercise_id,
            UserWorkoutExercise.history_imported.is_not(True),
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date.between(
                current.week_start, min(current.submitted_on, current.week_end)
            ),
            UserWorkout.completed_at_utc.between(row.created_at, cutoff),
            UserWorkoutSet.is_completed.is_(True),
            UserWorkoutSet.set_kind == "working",
            UserWorkoutSet.set_kind_known.is_not(False),
        )
        .order_by(UserWorkoutSet.set_number.desc(), UserWorkoutSet.id.desc())
        .first()
    )
    if match is None:
        return None
    item, entry, workout = match
    if item.rir is None or not entry.completed_title:
        return None
    return AssignmentSource(
        workout_id=workout.id,
        workout_exercise_id=entry.id,
        set_id=item.id,
        version=item.version,
        title=entry.completed_title,
        day=workout.scheduled_date,
        set_number=item.set_number,
        reps=item.actual_reps,
        weight=float(item.actual_weight) if item.actual_weight is not None else None,
        rir=item.rir,
    )


def _utc(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=UTC) if value else None


def previous_assignment(
    db: Session,
    coach: User,
    client_id: int,
    check_in_id: int,
    relationship_id: int,
    decision: VerifyAssignment | None = None,
) -> PreviousAssignment | None:
    current = _selected(
        db, coach, client_id, check_in_id, relationship_id, lock=decision is not None
    )
    # Weekly submissions store wall time in the snapshot zone. Feedback and sets use UTC.
    try:
        cutoff = local_naive_to_utc_naive_strict(current.created_at, current.timezone)
    except ValueError as exc:
        if decision:
            raise CoachReviewError("Время отправки анкеты недоступно.", 409) from exc
        return None
    query = (
        db.query(ClientCheckInFeedback, WeeklyCheckIn)
        .join(WeeklyCheckIn, WeeklyCheckIn.id == ClientCheckInFeedback.check_in_id)
        .filter(
            WeeklyCheckIn.user_id == client_id,
            WeeklyCheckIn.status == "completed",
            WeeklyCheckIn.week_start < current.week_start,
            ClientCheckInFeedback.relationship_id == relationship_id,
            ClientCheckInFeedback.task_title.is_not(None),
            ClientCheckInFeedback.created_at <= cutoff,
        )
        .order_by(WeeklyCheckIn.week_start.desc(), ClientCheckInFeedback.id.desc())
    )
    if decision:
        query = query.with_for_update(of=ClientCheckInFeedback)
    match = query.first()
    if not match:
        if decision:
            raise CoachReviewError("Задание недоступно", 404)
        return None
    row, origin = match
    source = _source(db, row, current, cutoff)
    if decision:
        if (
            row.id,
            _utc(row.due_at),
            _utc(row.completed_at),
            source.set_id if source else None,
            source.version if source else None,
        ) != (
            decision.feedback_id,
            decision.due_at,
            decision.completed_at,
            decision.set_id,
            decision.set_version,
        ):
            raise CoachReviewError("Данные изменились. Проверьте задание ещё раз.", 409)
        if not row.verified_at:
            row.verified_at = datetime.now(UTC).replace(tzinfo=None)
            row.verified_for_check_in_id = current.id
            record_audit_event(
                db,
                actor_user_id=coach.id,
                target_user_id=client_id,
                action="coach.assignment_verified",
                resource_type="client_check_in_feedback",
                resource_id=row.id,
                details={"check_in_id": current.id},
            )
    result = PreviousAssignment(
        id=row.id,
        origin_id=origin.id,
        week_start=origin.week_start,
        week_end=origin.week_end,
        title=row.task_title,
        due_at=_utc(row.due_at),
        completed_at=_utc(row.completed_at),
        verified_at=_utc(row.verified_at),
        source=source,
    )
    if decision:
        db.commit()
    return result
