from datetime import UTC, date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.encoders import jsonable_encoder
from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session, contains_eager, joinedload

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.api.v1.workout_rest import _as_response as serialize_rest_session
from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.feedback import WorkoutComment, WorkoutCommentRevision
from fitminiapp_api.models.notification import Notification
from fitminiapp_api.models.program import (
    ProgramRevision,
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
    WorkoutAdaptation,
)
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.models.workout_history_import import ImportedWorkout
from fitminiapp_api.models.workout_rest import WorkoutRestSession
from fitminiapp_api.schemas.cardio import (
    CardioLibrary,
    CardioSessionCreate,
    CardioSessionResponse,
    CardioSessionUpdate,
    CardioStatus,
)
from fitminiapp_api.schemas.feedback import WorkoutCommentResponse, WorkoutCommentView
from fitminiapp_api.schemas.program import EquipmentIdentifier
from fitminiapp_api.schemas.progress import (
    NutritionReportPeriod,
    NutritionReportResponse,
    ProgressPeriodDays,
    ProgressReportDownloadLinkResponse,
    ProgressReportResponse,
    ProgressSummaryResponse,
)
from fitminiapp_api.schemas.workout import (
    ActivityHeatmapResponse,
    BodyMeasurementDefinitionCreate,
    BodyMeasurementDefinitionResponse,
    BodyMeasurementDefinitionUpdate,
    BodyMeasurementResponse,
    BodyMeasurementSave,
    PersonalProgressionSettings,
    ProgressionGuidance,
    SessionRotationActionRequest,
    SessionRotationPlanResponse,
    SessionRotationStateResponse,
    SessionRotationTransitionRequest,
    TrainingAnalyticsResponse,
    WarmupProposalApplyRequest,
    WarmupProposalApplyResponse,
    WarmupProposalPreviewRequest,
    WarmupProposalPreviewResponse,
    WeekTypeTrainingAnalyticsResponse,
    WorkoutAdaptationApplyRequest,
    WorkoutAdaptationApplyResponse,
    WorkoutAdaptationPreviewResponse,
    WorkoutAdaptationRequest,
    WorkoutAlternativeItem,
    WorkoutCompletionFeedbackUpdate,
    WorkoutFinishRequest,
    WorkoutHistoryItem,
    WorkoutHistorySummary,
    WorkoutProgressResponse,
    WorkoutRecoveryApplyRequest,
    WorkoutRecoveryApplyResponse,
    WorkoutRecoveryPreviewResponse,
    WorkoutRecoveryRequest,
    WorkoutRecoveryStateResponse,
    WorkoutRescheduleRequest,
    WorkoutScheduleItem,
    WorkoutScheduleSwapApplyRequest,
    WorkoutScheduleSwapApplyResponse,
    WorkoutScheduleSwapPreviewResponse,
    WorkoutScheduleSwapRequest,
    WorkoutSetHistoryResponse,
    WorkoutSetUpdate,
    WorkoutStatusResponse,
    WorkoutTodayResponse,
)
from fitminiapp_api.services import session_rotation
from fitminiapp_api.services.activity_heatmap import build_activity_heatmap
from fitminiapp_api.services.analytics import (
    build_training_analytics_for_range,
    build_user_progress,
    build_week_type_training_analytics,
)
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.cardio import (
    CardioSessionError,
    complete_cardio_session,
    create_cardio_session,
    delete_cardio_session,
    list_cardio_sessions,
    serialize_cardio_session,
    update_cardio_session,
)
from fitminiapp_api.services.cardio_templates import read_library, save_library
from fitminiapp_api.services.coach_clients import get_client_with_nutrition_access
from fitminiapp_api.services.exercise_catalog import (
    _source_exercise_slug,
    get_visible_exercise_display_map,
)
from fitminiapp_api.services.exercise_catalog_metadata import CANONICAL_EXERCISE_REDIRECTS
from fitminiapp_api.services.exercise_guide_media import get_guide_media_preview
from fitminiapp_api.services.exercise_guides import get_exercise_guide
from fitminiapp_api.services.exercise_setup_memory import get_exercise_setup_memories_for_workout
from fitminiapp_api.services.lifecycle_milestones import record_lifecycle_milestone
from fitminiapp_api.services.measurements import (
    CustomMeasurementDefinitionError,
    MeasurementConflict,
    MeasurementError,
    MeasurementNotFoundError,
    archive_custom_measurement_definition,
    create_custom_measurement_definition,
    delete_measurement,
    list_custom_measurement_definitions,
    list_measurements,
    restore_custom_measurement_definition,
    save_measurement,
    serialize_custom_measurement_definition,
    serialize_measurement,
    update_custom_measurement_definition,
)
from fitminiapp_api.services.notifications import cancel_workout_reminder, queue_notification
from fitminiapp_api.services.nutrition_reports import (
    NutritionReportError,
    build_nutrition_report,
    nutrition_report_csv,
)
from fitminiapp_api.services.period_bounds import PeriodBoundsError, resolve_progress_bounds
from fitminiapp_api.services.program_common import ProgramError
from fitminiapp_api.services.program_versioning import (
    record_program_revision,
    workout_cycle_week_type,
)
from fitminiapp_api.services.progress import (
    build_progress_summary_for_range,
)
from fitminiapp_api.services.progress_comparison import ProgressComparison, build_comparison
from fitminiapp_api.services.progress_report_downloads import (
    create_progress_report_download_token,
    read_progress_report_download_token,
)
from fitminiapp_api.services.progress_report_pdf import build_progress_report_pdf
from fitminiapp_api.services.progress_reports import build_progress_report
from fitminiapp_api.services.progress_weekly_action import (
    record_progress_weekly_action_completion,
)
from fitminiapp_api.services.progression_guidance import build_progression_guidance
from fitminiapp_api.services.warmup_proposals import (
    WarmupProposalError,
    apply_warmup_proposal,
    build_warmup_proposal,
)
from fitminiapp_api.services.weekly_work import HistoricalSet, historical_set
from fitminiapp_api.services.workout_adaptation import (
    WorkoutAdaptationError,
    apply_adaptation,
    build_adaptation_preview,
    list_compatible_alternatives,
    record_adaptation_outcome,
    revert_planned_adaptation,
)
from fitminiapp_api.services.workout_comments import (
    WorkoutCommentError,
    list_client_workout_comments,
    serialize_workout_comment,
    view_workout_comment,
)
from fitminiapp_api.services.workout_completion import build_workout_completion_summary
from fitminiapp_api.services.workout_metrics import (
    validate_workout_set_changes,
    workout_exercise_metric_type,
)
from fitminiapp_api.services.workout_ownership import workout_owner_id
from fitminiapp_api.services.workout_recovery import (
    WorkoutRecoveryError,
    apply_recovery,
    apply_schedule_swap,
    build_recovery_preview,
    build_schedule_swap_preview,
    list_schedule_swap_candidates,
    recoverable_missed_workout_ids,
    recovery_now_for_user_naive,
    recovery_state,
    recovery_today_for_user,
    recovery_utc_naive_to_user_local,
    serialize_schedule_item,
    validate_recovery_schedule_time,
)
from fitminiapp_api.services.workout_set_history import (
    WorkoutSetHistoryNotFound,
    build_workout_set_history,
)
from fitminiapp_api.services.workout_sides import (
    SIDE_MODES,
    completed_set_volume,
    serialize_sides,
    side_facts_present,
    sql_completed_set_volume,
)
from fitminiapp_api.services.workout_sync import (
    WorkoutSetSyncError,
    apply_workout_set_update,
    replayed_workout_set,
    serialize_workout_set,
)
from fitminiapp_api.services.workouts import (
    counts_toward_working_volume,
    working_volume_set_filter,
)

router = APIRouter()


@router.get("/progress/activity-heatmap", response_model=ActivityHeatmapResponse)
def workout_activity_heatmap(
    year: int | None = Query(default=None, ge=1970, le=9999),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        return build_activity_heatmap(db, current_user, year=year)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def now_for_user_naive(user: User):
    """Compatibility seam for existing route tests and local time control."""
    return recovery_now_for_user_naive(user)


@router.get("/cardio-templates", response_model=CardioLibrary)
def get_cardio_templates(current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    return read_library(db, current_user.id)


@router.put("/cardio-templates", response_model=CardioLibrary)
def put_cardio_templates(
    payload: CardioLibrary,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        return save_library(db, current_user.id, payload)
    except CardioSessionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.get("/cardio", response_model=list[CardioSessionResponse])
def get_cardio_sessions(
    date_from: date | None = None,
    date_to: date | None = None,
    cardio_status: CardioStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    if date_from is not None and date_to is not None and date_to < date_from:
        raise HTTPException(status_code=422, detail="Конец периода не может быть раньше начала")
    rows = list_cardio_sessions(
        db,
        current_user,
        date_from=date_from,
        date_to=date_to,
        status=cardio_status,
        limit=limit,
        offset=offset,
    )
    return [serialize_cardio_session(row, current_user) for row in rows]


@router.post("/cardio", response_model=CardioSessionResponse, status_code=status.HTTP_201_CREATED)
def post_cardio_session(
    payload: CardioSessionCreate,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = create_cardio_session(db, current_user, payload)
    except CardioSessionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return serialize_cardio_session(row, current_user)


@router.patch("/cardio/{session_id}", response_model=CardioSessionResponse)
def patch_cardio_session(
    session_id: int,
    payload: CardioSessionUpdate,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = update_cardio_session(db, current_user, session_id, payload)
    except CardioSessionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return serialize_cardio_session(row, current_user)


@router.post("/cardio/{session_id}/complete", response_model=CardioSessionResponse)
def post_complete_cardio_session(
    session_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = complete_cardio_session(db, current_user, session_id)
    except CardioSessionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return serialize_cardio_session(row, current_user)


@router.delete("/cardio/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_cardio_session(
    session_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        delete_cardio_session(db, current_user, session_id)
    except CardioSessionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{workout_id}/comments", response_model=list[WorkoutCommentResponse])
def get_my_workout_comments(
    workout_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        comments = list_client_workout_comments(db, current_user, workout_id)
    except WorkoutCommentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return [serialize_workout_comment(comment, for_client=True) for comment in comments]


@router.post("/{workout_id}/comments/{comment_id}/view", status_code=204)
def view_my_comment(
    workout_id: int,
    comment_id: int,
    payload: WorkoutCommentView,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> Response:
    try:
        view_workout_comment(db, current_user, workout_id, comment_id, payload.version)
    except WorkoutCommentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return Response(status_code=204)


def _get_user_workout_or_404(
    db: Session,
    current_user: User,
    workout_id: int,
    *,
    refresh: bool = False,
    lock: bool = False,
) -> UserWorkout:
    query = (
        db.query(UserWorkout)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .options(
            joinedload(UserWorkout.user_program),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.sets),
            joinedload(UserWorkout.adaptations),
        )
        .filter(
            UserWorkout.id == workout_id,
            UserProgram.user_id == current_user.id,
        )
    )
    if refresh:
        query = query.populate_existing()
    workout = query.first()
    if not workout or workout.user_program_id is None:
        raise HTTPException(status_code=404, detail="Тренировка не найдена")
    from fitminiapp_api.services.program_versioning import (
        hydrate_cycle_read_workout,
        hydrate_cycle_workout,
    )

    if lock:
        _lock_program(db, workout.user_program_id)
        db.refresh(workout)
        hydrate_cycle_workout(db, workout)
    else:
        hydrate_cycle_read_workout(db, workout)
    return workout


def _workout_program_or_404(workout: UserWorkout) -> UserProgram:
    program = workout.user_program
    if program is None:
        raise HTTPException(status_code=404, detail="Тренировка не найдена")
    return program


def _lock_program(db: Session, program_id: int) -> UserProgram:
    return (
        db.query(UserProgram)
        .filter(UserProgram.id == program_id)
        .populate_existing()
        .with_for_update()
        .one()
    )


def _require_active_program(program: UserProgram) -> None:
    if not program.is_active:
        raise HTTPException(status_code=409, detail="Программа сейчас неактивна")


def _visible_calendar_workouts(db: Session, workouts: list[UserWorkout]) -> list[UserWorkout]:
    from fitminiapp_api.services.schedule_modes import calendar_active_on, mode_changes

    changes = mode_changes(db, {row.user_program_id for row in workouts if row.user_program_id})
    return [
        row
        for row in workouts
        if row.status != "planned"
        or row.rotation_epoch is not None
        or calendar_active_on(changes.get(row.user_program_id or -1, []), row.scheduled_date)
    ]


def _require_visible_calendar_workout(db: Session, workout: UserWorkout) -> None:
    if not _visible_calendar_workouts(db, [workout]):
        raise HTTPException(status_code=409, detail="Эта дата не входит в действующее расписание")


def _reconcile_program_completion(db: Session, program: UserProgram, current_user: User) -> None:
    db.flush()
    if program.schedule_mode == "rotation":
        return
    from fitminiapp_api.services.program_versioning import materialize_next_cycle_window

    materialize_next_cycle_window(db, program)
    remaining_workouts = (
        db.query(UserWorkout)
        .filter(
            UserWorkout.user_program_id == program.id,
            UserWorkout.status.notin_({"completed", "skipped", "cancelled"}),
        )
        .all()
    )
    remaining_workout = next(iter(_visible_calendar_workouts(db, remaining_workouts)), None)
    if remaining_workout is None and program.status != "completed":
        previous_status = program.status
        program.status = "completed"
        program.is_active = False
        program.completed_at = now_for_user_naive(current_user)
        revision = record_program_revision(
            db,
            program,
            actor=current_user,
            change_kind="program_lifecycle",
            reason="Все тренировки программы завершены",
            changed_fields={
                "operation": "program_completed_from_schedule",
                "previous_status": previous_status,
                "status": program.status,
                "is_active": program.is_active,
            },
        )
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            target_user_id=program.user_id,
            action="program.completed",
            resource_type="user_program",
            resource_id=program.id,
            details={"revision_number": revision.revision_number},
        )


def _delete_workouts(db: Session, workout_ids: list[int]) -> int:
    if not workout_ids:
        return 0

    db.query(WorkoutAdaptation).filter(WorkoutAdaptation.workout_id.in_(workout_ids)).delete(
        synchronize_session=False
    )

    comment_ids = [
        item.id
        for item in db.query(WorkoutComment.id)
        .filter(WorkoutComment.workout_id.in_(workout_ids))
        .all()
    ]
    if comment_ids:
        db.query(Notification).filter(
            Notification.dedupe_key.in_(
                [f"trainer_feedback:{comment_id}" for comment_id in comment_ids]
            )
        ).delete(synchronize_session=False)
        db.query(WorkoutCommentRevision).filter(
            WorkoutCommentRevision.comment_id.in_(comment_ids)
        ).delete(synchronize_session=False)
        db.query(WorkoutComment).filter(WorkoutComment.id.in_(comment_ids)).delete(
            synchronize_session=False
        )

    workout_exercise_ids = [
        item.id
        for item in db.query(UserWorkoutExercise.id)
        .filter(UserWorkoutExercise.workout_id.in_(workout_ids))
        .all()
    ]

    if workout_exercise_ids:
        db.query(UserWorkoutSet).filter(
            UserWorkoutSet.workout_exercise_id.in_(workout_exercise_ids)
        ).delete(synchronize_session=False)

        db.query(UserWorkoutExercise).filter(
            UserWorkoutExercise.id.in_(workout_exercise_ids)
        ).delete(synchronize_session=False)

    deleted = (
        db.query(UserWorkout)
        .filter(UserWorkout.id.in_(workout_ids))
        .delete(synchronize_session=False)
    )
    return deleted


def _serialize_workout(workout: UserWorkout, db: Session, current_user: User) -> dict:
    visible_map = get_visible_exercise_display_map(db, current_user)
    setup_memories = get_exercise_setup_memories_for_workout(
        db,
        current_user,
        (item.exercise_id for item in workout.exercises),
    )
    exercise_titles = {
        item.id: item.completed_title
        or (
            visible_map[item.exercise_id].title
            if item.exercise_id in visible_map
            else (item.exercise.title if item.exercise else f"Упражнение {item.exercise_id}")
        )
        for item in workout.exercises
    }
    progression_guidance = build_progression_guidance(db, current_user, workout)
    week_type, week_type_known = (None, False)
    if workout.source_cycle_week is not None:
        revisions = (
            db.query(ProgramRevision)
            .filter_by(user_program_id=workout.user_program_id)
            .order_by(ProgramRevision.revision_number)
            .all()
        )
        week_type, week_type_known = workout_cycle_week_type(db, workout, revisions)
    metric_types = {item.id: workout_exercise_metric_type(item) for item in workout.exercises}

    def media_preview(item: UserWorkoutExercise) -> dict[str, object]:
        exercise = visible_map.get(item.exercise_id) or item.exercise
        if exercise is None:
            return {
                "state": "blocked",
                "thumbnail_url": None,
                "thumbnail_sources": [],
                "preferred_mode": None,
                "animation_url": None,
            }
        source_slug = _source_exercise_slug(exercise)
        return get_guide_media_preview(CANONICAL_EXERCISE_REDIRECTS.get(source_slug, source_slug))

    media_previews = {item.id: media_preview(item) for item in workout.exercises}
    assigned_by_coach = None
    if workout.status == "in_progress":
        # Partial replacement depends on who assigned the program, even after disconnection.
        program = _workout_program_or_404(workout)
        assigned_by_coach = program.assigned_by_user_id not in (None, program.user_id)

    def set_sort_key(set_item: UserWorkoutSet) -> tuple[int, int, int]:
        return (
            0 if set_item.set_kind == "warmup" or set_item.planned_role == "warmup" else 1,
            set_item.set_number,
            set_item.id,
        )

    return {
        "id": workout.id,
        "scheduled_date": str(workout.scheduled_date),
        "scheduled_time": workout.scheduled_time,
        "day_number": workout.day_number,
        "week_number": workout.week_number,
        "source_cycle_week": workout.source_cycle_week,
        "cycle_iteration": workout.cycle_iteration,
        "week_type": week_type,
        "week_type_known": week_type_known,
        "plan_revision_number": workout.plan_revision_number,
        "title": workout.title,
        "assigned_by_coach": assigned_by_coach,
        "status": workout.status,
        "started_at": workout.started_at.isoformat() if workout.started_at else None,
        "completed_at": workout.completed_at.isoformat() if workout.completed_at else None,
        "exercises": [
            {
                "id": item.id,
                "exercise_id": item.exercise_id,
                "exercise_title": exercise_titles[item.id],
                "metric_type": metric_types[item.id],
                "sort_order": item.sort_order,
                "prescribed_sets": item.prescribed_sets,
                "prescribed_reps": item.prescribed_reps,
                "prescribed_duration_minutes": item.prescribed_duration_minutes,
                "rest_seconds": item.rest_seconds,
                "notes": item.notes,
                "setup_memory": setup_memories.get(item.exercise_id),
                "superset_group": item.superset_group,
                "superset_order": item.superset_order,
                "prescription": item.prescription,
                "source_template_exercise_id": item.source_template_exercise_id,
                "source_assignment_slot_id": item.source_assignment_slot_id,
                "source_weekly_prescription_id": item.source_weekly_prescription_id,
                "group_id": item.group_id,
                "group_kind": item.group_kind,
                "group_order": item.group_order,
                "has_guide": bool(
                    (visible_map.get(item.exercise_id) or item.exercise)
                    and get_exercise_guide(visible_map.get(item.exercise_id) or item.exercise)
                ),
                "media_state": media_previews[item.id]["state"],
                "media_thumbnail_url": media_previews[item.id]["thumbnail_url"],
                "media_thumbnail_sources": media_previews[item.id]["thumbnail_sources"],
                "media_preferred_mode": media_previews[item.id]["preferred_mode"],
                "media_animation_url": media_previews[item.id]["animation_url"],
                "media_video_sources": media_previews[item.id]["video_sources"],
                "progression_guidance": (
                    progression_guidance[item.id] if metric_types[item.id] == "strength" else None
                ),
                "sets": [
                    {
                        "id": set_item.id,
                        "set_number": set_item.set_number,
                        "execution_mode": set_item.execution_mode,
                        "first_side": set_item.first_side,
                        "sides": serialize_workout_set(set_item)["sides"],
                        "hold_seconds": set_item.hold_seconds,
                        "actual_reps": set_item.actual_reps,
                        "actual_weight": (
                            float(set_item.actual_weight)
                            if set_item.actual_weight is not None
                            else None
                        ),
                        "duration_minutes": set_item.duration_minutes,
                        "distance_km": (
                            float(set_item.distance_km)
                            if set_item.distance_km is not None
                            else None
                        ),
                        "average_heart_rate_bpm": set_item.average_heart_rate_bpm,
                        "heart_rate_zone": set_item.heart_rate_zone,
                        "rir": set_item.rir,
                        "set_kind": set_item.set_kind,
                        "reached_failure": set_item.reached_failure,
                        "is_completed": set_item.is_completed,
                        "version": set_item.version,
                        "planned_role": set_item.planned_role,
                        "planned_group_id": set_item.planned_group_id,
                        "planned_group_kind": set_item.planned_group_kind,
                        "planned_position": set_item.planned_position,
                        "planned_round": set_item.planned_round,
                    }
                    for set_item in sorted(item.sets, key=set_sort_key)
                ],
            }
            for item in sorted(workout.exercises, key=lambda x: x.sort_order)
        ],
        "completion_summary": build_workout_completion_summary(
            db,
            current_user,
            workout,
            exercise_titles,
            metric_types,
        ),
    }


def _materialize_user_cycle_window(
    db: Session, current_user: User, target_date: date, end: date | None = None
) -> None:
    from fitminiapp_api.services.program_versioning import (
        materialize_cycle_read_window,
    )

    programs = (
        db.query(UserProgram)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserProgram.status.in_({"scheduled", "active"}),
            UserProgram.schedule_mode == "calendar",
            UserProgram.workouts.any(UserWorkout.source_cycle_week.is_not(None)),
        )
        .all()
    )
    materialize_cycle_read_window(db, [program.id for program in programs], target_date, end)


@router.get("/session-rotation", response_model=SessionRotationStateResponse)
def get_session_rotation_state(
    response: Response,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        return session_rotation.state(db, current_user)
    except session_rotation.SessionRotationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


def _rotation_action_error(
    db: Session, user: User, error: session_rotation.SessionRotationError
) -> HTTPException:
    if error.status_code == 409:
        try:
            current = session_rotation.state(db, user)
        except session_rotation.SessionRotationError:
            pass
        else:
            return HTTPException(
                status_code=409,
                detail={"message": error.detail, "current": jsonable_encoder(current)},
            )
    return HTTPException(status_code=error.status_code, detail=error.detail)


@router.post("/session-rotation/start", response_model=WorkoutTodayResponse)
def start_session_rotation(
    payload: SessionRotationActionRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        workout = session_rotation.create_session(db, current_user, payload)
        return _serialize_workout(workout, db, current_user)
    except session_rotation.SessionRotationError as exc:
        db.rollback()
        raise _rotation_action_error(db, current_user, exc) from exc
    except ProgramError as exc:
        db.rollback()
        raise _rotation_action_error(
            db, current_user, session_rotation.SessionRotationError(str(exc))
        ) from exc


@router.get("/session-rotation/plan", response_model=SessionRotationPlanResponse)
def get_session_rotation_plan(
    response: Response,
    day_number: int = Query(ge=1),
    week_number: int = Query(ge=1),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        return session_rotation.preview_plan(db, current_user, day_number, week_number)
    except session_rotation.SessionRotationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post("/session-rotation/skip", response_model=SessionRotationStateResponse)
def skip_session_rotation(
    payload: SessionRotationActionRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        session_rotation.create_session(db, current_user, payload, skip=True)
        return session_rotation.state(db, current_user)
    except session_rotation.SessionRotationError as exc:
        db.rollback()
        raise _rotation_action_error(db, current_user, exc) from exc
    except ProgramError as exc:
        db.rollback()
        raise _rotation_action_error(
            db, current_user, session_rotation.SessionRotationError(str(exc))
        ) from exc


@router.post("/session-rotation/{action}", response_model=SessionRotationStateResponse)
def transition_session_rotation(
    action: Literal["cancel", "restore", "undo-skip"],
    payload: SessionRotationTransitionRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        return session_rotation.transition(db, current_user, payload, action)
    except session_rotation.SessionRotationError as exc:
        db.rollback()
        raise _rotation_action_error(db, current_user, exc) from exc


@router.get("/today", response_model=WorkoutTodayResponse)
def get_today_workout(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    today = recovery_today_for_user(current_user)
    _materialize_user_cycle_window(db, current_user, today)

    active_workout = (
        db.query(UserWorkout)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .options(
            contains_eager(UserWorkout.user_program),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.sets),
        )
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserProgram.status.in_({"scheduled", "active"}),
            UserWorkout.status == "in_progress",
        )
        .order_by(UserWorkout.started_at.desc(), UserWorkout.id.desc())
        .first()
    )
    candidate_rows = (
        db.query(UserWorkout, CoachClient.id.is_not(None))
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(
            CoachClient,
            (CoachClient.client_user_id == UserProgram.user_id)
            & (CoachClient.coach_user_id == UserProgram.assigned_by_user_id)
            & (CoachClient.status == "active")
            & (CoachClient.coach_user_id != UserProgram.user_id),
        )
        .options(
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.sets),
        )
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserProgram.status.in_({"scheduled", "active"}),
            UserProgram.schedule_mode == "calendar",
            UserWorkout.scheduled_date == today,
            UserWorkout.status.in_({"planned", "completed"}),
        )
        .order_by(
            case((UserWorkout.status == "planned", 0), else_=1),
            case((UserWorkout.completed_at.is_(None), 1), else_=0),
            UserWorkout.completed_at.desc(),
            UserWorkout.id.desc(),
        )
        .all()
    )
    candidates = [row for row, _ in candidate_rows]
    workout = active_workout or next(iter(_visible_calendar_workouts(db, candidates)), None)

    if not workout:
        raise HTTPException(status_code=404, detail="На сегодня тренировка не назначена")

    from fitminiapp_api.services.program_versioning import hydrate_cycle_read_workout

    hydrate_cycle_read_workout(db, workout)
    result = _serialize_workout(workout, db, current_user)
    if workout.status == "planned":
        result["assigned_by_coach"] = any(
            assigned and row.id == workout.id for row, assigned in candidate_rows
        )
    return result


@router.get("/recovery", response_model=WorkoutRecoveryStateResponse)
def get_workout_recovery_state(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    return recovery_state(db, current_user)


@router.get(
    "/{workout_id}/exercises/{workout_exercise_id}/alternatives",
    response_model=list[WorkoutAlternativeItem],
)
def workout_exercise_alternatives(
    workout_id: int,
    workout_exercise_id: int,
    available_equipment_ids: list[EquipmentIdentifier] | None = Query(default=None),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    if available_equipment_ids is not None and (
        len(available_equipment_ids) > 9
        or len(set(available_equipment_ids)) != len(available_equipment_ids)
    ):
        raise HTTPException(
            status_code=422,
            detail="Укажите не больше девяти уникальных видов оборудования",
        )
    workout = _get_user_workout_or_404(db, current_user, workout_id)
    workout_status = workout.status
    try:
        alternatives = list_compatible_alternatives(
            db,
            current_user,
            workout,
            workout_exercise_id,
            set(available_equipment_ids or []),
        )
        if not alternatives and workout_status == "in_progress":
            record_adaptation_outcome(
                db,
                current_user,
                workout_id=workout_id,
                reason="replace_exercise",
                outcome="no_compatible_alternative",
                workout_status=workout_status,
                target_workout_exercise_id=workout_exercise_id,
            )
            db.commit()
        return alternatives
    except WorkoutAdaptationError as exc:
        db.rollback()
        if exc.outcome is not None:
            record_adaptation_outcome(
                db,
                current_user,
                workout_id=workout_id,
                reason="replace_exercise",
                outcome=exc.outcome,
                workout_status=workout_status,
                target_workout_exercise_id=workout_exercise_id,
            )
            db.commit()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post("/{workout_id}/exercises/{row_id}/working-sets", response_model=WorkoutTodayResponse)
def append_working_set(
    workout_id: int,
    row_id: int,
    after_set_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    from fitminiapp_api.core.timezone import today_for_user

    workout = _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True)
    if (
        workout.status != "in_progress"
        or workout.scheduled_date != today_for_user(current_user)
        or not _workout_program_or_404(workout).is_active
    ):
        raise HTTPException(status_code=409, detail="Откройте активную тренировку")
    row = next((item for item in workout.exercises if item.id == row_id), None)
    if row is None:
        raise HTTPException(status_code=404, detail="Упражнение не найдено")
    # Read the tail after acquiring the program lock. A retry with the old tail cannot append twice.
    db.refresh(row, ["sets"])
    tail = max(row.sets, key=lambda item: item.set_number, default=None)
    if tail is None or tail.id != after_set_id:
        raise HTTPException(
            status_code=409, detail="Список подходов изменился. Обновите тренировку"
        )
    if workout_exercise_metric_type(row) != "strength" or any(
        item.execution_mode in SIDE_MODES or item.hold_seconds is not None or item.side_results
        for item in row.sets
    ):
        raise HTTPException(status_code=409, detail="Для этого упражнения нужен другой тип подхода")
    db.add(
        UserWorkoutSet(
            workout_exercise_id=row.id,
            set_number=tail.set_number + 1,
            set_kind="working",
            execution_mode="bilateral",
            is_completed=False,
        )
    )
    db.commit()
    updated = _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True)
    return _serialize_workout(updated, db, current_user)


@router.post(
    "/{workout_id}/exercises/{workout_exercise_id}/warmup-proposals/preview",
    response_model=WarmupProposalPreviewResponse,
)
def preview_warmup_proposal(
    workout_id: int,
    workout_exercise_id: int,
    payload: WarmupProposalPreviewRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id)
    try:
        return build_warmup_proposal(
            db,
            current_user,
            workout,
            workout_exercise_id,
            payload,
        )
    except WarmupProposalError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.detail},
        ) from exc


@router.post(
    "/{workout_id}/exercises/{workout_exercise_id}/warmup-proposals/apply",
    response_model=WarmupProposalApplyResponse,
)
def apply_warmup_proposal_route(
    workout_id: int,
    workout_exercise_id: int,
    payload: WarmupProposalApplyRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True)
    try:
        result = apply_warmup_proposal(
            db,
            current_user,
            workout,
            workout_exercise_id,
            payload,
        )
    except WarmupProposalError as exc:
        db.rollback()
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.detail},
        ) from exc
    updated = _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True)
    return {**result, "workout": _serialize_workout(updated, db, current_user)}


@router.post(
    "/{workout_id}/exercises/{row_id}/progression-preview", response_model=ProgressionGuidance
)
def preview_personal_progression(
    workout_id: int,
    row_id: int,
    payload: PersonalProgressionSettings,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id)
    if workout.user_program.assigned_by_user_id not in (None, current_user.id):
        raise HTTPException(status_code=403, detail="Назначения тренера сохраняются")
    if workout.status not in {"planned", "in_progress"} or not any(
        row.id == row_id for row in workout.exercises
    ):
        raise HTTPException(status_code=409, detail="Обновите тренировку")
    result = build_progression_guidance(db, current_user, workout, personal=(row_id, payload)).get(
        row_id
    )
    if not result or result.get("proposal", {}).get("rule_kind") != payload.method:
        raise HTTPException(
            status_code=409, detail="Проверьте число рабочих подходов и правило программы"
        )
    return result


@router.post(
    "/{workout_id}/adaptations/{adaptation_id}/revert", response_model=WorkoutTodayResponse
)
def revert_workout_adaptation(
    workout_id: int,
    adaptation_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True)
    try:
        revert_planned_adaptation(db, current_user, workout, adaptation_id)
    except WorkoutAdaptationError as exc:
        db.rollback()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return _serialize_workout(
        _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True),
        db,
        current_user,
    )


@router.post(
    "/{workout_id}/adaptations/preview",
    response_model=WorkoutAdaptationPreviewResponse,
)
def preview_workout_adaptation(
    workout_id: int,
    payload: WorkoutAdaptationRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id)
    workout_status = workout.status
    try:
        result = build_adaptation_preview(db, current_user, workout, payload)
        if workout_status == "in_progress":
            outcome = "safety_stop" if result["status"] == "safety_stop" else None
            if result["status"] == "preview":
                outcome = "preview_created"
            if outcome is not None:
                record_adaptation_outcome(
                    db,
                    current_user,
                    workout_id=workout_id,
                    reason=payload.reason,
                    outcome=outcome,
                    workout_status=workout_status,
                    target_workout_exercise_id=payload.target_workout_exercise_id,
                    changed_workout_exercise_ids=[
                        item["workout_exercise_id"] for item in result["changes"]
                    ],
                )
                db.commit()
        return result
    except WorkoutAdaptationError as exc:
        db.rollback()
        if exc.outcome is not None:
            record_adaptation_outcome(
                db,
                current_user,
                workout_id=workout_id,
                reason=payload.reason,
                outcome=exc.outcome,
                workout_status=workout_status,
                target_workout_exercise_id=payload.target_workout_exercise_id,
            )
            db.commit()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post(
    "/{workout_id}/adaptations/apply",
    response_model=WorkoutAdaptationApplyResponse,
)
def apply_workout_adaptation(
    workout_id: int,
    payload: WorkoutAdaptationApplyRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, refresh=True, lock=True)
    workout_status = workout.status
    try:
        adaptation = apply_adaptation(
            db,
            current_user,
            workout,
            payload,
            payload.preview_token,
        )
    except WorkoutAdaptationError as exc:
        db.rollback()
        if exc.outcome is not None:
            record_adaptation_outcome(
                db,
                current_user,
                workout_id=workout_id,
                reason=payload.reason,
                outcome=exc.outcome,
                workout_status=workout_status,
                target_workout_exercise_id=payload.target_workout_exercise_id,
            )
            db.commit()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    updated = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    return {
        "adaptation_id": adaptation.id,
        "applied_at": adaptation.applied_at,
        "workout": _serialize_workout(updated, db, current_user),
    }


@router.post(
    "/{workout_id}/recovery/preview",
    response_model=WorkoutRecoveryPreviewResponse,
)
def preview_workout_recovery(
    workout_id: int,
    payload: WorkoutRecoveryRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id)
    try:
        return build_recovery_preview(db, current_user, workout, payload)
    except WorkoutRecoveryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post(
    "/{workout_id}/recovery/apply",
    response_model=WorkoutRecoveryApplyResponse,
)
def apply_workout_recovery(
    workout_id: int,
    payload: WorkoutRecoveryApplyRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    try:
        return apply_recovery(db, current_user, workout, payload, payload.preview_token)
    except WorkoutRecoveryError as exc:
        db.rollback()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


def _schedule_swap_workouts(
    db: Session, user: User, workout_id: int, other_id: int, *, lock: bool
) -> tuple[UserWorkout, UserWorkout]:
    workout = _get_user_workout_or_404(db, user, workout_id, lock=lock)
    if (
        not db.query(UserWorkout.id)
        .filter(UserWorkout.id == other_id, UserWorkout.user_program_id == workout.user_program_id)
        .first()
    ):
        raise HTTPException(status_code=404, detail="Тренировка не найдена")
    return workout, _get_user_workout_or_404(db, user, other_id, lock=lock)


@router.get("/{workout_id}/schedule/swap/candidates", response_model=list[WorkoutScheduleItem])
def workout_schedule_swap_candidates(
    workout_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id)
    try:
        return list_schedule_swap_candidates(db, current_user, workout)
    except WorkoutRecoveryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post(
    "/{workout_id}/schedule/swap/preview", response_model=WorkoutScheduleSwapPreviewResponse
)
def preview_workout_schedule_swap(
    workout_id: int,
    payload: WorkoutScheduleSwapRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout, other = _schedule_swap_workouts(
        db, current_user, workout_id, payload.other_workout_id, lock=False
    )
    try:
        return build_schedule_swap_preview(db, current_user, workout, other)
    except WorkoutRecoveryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post("/{workout_id}/schedule/swap/apply", response_model=WorkoutScheduleSwapApplyResponse)
def apply_workout_schedule_swap(
    workout_id: int,
    payload: WorkoutScheduleSwapApplyRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout, other = _schedule_swap_workouts(
        db, current_user, workout_id, payload.other_workout_id, lock=True
    )
    try:
        return apply_schedule_swap(db, current_user, workout, other, payload.preview_token)
    except WorkoutRecoveryError as exc:
        db.rollback()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.get("/week", response_model=list[WorkoutScheduleItem])
def get_week_schedule(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    today = recovery_today_for_user(current_user)
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    _materialize_user_cycle_window(db, current_user, week_start, week_end)
    workouts = (
        db.query(UserWorkout)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserProgram.status.in_({"scheduled", "active"}),
            UserWorkout.scheduled_date.between(week_start, week_end),
            UserWorkout.status != "cancelled",
            or_(
                UserProgram.schedule_mode == "calendar",
                UserWorkout.status.in_({"in_progress", "completed", "skipped"}),
            ),
        )
        .order_by(UserWorkout.scheduled_date.asc(), UserWorkout.id.asc())
        .all()
    )
    missed_ids = recoverable_missed_workout_ids(db, current_user)
    return [
        serialize_schedule_item(
            workout,
            current_user,
            status_override="missed" if workout.id in missed_ids else None,
        )
        for workout in _visible_calendar_workouts(db, workouts)
    ]


@router.get("/schedule", response_model=list[WorkoutScheduleItem])
def get_schedule(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    start = date_from or recovery_today_for_user(current_user)
    end = date_to or (start + timedelta(days=55))
    if end < start:
        raise HTTPException(status_code=422, detail="date_to must not be before date_from")
    if (end - start).days > 92:
        raise HTTPException(
            status_code=422, detail="Диапазон расписания не может быть больше 93 дней"
        )

    _materialize_user_cycle_window(db, current_user, start, end)

    workouts = (
        db.query(UserWorkout)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserProgram.status.in_({"scheduled", "active"}),
            UserWorkout.scheduled_date.between(start, end),
            UserWorkout.status != "cancelled",
            or_(
                UserProgram.schedule_mode == "calendar",
                UserWorkout.status.in_({"in_progress", "completed", "skipped"}),
            ),
        )
        .order_by(UserWorkout.scheduled_date.asc(), UserWorkout.id.asc())
        .all()
    )
    missed_ids = recoverable_missed_workout_ids(db, current_user)
    return [
        serialize_schedule_item(
            workout,
            current_user,
            status_override="missed" if workout.id in missed_ids else None,
        )
        for workout in _visible_calendar_workouts(db, workouts)
    ]


@router.get("/progress", response_model=WorkoutProgressResponse)
def workout_progress(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    return build_user_progress(db, current_user)


@router.get("/progress/summary", response_model=ProgressSummaryResponse)
def workout_progress_summary(
    period_days: ProgressPeriodDays | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        bounds = resolve_progress_bounds(
            current_user,
            period_days,
            date_from=date_from,
            date_to=date_to,
        )
        return build_progress_summary_for_range(db, current_user, bounds.start, bounds.end)
    except PeriodBoundsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


def _nutrition_report_or_422(
    db: Session,
    user: User,
    period: NutritionReportPeriod,
    date_from: date | None,
    date_to: date | None,
) -> dict:
    try:
        return build_nutrition_report(
            db,
            user,
            period,
            date_from=date_from,
            date_to=date_to,
        )
    except NutritionReportError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.get("/progress/nutrition-report", response_model=NutritionReportResponse)
def workout_nutrition_report(
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    return _nutrition_report_or_422(db, current_user, period, date_from, date_to)


@router.get("/progress/comparison", response_model=ProgressComparison)
def workout_progress_comparison(
    previous_from: date | None = None,
    previous_to: date | None = None,
    current_from: date | None = None,
    current_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        return build_comparison(
            db, current_user, (previous_from, previous_to, current_from, current_to)
        )
    except NutritionReportError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.get("/progress/report", response_model=ProgressReportResponse)
def workout_progress_report(
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        return build_progress_report(
            db,
            current_user,
            period,
            date_from=date_from,
            date_to=date_to,
        )
    except NutritionReportError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.post(
    "/progress/report/download-link",
    response_model=ProgressReportDownloadLinkResponse,
)
def workout_progress_report_download_link(
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> ProgressReportDownloadLinkResponse:
    try:
        report = build_progress_report(
            db,
            current_user,
            period,
            date_from=date_from,
            date_to=date_to,
        )
    except NutritionReportError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    token, expires_at = create_progress_report_download_token(
        actor_user_id=current_user.id,
        subject_user_id=current_user.id,
        subject_role="self",
        period=NutritionReportPeriod.CUSTOM,
        date_from=date.fromisoformat(report["period_start"]),
        date_to=date.fromisoformat(report["period_end"]),
    )
    filename = f"progress-report-{report['period_start']}_{report['period_end']}.pdf"
    return ProgressReportDownloadLinkResponse(
        url=f"{settings.frontend_base_url.rstrip('/')}/api/v1/workouts/progress/report/file/{token}",
        filename=filename,
        expires_at=expires_at,
    )


@router.get(
    "/progress/report/file/{download_token}",
    response_class=Response,
    responses={
        status.HTTP_200_OK: {
            "description": "Short-lived progress report PDF",
            "content": {"application/pdf": {}},
        }
    },
)
def workout_progress_report_download_file(
    download_token: str,
    db: Session = Depends(get_db),
) -> Response:
    grant = read_progress_report_download_token(download_token)
    if grant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ссылка недействительна")
    actor = db.query(User).filter(User.id == grant.actor_user_id, User.is_active.is_(True)).first()
    if actor is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ссылка недействительна")
    subject = actor
    if grant.subject_role == "client":
        if not actor.is_coach:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Ссылка недействительна"
            )
        try:
            subject = get_client_with_nutrition_access(db, actor, grant.subject_user_id)
        except ProgramError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Ссылка недействительна"
            ) from exc
    elif grant.subject_role != "self" or grant.subject_user_id != actor.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ссылка недействительна")
    try:
        report = build_progress_report(
            db,
            subject,
            grant.period,
            date_from=grant.date_from,
            date_to=grant.date_to,
            subject_role=grant.subject_role,
        )
        if grant.subject_role == "client" and grant.include_trainer:
            name = (actor.first_name or "").strip()
            if not name and actor.profile:
                name = (actor.profile.full_name or "").strip()
            report["trainer_name"] = name
        content = build_progress_report_pdf(report)
    except NutritionReportError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Ссылка недействительна"
        ) from exc
    filename = f"progress-report-{report['period_start']}_{report['period_end']}.pdf"
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Allow-Origin": "https://web.telegram.org",
            "Cache-Control": "private, no-store",
            "Content-Length": str(len(content)),
        },
    )


@router.get("/progress/nutrition-report.csv")
def workout_nutrition_report_export(
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    report = _nutrition_report_or_422(db, current_user, period, date_from, date_to)
    filename = f"nutrition-report-{report['period_start']}-{report['period_end']}.csv"
    return Response(
        content="\ufeff" + nutrition_report_csv(report),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/progress/training-analytics", response_model=TrainingAnalyticsResponse)
def workout_training_analytics(
    period_days: ProgressPeriodDays | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    exercise_history_limit: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        bounds = resolve_progress_bounds(
            current_user,
            period_days,
            date_from=date_from,
            date_to=date_to,
        )
        return build_training_analytics_for_range(
            db,
            current_user,
            bounds.start,
            bounds.end,
            exercise_history_limit=exercise_history_limit,
        )
    except PeriodBoundsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.get(
    "/progress/training-analytics/week-type", response_model=WeekTypeTrainingAnalyticsResponse
)
def workout_week_type_training_analytics(
    week_type: Literal["light", "medium", "heavy"],
    period_days: ProgressPeriodDays | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    exercise_history_limit: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        bounds = resolve_progress_bounds(
            current_user, period_days, date_from=date_from, date_to=date_to
        )
        return build_week_type_training_analytics(
            db,
            current_user,
            bounds.start,
            bounds.end,
            week_type=week_type,
            exercise_history_limit=exercise_history_limit,
        )
    except PeriodBoundsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.delete("/today", status_code=status.HTTP_204_NO_CONTENT)
def delete_today_workout(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    today = recovery_today_for_user(current_user)

    workout = (
        db.query(UserWorkout)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserWorkout.scheduled_date == today,
            UserWorkout.status.in_({"planned", "in_progress"}),
        )
        .order_by(UserWorkout.id.asc())
        .first()
    )

    if not workout or workout.user_program_id is None:
        raise HTTPException(status_code=404, detail="На сегодня тренировка не назначена")

    program = _lock_program(db, workout.user_program_id)
    db.refresh(workout)
    _require_active_program(program)
    if program.schedule_mode == "rotation":
        raise HTTPException(status_code=409, detail="Используйте пропуск в очереди тренировок")
    _require_visible_calendar_workout(db, workout)
    if workout.status == "in_progress":
        raise HTTPException(
            status_code=409,
            detail="Начатую тренировку нельзя удалить — сначала завершите её",
        )
    if workout.status != "planned":
        raise HTTPException(status_code=409, detail="Недопустимое состояние тренировки")
    workout.status = "skipped"
    cancel_workout_reminder(db, workout.id)
    _reconcile_program_completion(db, program, current_user)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{workout_id}/set-history", response_model=WorkoutSetHistoryResponse)
def workout_set_history(
    workout_id: int,
    response: Response,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        return build_workout_set_history(db, current_user, workout_id)
    except WorkoutSetHistoryNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{workout_id}/start", response_model=WorkoutTodayResponse)
def start_workout(
    workout_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    program = _workout_program_or_404(workout)

    if program.schedule_mode == "rotation" and workout.rotation_epoch != program.rotation_epoch:
        raise HTTPException(status_code=409, detail="Откройте текущую очередь тренировок")
    if program.schedule_mode == "calendar":
        _require_visible_calendar_workout(db, workout)
    if workout.status == "completed":
        raise HTTPException(status_code=409, detail="Тренировка уже завершена")
    _require_active_program(program)
    if workout.status == "in_progress":
        return _serialize_workout(workout, db, current_user)
    if workout.scheduled_date != recovery_today_for_user(current_user):
        raise HTTPException(status_code=409, detail="Можно начать только тренировку на сегодня")
    if workout.status not in {"planned", "in_progress"}:
        raise HTTPException(status_code=409, detail="Недопустимое состояние тренировки")

    was_started = workout.started_at is not None
    if not workout.started_at:
        workout.started_at_utc = datetime.now(UTC).replace(tzinfo=None)
        workout.started_at = recovery_utc_naive_to_user_local(workout.started_at_utc, current_user)
    workout.status = "in_progress"
    if not was_started and workout.started_at is not None:
        record_lifecycle_milestone(
            db,
            current_user,
            "workout_started",
            occurred_at=workout.started_at_utc,
            workout_id=workout.id,
            program_id=program.id,
        )
    cancel_workout_reminder(db, workout.id)
    if program.status == "scheduled":
        previous_status = program.status
        program.status = "active"
        revision = record_program_revision(
            db,
            program,
            actor=current_user,
            change_kind="program_lifecycle",
            reason="Первая тренировка программы начата",
            changed_fields={
                "operation": "program_started",
                "previous_status": previous_status,
                "status": program.status,
            },
        )
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            target_user_id=program.user_id,
            action="program.started",
            resource_type="user_program",
            resource_id=program.id,
            details={"revision_number": revision.revision_number},
        )
    db.commit()
    db.refresh(workout)

    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    return _serialize_workout(workout, db, current_user)


@router.post("/{workout_id}/finish", response_model=WorkoutTodayResponse)
def finish_workout(
    workout_id: int,
    payload: WorkoutFinishRequest | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    program = _workout_program_or_404(workout)

    if workout.status == "completed":
        return _serialize_workout(workout, db, current_user)
    _require_active_program(program)
    if workout.status != "in_progress":
        raise HTTPException(status_code=409, detail="Сначала начните тренировку")

    all_sets = (
        db.query(UserWorkoutSet)
        .join(
            UserWorkoutExercise,
            UserWorkoutExercise.id == UserWorkoutSet.workout_exercise_id,
        )
        .filter(
            UserWorkoutExercise.workout_id == workout.id,
        )
        .all()
    )
    metric_types = {
        exercise.id: workout_exercise_metric_type(exercise) for exercise in workout.exercises
    }
    contains_cardio = "cardio" in metric_types.values()
    completed_sets = [row for row in all_sets if row.is_completed]
    if not completed_sets:
        raise HTTPException(
            status_code=409,
            detail=(
                "Отметьте хотя бы один выполненный этап"
                if contains_cardio
                else "Отметьте хотя бы один выполненный подход"
            ),
        )
    incomplete_cardio = [
        row
        for row in completed_sets
        if metric_types[row.workout_exercise_id] == "cardio" and row.duration_minutes is None
    ]
    if incomplete_cardio:
        raise HTTPException(status_code=409, detail="Укажите длительность выполненного кардио")
    if len(completed_sets) < len(all_sets) and not (payload and payload.confirm_incomplete):
        raise HTTPException(
            status_code=409,
            detail=(
                "Есть незаполненные этапы. Подтвердите досрочное завершение"
                if contains_cardio
                else "Есть незаполненные подходы. Подтвердите досрочное завершение"
            ),
        )

    visible = get_visible_exercise_display_map(db, current_user)
    for exercise in workout.exercises:
        source = visible.get(exercise.exercise_id) or exercise.exercise
        if source and not exercise.completed_title:
            exercise.completed_title = source.title
    workout.completed_at = now_for_user_naive(current_user)
    workout.completed_at_utc = datetime.now(UTC).replace(tzinfo=None)
    workout.status = "completed"
    if workout.completed_at is not None:
        record_lifecycle_milestone(
            db,
            current_user,
            "workout_completed",
            occurred_at=workout.completed_at_utc,
            workout_id=workout.id,
            program_id=program.id,
        )
        record_progress_weekly_action_completion(db, current_user, "workout")
    cancel_workout_reminder(db, workout.id)

    _reconcile_program_completion(db, program, current_user)

    db.commit()
    db.refresh(workout)
    return _serialize_workout(workout, db, current_user)


@router.put("/{workout_id}/completion-feedback", response_model=WorkoutTodayResponse)
def update_workout_completion_feedback(
    workout_id: int,
    payload: WorkoutCompletionFeedbackUpdate,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    if workout.status != "completed":
        raise HTTPException(
            status_code=409,
            detail="Обратную связь можно сохранить после завершения тренировки",
        )
    if workout.completion_feedback != payload.feedback or workout.completion_note != payload.note:
        workout.completion_feedback = payload.feedback
        workout.completion_note = payload.note
        workout.completion_feedback_updated_at = now_for_user_naive(current_user)
        db.commit()
        db.refresh(workout)
        workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    return _serialize_workout(workout, db, current_user)


@router.patch("/sets/{set_id}", response_model=WorkoutStatusResponse)
def update_workout_set(
    set_id: int,
    payload: WorkoutSetUpdate,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    result = (
        db.query(UserWorkoutSet, UserWorkout, UserProgram, UserWorkoutExercise)
        .join(UserWorkoutExercise, UserWorkoutExercise.id == UserWorkoutSet.workout_exercise_id)
        .join(UserWorkout, UserWorkout.id == UserWorkoutExercise.workout_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserWorkoutSet.id == set_id,
            UserProgram.user_id == current_user.id,
        )
        .first()
    )

    if not result:
        raise HTTPException(status_code=404, detail="Подход не найден")

    set_row, workout, _, workout_exercise = result
    program = _lock_program(db, workout.user_program_id)
    db.refresh(workout)
    db.refresh(set_row)
    changes = payload.model_dump(exclude_unset=True)
    expected_version = changes.pop("expected_version", None)
    mutation_id = changes.pop("mutation_id", None)
    if "planned_target" in changes or (
        expected_version is not None
        and set_row.plan_version is not None
        and expected_version < set_row.plan_version
    ):
        db.refresh(workout_exercise)
    if changes.get("is_completed") == "sides-v1":
        changes["is_completed"] = changes.pop("side_is_completed")
    # Exact retries depend on the original request, not today's mutable set state.
    try:
        replayed = replayed_workout_set(db, set_row, mutation_id, changes)
    except WorkoutSetSyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    if replayed is not None:
        return serialize_workout_set(replayed)

    try:
        validate_workout_set_changes(
            workout_exercise_metric_type(workout_exercise),
            changes,
            current_duration_minutes=set_row.duration_minutes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    try:
        if mutation_id is None and workout.status != "in_progress":
            raise HTTPException(
                status_code=409,
                detail="Подходы можно изменять только во время тренировки",
            )
        if workout.status == "in_progress":
            _require_active_program(program)
        apply_workout_set_update(
            db,
            set_row,
            workout,
            changes,
            expected_version=expected_version,
            mutation_id=mutation_id,
        )
        if "planned_target" in changes:
            record_audit_event(
                db,
                actor_user_id=current_user.id,
                target_user_id=program.user_id,
                action="workout.set_plan_updated",
                resource_type="user_workout_set",
                resource_id=set_row.id,
                details={"workout_id": workout.id, "set_version": set_row.version},
            )
    except WorkoutSetSyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    db.commit()
    db.refresh(set_row)
    return serialize_workout_set(set_row)


@router.patch("/{workout_id}/schedule", response_model=WorkoutScheduleItem)
def reschedule_workout(
    workout_id: int,
    payload: WorkoutRescheduleRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    program = _workout_program_or_404(workout)
    _require_active_program(program)
    if program.schedule_mode == "rotation":
        raise HTTPException(status_code=409, detail="В режиме очереди дата не задаёт порядок")
    _require_visible_calendar_workout(db, workout)
    if workout.status != "planned":
        raise HTTPException(
            status_code=409,
            detail="Перенести можно только запланированную тренировку",
        )
    if payload.scheduled_date < recovery_today_for_user(current_user):
        raise HTTPException(status_code=422, detail="Нельзя перенести тренировку в прошлое")
    try:
        validate_recovery_schedule_time(
            current_user, payload.scheduled_date, payload.scheduled_time
        )
    except WorkoutRecoveryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    now = now_for_user_naive(current_user)
    if (
        payload.scheduled_date == now.date()
        and payload.scheduled_time is not None
        and payload.scheduled_time < now.time()
    ):
        raise HTTPException(status_code=422, detail="Нельзя назначить время в прошлом")

    collision = (
        db.query(UserWorkout.id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
            UserWorkout.id != workout.id,
            UserWorkout.scheduled_date == payload.scheduled_date,
            UserWorkout.status.notin_({"completed", "skipped", "cancelled"}),
        )
        .first()
    )
    if collision is not None:
        raise HTTPException(status_code=409, detail="На эту дату уже назначена тренировка")

    workout.scheduled_date = payload.scheduled_date
    workout.scheduled_time = payload.scheduled_time
    cancel_workout_reminder(db, workout.id)
    if program.assigned_by_user_id and program.assigned_by_user_id != current_user.id:
        trainer = db.query(User).filter(User.id == program.assigned_by_user_id).first()
        if trainer is not None and trainer.is_active:
            time_text = (
                f" в {payload.scheduled_time.strftime('%H:%M')}" if payload.scheduled_time else ""
            )
            queue_notification(
                db,
                trainer,
                category="workout_change",
                title="Клиент изменил тренировку",
                body=(
                    f"Клиент перенёс тренировку «{workout.title}» на "
                    f"{payload.scheduled_date:%d.%m.%Y}{time_text}."
                ),
                action_url="/app?section=progress",
            )
    db.commit()
    return {
        "id": workout.id,
        "scheduled_date": workout.scheduled_date,
        "scheduled_time": workout.scheduled_time,
        "title": workout.title,
        "status": workout.status,
        "day_number": workout.day_number,
        "week_number": workout.week_number,
    }


@router.post("/{workout_id}/skip", response_model=WorkoutScheduleItem)
def skip_workout(
    workout_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout = _get_user_workout_or_404(db, current_user, workout_id, lock=True)
    program = _workout_program_or_404(workout)
    _require_active_program(program)
    if program.schedule_mode == "rotation":
        raise HTTPException(status_code=409, detail="Используйте пропуск в очереди тренировок")
    _require_visible_calendar_workout(db, workout)
    if workout.status != "planned":
        raise HTTPException(
            status_code=409,
            detail="Пропустить можно только запланированную тренировку",
        )
    workout.status = "skipped"
    cancel_workout_reminder(db, workout.id)

    _reconcile_program_completion(db, program, current_user)

    db.commit()
    return {
        "id": workout.id,
        "scheduled_date": workout.scheduled_date,
        "scheduled_time": workout.scheduled_time,
        "title": workout.title,
        "status": workout.status,
        "day_number": workout.day_number,
        "week_number": workout.week_number,
    }


@router.get("/history/sets/{set_id}")
def read_completed_set(
    set_id: int,
    response: Response,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> HistoricalSet:
    entry = historical_set(db, current_user.id, set_id) if 0 < set_id <= 2147483647 else None
    if entry is None:
        raise HTTPException(404, "Подход недоступен")
    response.headers["Cache-Control"] = "no-store, private"
    return entry


@router.get("/history", response_model=list[WorkoutHistoryItem])
def workout_history(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=4, ge=1, le=20),
):
    workouts = (
        db.query(UserWorkout)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .options(
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.sets),
            joinedload(UserWorkout.exercises)
            .joinedload(UserWorkoutExercise.sets)
            .joinedload(UserWorkoutSet.side_results),
            joinedload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            joinedload(UserWorkout.adaptations),
        )
        .filter(
            workout_owner_id() == current_user.id,
            UserWorkout.status == "completed",
        )
        .order_by(UserWorkout.scheduled_date.desc(), UserWorkout.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    rest_by_workout: dict[int, list] = {workout.id: [] for workout in workouts}
    if rest_by_workout:
        for rest_row in (
            db.query(WorkoutRestSession)
            .filter(
                WorkoutRestSession.user_id == current_user.id,
                WorkoutRestSession.workout_id.in_(rest_by_workout),
            )
            .order_by(WorkoutRestSession.started_at.asc(), WorkoutRestSession.id.asc())
            .all()
        ):
            rest_by_workout[rest_row.workout_id].append(serialize_rest_session(rest_row))
    rows = []
    for item in workouts:
        sets = [set_row for exercise in item.exercises for set_row in exercise.sets]
        completed_sets = [set_row for set_row in sets if set_row.is_completed]
        volume_kg = sum(
            completed_set_volume(set_row) or 0
            for set_row in completed_sets
            if counts_toward_working_volume(set_row)
        )
        rows.append(
            {
                "id": item.id,
                "is_imported": item.user_program_id is None,
                "scheduled_date": str(item.scheduled_date),
                "scheduled_time": item.scheduled_time,
                "title": item.title,
                "status": item.status,
                "started_at": item.started_at.isoformat() if item.started_at else None,
                "completed_at": item.completed_at.isoformat() if item.completed_at else None,
                "completed_sets": len(completed_sets),
                "volume_kg": round(volume_kg, 2),
                "volume_incomplete": any(
                    set_row.execution_mode in SIDE_MODES
                    and counts_toward_working_volume(set_row)
                    and completed_set_volume(set_row) is None
                    for set_row in completed_sets
                )
                or None,
                "completion_feedback": item.completion_feedback,
                "completion_note": item.completion_note,
                "rest_sessions": rest_by_workout.get(item.id, []),
                "exercises": [
                    {
                        "workout_exercise_id": exercise.id,
                        "exercise_id": exercise.exercise_id,
                        "title": exercise.completed_title or exercise.exercise.title,
                        "prescribed_sets": exercise.prescribed_sets,
                        "prescribed_reps": exercise.prescribed_reps,
                        "sort_order": exercise.sort_order,
                        "side_sets": [
                            {
                                "set_number": set_row.set_number,
                                "execution_mode": set_row.execution_mode,
                                "first_side": set_row.first_side,
                                "is_completed": set_row.is_completed,
                                "sides": serialize_sides(set_row),
                            }
                            for set_row in sorted(exercise.sets, key=lambda row: row.set_number)
                            if side_facts_present(set_row)
                        ],
                    }
                    for exercise in sorted(
                        item.exercises,
                        key=lambda exercise: (exercise.sort_order, exercise.id),
                    )
                ],
                "adaptations": [
                    {
                        "id": adaptation.id,
                        "reason": adaptation.reason,
                        "ruleset_version": adaptation.ruleset_version,
                        "applied_at": adaptation.applied_at,
                        "changes": adaptation.applied_diff,
                    }
                    for adaptation in item.adaptations
                    if not adaptation.original_snapshot.get("reverted")
                ],
            }
        )

    return rows


@router.get("/history/summary", response_model=WorkoutHistorySummary)
def workout_history_summary(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    row = (
        db.query(
            func.count(func.distinct(UserWorkout.id)),
            func.count(UserWorkoutSet.id).filter(UserWorkoutSet.is_completed.is_(True)),
            func.coalesce(
                func.sum(sql_completed_set_volume()).filter(
                    UserWorkoutSet.is_completed.is_(True),
                    working_volume_set_filter(),
                ),
                0,
            ),
            func.count(UserWorkoutSet.id).filter(
                UserWorkoutSet.is_completed.is_(True),
                UserWorkoutSet.execution_mode.in_(SIDE_MODES),
                working_volume_set_filter(),
                sql_completed_set_volume().is_(None),
            ),
        )
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .outerjoin(UserWorkoutExercise, UserWorkoutExercise.workout_id == UserWorkout.id)
        .outerjoin(
            UserWorkoutSet,
            UserWorkoutSet.workout_exercise_id == UserWorkoutExercise.id,
        )
        .filter(
            workout_owner_id() == current_user.id,
            UserWorkout.status == "completed",
        )
        .one()
    )
    return {
        "workouts_completed": int(row[0] or 0),
        "completed_sets": int(row[1] or 0),
        "volume_kg": round(float(row[2] or 0), 2),
        "volume_incomplete": bool(row[3]) or None,
    }


@router.get("/diary", response_model=list[BodyMeasurementResponse])
def body_measurements(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
    limit: int = Query(default=12, ge=1, le=60),
):
    return [serialize_measurement(row) for row in list_measurements(db, current_user, limit=limit)]


@router.post("/diary", response_model=BodyMeasurementResponse)
def save_body_measurement(
    payload: BodyMeasurementSave,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = save_measurement(db, current_user, payload, changed_by=current_user)
    except MeasurementConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except MeasurementError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return serialize_measurement(row)


@router.get(
    "/diary/custom-definitions",
    response_model=list[BodyMeasurementDefinitionResponse],
)
def body_measurement_definitions(
    include_archived: bool = Query(default=False),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    return [
        serialize_custom_measurement_definition(row)
        for row in list_custom_measurement_definitions(
            db,
            current_user,
            include_archived=include_archived,
        )
    ]


@router.post(
    "/diary/custom-definitions",
    response_model=BodyMeasurementDefinitionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_body_measurement_definition(
    payload: BodyMeasurementDefinitionCreate,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = create_custom_measurement_definition(db, current_user, payload)
    except CustomMeasurementDefinitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return serialize_custom_measurement_definition(row)


@router.patch(
    "/diary/custom-definitions/{definition_id}",
    response_model=BodyMeasurementDefinitionResponse,
)
def update_body_measurement_definition(
    definition_id: int,
    payload: BodyMeasurementDefinitionUpdate,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = update_custom_measurement_definition(db, current_user, definition_id, payload)
    except CustomMeasurementDefinitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return serialize_custom_measurement_definition(row)


@router.delete(
    "/diary/custom-definitions/{definition_id}",
    response_model=BodyMeasurementDefinitionResponse,
)
def archive_body_measurement_definition(
    definition_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = archive_custom_measurement_definition(db, current_user, definition_id)
    except CustomMeasurementDefinitionError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return serialize_custom_measurement_definition(row)


@router.post(
    "/diary/custom-definitions/{definition_id}/restore",
    response_model=BodyMeasurementDefinitionResponse,
)
def restore_body_measurement_definition(
    definition_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        row = restore_custom_measurement_definition(db, current_user, definition_id)
    except CustomMeasurementDefinitionError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return serialize_custom_measurement_definition(row)


@router.delete("/diary/{measurement_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_body_measurement(
    measurement_id: int,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        delete_measurement(db, current_user, measurement_id, changed_by=current_user)
    except MeasurementNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MeasurementError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/history", status_code=status.HTTP_204_NO_CONTENT)
def clear_workout_history(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    workout_ids = [
        item.id
        for item in db.query(UserWorkout.id)
        .outerjoin(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .outerjoin(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .filter(
            workout_owner_id() == current_user.id,
            UserWorkout.status == "completed",
        )
        .all()
    ]
    _delete_workouts(db, workout_ids)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
