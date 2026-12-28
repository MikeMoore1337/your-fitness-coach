from __future__ import annotations

from copy import deepcopy
from datetime import date, timedelta
from uuid import uuid4

from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import Session, aliased, contains_eager, joinedload, selectinload

from fitminiapp_api.core.timezone import (
    DEFAULT_TIMEZONE,
    local_naive_to_utc_naive,
    now_msk_naive,
    today_for_user,
)
from fitminiapp_api.models.exercise import Exercise
from fitminiapp_api.models.nutrition import NutritionTarget
from fitminiapp_api.models.program import (
    HiddenProgramTemplate,
    ProgramTemplate,
    ProgramTemplateDay,
    ProgramTemplateExercise,
    ProgramTemplateExerciseWeekPrescription,
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
)
from fitminiapp_api.models.user import (
    BodyMeasurement,
    CoachClient,
    CoachClientInvite,
    User,
    UserProfile,
)
from fitminiapp_api.schemas.program import (
    ProgramTemplateCreate,
    ProgramTemplateDayCreate,
    ProgramTemplateExerciseCreate,
)
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.coach_clients import (
    _can_manage_user_id,
    _client_entry_from_invite,
    _client_entry_from_user,
    _coach_client_ids,
    _resolve_manageable_user,
)
from fitminiapp_api.services.exercise_catalog import (
    _effective_exercise_id,
    _load_visible_exercise_rows,
    get_visible_exercise_display_map,
)
from fitminiapp_api.services.exercise_guides import get_exercise_guide
from fitminiapp_api.services.lifecycle_milestones import record_lifecycle_milestone
from fitminiapp_api.services.notifications import cancel_workout_reminder, queue_notification
from fitminiapp_api.services.nutrition import build_nutrition_target_response_from_users
from fitminiapp_api.services.prescription_semantics import (
    ensure_plan,
)
from fitminiapp_api.services.program_common import MAX_GENERATED_SETS, ProgramError
from fitminiapp_api.services.program_versioning import (
    apply_imported_template_revision,
    record_program_revision,
)
from fitminiapp_api.services.public_programs import PUBLIC_PROGRAM_TEMPLATE_SLUG
from fitminiapp_api.services.root_admin import has_verified_root_identity
from fitminiapp_api.services.workout_metrics import (
    ExercisePrescription,
    exercise_metric_type,
)

GOALS = {"muscle_gain", "fat_loss", "maintenance", "recomposition", "strength"}
LEVELS = {"beginner", "intermediate", "advanced"}
MODES = {"self", "coach"}
LEGACY_DEMO_TEMPLATE_SLUG = "upper-lower-4x"


def _input_prescription(
    exercise: Exercise,
    *,
    prescription: object | None,
    prescribed_sets: int | None,
    prescribed_reps: str | None,
    prescribed_duration_minutes: int | None,
    rest_seconds: int,
) -> tuple[dict, ExercisePrescription]:
    plan, projection = ensure_plan(
        prescription,
        metric_type=exercise_metric_type(exercise),
        prescribed_sets=prescribed_sets,
        prescribed_reps=prescribed_reps,
        prescribed_duration_minutes=prescribed_duration_minutes,
        rest_seconds=rest_seconds,
    )
    if exercise_metric_type(exercise) == "strength" and projection.rest_seconds < 15:
        raise ProgramError("Strength rest must be at least 15 seconds")
    return plan.model_dump(mode="json"), ExercisePrescription(
        prescribed_sets=projection.prescribed_sets,
        prescribed_reps=projection.prescribed_reps,
        prescribed_duration_minutes=projection.prescribed_duration_minutes,
        rest_seconds=projection.rest_seconds,
    )


def _group_projection(payload) -> tuple[int | None, str | None, int | None]:
    if payload.group_id is not None:
        return payload.group_id, payload.group_kind, payload.group_order
    if payload.superset_group is not None:
        return payload.superset_group, "superset", payload.superset_order
    return None, None, None


def _serialize_template_with_context(
    item: ProgramTemplate,
    *,
    visible_map: dict[int, Exercise],
    owners: dict[int, User],
    assignments: dict[int, UserProgram],
    assigners: dict[int, User],
    can_edit: bool,
) -> dict:
    owner = owners.get(item.owner_user_id) if item.owner_user_id else None
    assignment = assignments.get(item.id)
    assigned_by = (
        assigners.get(assignment.assigned_by_user_id)
        if assignment and assignment.assigned_by_user_id is not None
        else None
    )

    return {
        "id": item.id,
        "title": item.title,
        "slug": item.slug,
        "goal": item.goal,
        "level": item.level,
        "default_duration_weeks": item.effective_duration_weeks,
        "split_type": item.split_type,
        "provenance_type": item.provenance_type or "CUSTOM",
        "provenance": item.provenance,
        "program_metadata": item.program_metadata,
        "owner_user_id": item.owner_user_id,
        "owner_telegram_user_id": owner.telegram_user_id if owner else None,
        "owner_full_name": owner.profile.full_name if owner and owner.profile else None,
        "created_by_user_id": item.created_by_user_id,
        "is_public": item.is_public,
        "is_example": _is_example_template(item),
        "is_assigned_to_current_user": assignment is not None,
        "is_active_for_current_user": bool(assignment and assignment.is_active),
        "can_edit": can_edit,
        "assigned_by_user_id": assignment.assigned_by_user_id if assignment else None,
        "assigned_by_full_name": (
            assigned_by.profile.full_name if assigned_by and assigned_by.profile else None
        ),
        "assigned_program_id": assignment.id if assignment else None,
        "assigned_program_status": assignment.status if assignment else None,
        "assigned_program_start_date": assignment.start_date if assignment else None,
        "assigned_program_duration_weeks": assignment.duration_weeks if assignment else None,
        "assigned_program_schedule_weekdays": (
            list(assignment.schedule_weekdays) if assignment else None
        ),
        "current_revision_number": assignment.current_revision_number if assignment else None,
        "days": [
            {
                "id": day.id,
                "day_number": day.day_number,
                "title": day.title,
                "exercises": [
                    {
                        "id": ex.id,
                        "exercise_id": ex.exercise_id,
                        "exercise_title": (
                            visible_map[ex.exercise_id].title
                            if ex.exercise_id in visible_map
                            else ex.exercise.title
                        ),
                        "metric_type": exercise_metric_type(
                            visible_map.get(ex.exercise_id, ex.exercise)
                        ),
                        "prescribed_sets": ex.prescribed_sets,
                        "prescribed_reps": ex.prescribed_reps,
                        "prescribed_duration_minutes": ex.prescribed_duration_minutes,
                        "rest_seconds": ex.rest_seconds,
                        "notes": ex.notes,
                        "superset_group": ex.superset_group,
                        "superset_order": ex.superset_order,
                        "group_id": ex.group_id,
                        "group_kind": ex.group_kind,
                        "group_order": ex.group_order,
                        "prescription": ex.prescription,
                        "weekly_prescriptions": [
                            {
                                "exercise_id": week.exercise_id,
                                "week_number": week.week_number,
                                "prescribed_sets": week.prescribed_sets,
                                "prescribed_reps": week.prescribed_reps,
                                "prescribed_duration_minutes": week.prescribed_duration_minutes,
                                "rest_seconds": week.rest_seconds,
                                "prescription": week.prescription,
                            }
                            for week in sorted(
                                ex.weekly_prescriptions,
                                key=lambda row: row.week_number,
                            )
                        ],
                        "has_guide": get_exercise_guide(
                            visible_map.get(ex.exercise_id, ex.exercise)
                        )
                        is not None,
                    }
                    for ex in sorted(day.exercises, key=lambda row: row.sort_order)
                ],
            }
            for day in sorted(item.days, key=lambda row: row.day_number)
        ],
    }


def build_template_responses(
    items: list[ProgramTemplate],
    db: Session,
    current_user: User,
) -> list[dict]:
    if not items:
        return []

    visible_map = get_visible_exercise_display_map(db, current_user)
    owner_ids = {item.owner_user_id for item in items if item.owner_user_id is not None}
    owners = {
        user.id: user
        for user in db.query(User)
        .options(joinedload(User.profile))
        .filter(User.id.in_(owner_ids))
        .all()
    }

    template_ids = [item.id for item in items]
    assignment_rows = (
        db.query(UserProgram)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.template_id.in_(template_ids),
        )
        .order_by(
            UserProgram.template_id.asc(),
            UserProgram.is_active.desc(),
            UserProgram.id.desc(),
        )
        .all()
    )
    assignments: dict[int, UserProgram] = {}
    for assignment in assignment_rows:
        if assignment.template_id is not None:
            assignments.setdefault(assignment.template_id, assignment)

    assigner_ids = {
        assignment.assigned_by_user_id
        for assignment in assignments.values()
        if assignment.assigned_by_user_id is not None
    }
    assigners = {
        user.id: user
        for user in db.query(User)
        .options(joinedload(User.profile))
        .filter(User.id.in_(assigner_ids))
        .all()
    }
    return [
        _serialize_template_with_context(
            item,
            visible_map=visible_map,
            owners=owners,
            assignments=assignments,
            assigners=assigners,
            can_edit=_can_manage_template(db, current_user, item),
        )
        for item in items
    ]


def build_template_response(item: ProgramTemplate, db: Session, current_user: User) -> dict:
    return build_template_responses([item], db, current_user)[0]


def validate_program_payload(
    payload: ProgramTemplateCreate,
    require_coach_target: bool = True,
) -> None:
    weekly = [exercise.weekly_prescriptions for day in payload.days for exercise in day.exercises]
    if sum(len(items) for items in weekly) > MAX_GENERATED_SETS:
        raise ProgramError("Размер плана превышает допустимый объём одной операции")
    if any(weekly):
        source_weeks = (
            payload.week_cycle.length_weeks
            if payload.week_cycle
            else max(item.week_number for items in weekly for item in items)
        )
        if source_weeks > MAX_GENERATED_SETS or any(
            len(items) != source_weeks
            or {item.week_number for item in items} != set(range(1, source_weeks + 1))
            for items in weekly
        ):
            raise ProgramError("Периодизированный шаблон содержит неполную недельную схему")
    if (
        payload.week_cycle is not None
        and not payload.week_cycle.repeat
        and payload.duration_weeks > payload.week_cycle.length_weeks
    ):
        raise ProgramError("Длительность программы превышает длину цикла без повторения")
    if payload.goal not in GOALS:
        raise ProgramError("Unsupported goal")
    if payload.level not in LEVELS:
        raise ProgramError("Unsupported level")
    if payload.mode not in MODES:
        raise ProgramError("Unsupported mode")
    if not payload.days:
        raise ProgramError("At least one day is required")
    if payload.mode == "coach" and require_coach_target and not payload.target_telegram_user_id:
        raise ProgramError("target_telegram_user_id is required for coach mode")


def _exercise_scope_for_template(
    current_user: User,
    target_user: User,
    is_public: bool,
) -> User:
    return current_user if is_public else target_user


def _template_owner(db: Session, template: ProgramTemplate) -> User | None:
    if not template.owner_user_id:
        return None
    return db.query(User).filter(User.id == template.owner_user_id).first()


def _created_by_current_user_with_manageable_owner(
    db: Session,
    current_user: User,
    template: ProgramTemplate,
) -> bool:
    if template.created_by_user_id != current_user.id:
        return False
    return template.owner_user_id is None or _can_manage_user_id(
        db,
        current_user,
        template.owner_user_id,
    )


def _can_view_template(db: Session, current_user: User, template: ProgramTemplate) -> bool:
    return (
        template.is_public
        or template.owner_user_id == current_user.id
        or _created_by_current_user_with_manageable_owner(db, current_user, template)
        or (current_user.is_coach and template.owner_user_id in _coach_client_ids(db, current_user))
        or db.query(UserProgram.id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.template_id == template.id,
        )
        .first()
        is not None
    )


def _can_manage_template(db: Session, current_user: User, template: ProgramTemplate) -> bool:
    return (
        template.owner_user_id == current_user.id
        or _created_by_current_user_with_manageable_owner(db, current_user, template)
        or (current_user.is_coach and template.owner_user_id in _coach_client_ids(db, current_user))
    )


def _add_weekly_prescriptions(
    template_exercise: ProgramTemplateExercise,
    exercise_payload: ProgramTemplateExerciseCreate,
    visible_by_effective_id: dict[int, Exercise],
) -> None:
    for weekly in exercise_payload.weekly_prescriptions:
        weekly_exercise = visible_by_effective_id.get(weekly.exercise_id)
        if weekly_exercise is None:
            raise ProgramError("Weekly exercise is not available for program owner")
        weekly_plan, weekly_prescription = _input_prescription(
            weekly_exercise,
            prescription=weekly.prescription,
            prescribed_sets=weekly.prescribed_sets,
            prescribed_reps=weekly.prescribed_reps,
            prescribed_duration_minutes=weekly.prescribed_duration_minutes,
            rest_seconds=weekly.rest_seconds,
        )
        template_exercise.weekly_prescriptions.append(
            ProgramTemplateExerciseWeekPrescription(
                exercise_id=weekly.exercise_id,
                week_number=weekly.week_number,
                prescribed_sets=weekly_prescription.prescribed_sets,
                prescribed_reps=weekly_prescription.prescribed_reps,
                prescribed_duration_minutes=weekly_prescription.prescribed_duration_minutes,
                rest_seconds=weekly_prescription.rest_seconds,
                prescription=weekly_plan if weekly.prescription is not None else None,
            )
        )


def create_template(
    db: Session,
    current_user: User,
    payload: ProgramTemplateCreate,
    target_user: User | None = None,
    *,
    force_private: bool = False,
) -> ProgramTemplate:
    validate_program_payload(payload)

    is_public = not force_private and has_verified_root_identity(db, current_user)
    owner_user = target_user if payload.mode == "coach" else current_user
    if owner_user is None:
        raise ProgramError("Target user is required in coach mode")
    template = ProgramTemplate(
        slug=f"custom-{uuid4().hex[:10]}",
        title=payload.title,
        goal=payload.goal,
        level=payload.level,
        owner_user_id=None if is_public else owner_user.id,
        created_by_user_id=current_user.id,
        is_public=is_public,
        default_duration_weeks=(
            payload.duration_weeks
            if payload.week_cycle
            else max(
                (
                    item.week_number
                    for day in payload.days
                    for exercise in day.exercises
                    for item in exercise.weekly_prescriptions
                ),
                default=1,
            )
        ),
        provenance_type="CUSTOM",
        provenance=None,
        program_metadata=(
            {"week_cycle": payload.week_cycle.model_dump()} if payload.week_cycle else None
        ),
    )
    db.add(template)
    db.flush()

    exercise_scope_user = _exercise_scope_for_template(current_user, owner_user, is_public)
    visible_by_effective_id = {
        _effective_exercise_id(ex): ex
        for ex in _load_visible_exercise_rows(db, exercise_scope_user)
    }

    for index, day in enumerate(payload.days, start=1):
        day_row = ProgramTemplateDay(
            program_id=template.id,
            day_number=index,
            title=day.title,
        )
        db.add(day_row)
        db.flush()

        for sort_order, ex in enumerate(day.exercises, start=1):
            exercise = visible_by_effective_id.get(ex.exercise_id)
            if exercise is None:
                raise ProgramError("Exercise is not available for current user")
            structured_prescription, prescription = _input_prescription(
                exercise,
                prescription=ex.prescription,
                prescribed_sets=ex.prescribed_sets,
                prescribed_reps=ex.prescribed_reps,
                prescribed_duration_minutes=ex.prescribed_duration_minutes,
                rest_seconds=ex.rest_seconds,
            )
            group_id, group_kind, group_order = _group_projection(ex)

            template_exercise = ProgramTemplateExercise(
                day_id=day_row.id,
                exercise_id=ex.exercise_id,
                sort_order=sort_order,
                prescribed_sets=prescription.prescribed_sets,
                prescribed_reps=prescription.prescribed_reps,
                prescribed_duration_minutes=prescription.prescribed_duration_minutes,
                rest_seconds=prescription.rest_seconds,
                notes=ex.notes,
                superset_group=ex.superset_group,
                superset_order=ex.superset_order,
                group_id=group_id,
                group_kind=group_kind,
                group_order=group_order,
                prescription=(structured_prescription if ex.prescription is not None else None),
            )
            db.add(template_exercise)
            _add_weekly_prescriptions(template_exercise, ex, visible_by_effective_id)

    db.flush()
    return template


def _archive_active_program(
    db: Session,
    program: UserProgram,
    actor: User,
    *,
    changed_fields: dict[str, bool],
    reason: str,
    in_progress_error: str,
) -> None:
    if not program.is_active:
        raise ProgramError("Assigned program not found")
    if any(workout.status == "in_progress" for workout in program.workouts):
        raise ProgramError(in_progress_error)

    for workout in program.workouts:
        if workout.status == "planned":
            workout.status = "cancelled"
            cancel_workout_reminder(db, workout.id)

    program.is_active = False
    program.status = "archived"
    program.archived_at = now_msk_naive()
    db.flush()
    record_program_revision(
        db,
        program,
        actor=actor,
        change_kind="program_archived",
        changed_fields=changed_fields,
        reason=reason,
    )


def assign_template_to_user(
    db: Session,
    template: ProgramTemplate,
    target_user: User,
    assigned_by: User,
    start_date: date | None = None,
    duration_weeks: int = 1,
    schedule_weekdays: list[int] | None = None,
    replace_active: bool = False,
) -> tuple[UserProgram, int]:
    cycle = (template.program_metadata or {}).get("week_cycle")
    if cycle and not cycle["repeat"] and duration_weeks > cycle["length_weeks"]:
        raise ProgramError("Длительность программы превышает длину цикла без повторения")
    # Сериализуем конкурирующие назначения для одного пользователя. Частичный
    # unique index остаётся последней линией защиты на уровне БД.
    db.query(User).filter(User.id == target_user.id).with_for_update().one()
    if duration_weeks < 1:
        raise ProgramError("Длительность программы должна быть положительной")
    active_program = (
        db.query(UserProgram)
        .filter(
            UserProgram.user_id == target_user.id,
            UserProgram.is_active.is_(True),
        )
        .populate_existing()
        .with_for_update()
        .first()
    )
    if active_program is not None:
        if not replace_active:
            raise ProgramError("Active program replacement requires confirmation")
        _archive_active_program(
            db,
            active_program,
            actor=assigned_by,
            changed_fields={"replacement": True, "cancelled_future_workouts": True},
            reason="Программа заменена новым назначением",
            in_progress_error="Cannot replace a program while a workout is in progress",
        )

    # A fresh coach assignment should put a previously hidden example back into
    # the client's library, where the client can hide it again if desired.
    db.query(HiddenProgramTemplate).filter(
        HiddenProgramTemplate.user_id == target_user.id,
        HiddenProgramTemplate.template_id == template.id,
    ).delete(synchronize_session=False)

    ordered_days = sorted(template.days, key=lambda row: row.day_number)
    if cycle and len(ordered_days) > 7:
        raise ProgramError("В календарной неделе может быть не больше семи тренировочных дней")
    if len(ordered_days) > 8:
        raise ProgramError("A program cycle supports at most eight training days")
    frequency = template.sessions_per_week
    rotating = frequency != len(ordered_days) and frequency <= 7
    visible_by_effective_id = get_visible_exercise_display_map(db, target_user)
    assignment_exercises: dict[int, Exercise] = {}
    assignment_prescriptions: dict[int, ExercisePrescription] = {}
    assignment_plans: dict[int, dict] = {}
    assignment_week_exercises: dict[tuple[int, int], Exercise] = {}
    assignment_week_exercise_ids: dict[tuple[int, int], int] = {}
    assignment_week_prescription_ids: dict[tuple[int, int], int] = {}
    assignment_week_prescriptions: dict[tuple[int, int], ExercisePrescription] = {}
    assignment_week_plans: dict[tuple[int, int], dict] = {}
    effective_duration_weeks = template.effective_duration_weeks
    has_weekly_prescriptions = (effective_duration_weeks > 1 and not cycle) or any(
        exercise_item.weekly_prescriptions
        for day in ordered_days
        for exercise_item in day.exercises
    )
    if has_weekly_prescriptions and duration_weeks > effective_duration_weeks and not cycle:
        raise ProgramError(
            f"This periodized template is available for at most {effective_duration_weeks} weeks"
        )
    for day in ordered_days:
        for exercise_item in day.exercises:
            exercise = visible_by_effective_id.get(exercise_item.exercise_id)
            if exercise is None:
                raise ProgramError("Exercise is not available for program owner")
            assignment_exercises[exercise_item.id] = exercise
            base_plan, base_prescription = _input_prescription(
                exercise,
                prescription=exercise_item.prescription,
                prescribed_sets=exercise_item.prescribed_sets,
                prescribed_reps=exercise_item.prescribed_reps,
                prescribed_duration_minutes=exercise_item.prescribed_duration_minutes,
                rest_seconds=exercise_item.rest_seconds,
            )
            assignment_plans[exercise_item.id] = base_plan
            assignment_prescriptions[exercise_item.id] = base_prescription
            for weekly in exercise_item.weekly_prescriptions:
                weekly_exercise = visible_by_effective_id.get(weekly.exercise_id)
                if weekly_exercise is None:
                    raise ProgramError("Weekly exercise is not available for program owner")
                assignment_week_exercises[(exercise_item.id, weekly.week_number)] = weekly_exercise
                assignment_week_exercise_ids[(exercise_item.id, weekly.week_number)] = (
                    weekly.exercise_id
                )
                assignment_week_prescription_ids[(exercise_item.id, weekly.week_number)] = weekly.id
                weekly_plan, weekly_prescription = _input_prescription(
                    weekly_exercise,
                    prescription=weekly.prescription or exercise_item.prescription,
                    prescribed_sets=weekly.prescribed_sets,
                    prescribed_reps=weekly.prescribed_reps,
                    prescribed_duration_minutes=weekly.prescribed_duration_minutes,
                    rest_seconds=weekly.rest_seconds,
                )
                assignment_week_plans[(exercise_item.id, weekly.week_number)] = weekly_plan
                assignment_week_prescriptions[(exercise_item.id, weekly.week_number)] = (
                    weekly_prescription
                )
    if cycle:
        snapshot_set_budget = cycle["length_weeks"] * sum(
            max(
                [len(base_plan["segments"])]
                + [
                    len(weekly_plan["segments"])
                    for (slot_id, _), weekly_plan in assignment_week_plans.items()
                    if slot_id == slot
                ]
            )
            for slot, base_plan in assignment_plans.items()
        )
        if snapshot_set_budget > MAX_GENERATED_SETS:
            raise ProgramError("Размер плана превышает допустимый объём одного назначения")
    if has_weekly_prescriptions:
        for week_number in (
            range(1, cycle["length_weeks"] + 1) if cycle else range(1, duration_weeks + 1)
        ):
            if any(
                (exercise_item.id, week_number) not in assignment_week_prescriptions
                for day in ordered_days
                for exercise_item in day.exercises
            ):
                raise ProgramError("Periodized template has an incomplete weekly prescription")
    if (
        not cycle
        and duration_weeks * sum(len(plan["segments"]) for plan in assignment_plans.values())
        > MAX_GENERATED_SETS
    ):
        raise ProgramError("Program is too large to assign in one operation")
    scheduled_days = [
        [ordered_days[(week * frequency + index) % len(ordered_days)] for index in range(frequency)]
        if rotating
        else ordered_days
        for week in range(min(duration_weeks, 4) if cycle else duration_weeks)
    ]
    generated_sets = sum(
        (
            len(
                assignment_week_plans.get(
                    (
                        exercise_id,
                        (week_number - 1) % cycle["length_weeks"] + 1 if cycle else week_number,
                    ),
                    assignment_plans[exercise_id],
                )["segments"]
            )
        )
        for week_number, week_days in enumerate(scheduled_days, start=1)
        for day in week_days
        for exercise_id in (item.id for item in day.exercises)
    )
    if generated_sets > MAX_GENERATED_SETS:
        raise ProgramError("Program is too large to assign in one operation")
    if schedule_weekdays is not None:
        if len(ordered_days) > 7:
            raise ProgramError("An eight-day cycle uses automatic sequential scheduling")
        if len(schedule_weekdays) != frequency:
            raise ProgramError("Choose one weekday for every program day")
        if any(day < 0 or day > 6 for day in schedule_weekdays):
            raise ProgramError("Weekdays must be between 0 and 6")
        if len(set(schedule_weekdays)) != len(schedule_weekdays):
            raise ProgramError("Program weekdays must be unique")

    today = today_for_user(target_user)
    requested_start_date = start_date or today
    if requested_start_date < today:
        raise ProgramError("Program start date cannot be in the past")
    if schedule_weekdays:
        first_weekday = schedule_weekdays[0]
        effective_start_date = requested_start_date + timedelta(
            days=(first_weekday - requested_start_date.weekday()) % 7
        )
        day_offsets = [(weekday - first_weekday) % 7 for weekday in schedule_weekdays]
        if day_offsets != sorted(day_offsets):
            raise ProgramError("Program weekdays must follow the order of program days")
        normalized_weekdays = list(schedule_weekdays)
        cycle_span_days = 7
    else:
        effective_start_date = requested_start_date
        day_offsets = (
            [index * 7 // frequency for index in range(frequency)]
            if rotating
            else list(range(len(ordered_days)))
        )
        normalized_weekdays = [
            (effective_start_date.weekday() + offset) % 7 for offset in day_offsets
        ]
        cycle_span_days = 7 if cycle else max(7, len(ordered_days))

    if duration_weeks > (date.max - effective_start_date).days // 7:
        raise ProgramError(
            "Длительность программы выходит за поддерживаемый диапазон календарных дат"
        )
    program_status = "scheduled" if effective_start_date > today else "active"
    user_program = UserProgram(
        user_id=target_user.id,
        template_id=template.id,
        assigned_by_user_id=assigned_by.id,
        start_date=effective_start_date,
        duration_weeks=duration_weeks,
        schedule_weekdays=normalized_weekdays,
        status=program_status,
        is_active=True,
    )
    db.add(user_program)
    db.flush()
    record_lifecycle_milestone(
        db,
        target_user,
        "program_activated",
        occurred_at=local_naive_to_utc_naive(user_program.assigned_at, DEFAULT_TIMEZONE),
    )

    created = 0

    for week_index, week_days in enumerate(scheduled_days):
        source_week = week_index % cycle["length_weeks"] + 1 if cycle else week_index + 1
        for day, day_offset in zip(week_days, day_offsets, strict=True):
            workout = UserWorkout(
                user_program_id=user_program.id,
                scheduled_date=effective_start_date
                + timedelta(days=week_index * cycle_span_days + day_offset),
                day_number=day.day_number,
                week_number=week_index + 1,
                title=day.title,
                status="planned",
                source_cycle_week=source_week if cycle else None,
                cycle_iteration=week_index // cycle["length_weeks"] + 1 if cycle else None,
                plan_revision_number=1 if cycle else None,
            )
            db.add(workout)

            for exercise_item in sorted(day.exercises, key=lambda row: row.sort_order):
                exercise = assignment_week_exercises.get(
                    (exercise_item.id, source_week),
                    assignment_exercises[exercise_item.id],
                )
                prescription = assignment_week_prescriptions.get(
                    (exercise_item.id, source_week),
                    assignment_prescriptions[exercise_item.id],
                )
                structured_plan = assignment_week_plans.get(
                    (exercise_item.id, source_week),
                    assignment_plans[exercise_item.id],
                )
                has_structured_plan = bool(
                    exercise_item.prescription is not None
                    or any(
                        weekly.prescription is not None
                        for weekly in exercise_item.weekly_prescriptions
                        if weekly.week_number == source_week
                    )
                )
                selected_weekly_exercise_id = assignment_week_exercise_ids.get(
                    (exercise_item.id, source_week)
                )
                selected_weekly_prescription_id = assignment_week_prescription_ids.get(
                    (exercise_item.id, source_week)
                )
                group_id, group_kind, group_order = _group_projection(exercise_item)
                workout_exercise = UserWorkoutExercise(
                    workout=workout,
                    exercise_id=selected_weekly_exercise_id or exercise_item.exercise_id,
                    source_template_exercise_id=exercise_item.id,
                    source_weekly_prescription_id=selected_weekly_prescription_id,
                    metric_type=exercise_metric_type(exercise),
                    sort_order=exercise_item.sort_order,
                    prescribed_sets=prescription.prescribed_sets,
                    prescribed_reps=prescription.prescribed_reps,
                    prescribed_duration_minutes=prescription.prescribed_duration_minutes,
                    rest_seconds=prescription.rest_seconds,
                    notes=exercise_item.notes,
                    superset_group=exercise_item.superset_group,
                    superset_order=exercise_item.superset_order,
                    group_id=group_id,
                    group_kind=group_kind,
                    group_order=group_order,
                    prescription=structured_plan if has_structured_plan else None,
                )
                db.add(workout_exercise)

                for set_number, segment in enumerate(structured_plan["segments"], start=1):
                    db.add(
                        UserWorkoutSet(
                            workout_exercise=workout_exercise,
                            set_number=set_number,
                            actual_reps=None,
                            actual_weight=None,
                            set_kind="working",
                            reached_failure=None,
                            is_completed=False,
                            planned_role=segment["role"] if has_structured_plan else None,
                            planned_group_id=segment.get("group_id")
                            if has_structured_plan
                            else None,
                            planned_group_kind=(
                                next(
                                    (
                                        group["kind"]
                                        for group in structured_plan.get("groups", [])
                                        if group["group_id"] == segment.get("group_id")
                                    ),
                                    None,
                                )
                                if has_structured_plan and segment.get("group_id") is not None
                                else None
                            ),
                            planned_position=segment["position"] if has_structured_plan else None,
                            planned_round=segment.get("round_number")
                            if has_structured_plan
                            else None,
                        )
                    )

            created += 1

    db.flush()
    assignment_revision = record_program_revision(
        db,
        user_program,
        actor=assigned_by,
        change_kind="assigned",
        changed_fields={
            "template_id": template.id,
            "workouts_created": created,
            "duration_weeks": duration_weeks,
        },
    )
    if cycle:
        logical_cycle = []
        for source_week in range(1, cycle["length_weeks"] + 1):
            for original in assignment_revision.snapshot["workouts"]:
                if original["week_number"] != 1:
                    continue
                day_plan = deepcopy(original)
                day_plan.pop("id", None)
                day_plan["week_number"] = source_week
                day_plan["scheduled_date"] = (
                    date.fromisoformat(original["scheduled_date"])
                    + timedelta(weeks=source_week - 1)
                ).isoformat()
                for item in day_plan["exercises"]:
                    slot = item["source_template_exercise_id"]
                    key = (slot, source_week)
                    template_slot = next(
                        item for day in ordered_days for item in day.exercises if item.id == slot
                    )
                    structured = template_slot.prescription is not None or any(
                        item.week_number == source_week and item.prescription is not None
                        for item in template_slot.weekly_prescriptions
                    )
                    projection = assignment_week_prescriptions.get(
                        key, assignment_prescriptions[slot]
                    )
                    plan = assignment_week_plans.get(key, assignment_plans[slot])
                    selected_exercise = assignment_week_exercises.get(
                        key, assignment_exercises[slot]
                    )
                    item.update(
                        exercise_id=assignment_week_exercise_ids.get(key, selected_exercise.id),
                        metric_type=exercise_metric_type(selected_exercise),
                        source_weekly_prescription_id=assignment_week_prescription_ids.get(key),
                        prescribed_sets=projection.prescribed_sets,
                        prescribed_reps=projection.prescribed_reps,
                        prescribed_duration_minutes=projection.prescribed_duration_minutes,
                        rest_seconds=projection.rest_seconds,
                        prescription=plan if structured else None,
                    )
                    item["sets"] = [
                        {
                            "set_number": index,
                            "set_kind": "working",
                            "is_completed": False,
                            "planned_role": segment["role"] if structured else None,
                            "planned_position": segment["position"] if structured else None,
                            "planned_group_id": segment.get("group_id"),
                            "planned_group_kind": next(
                                (
                                    group["kind"]
                                    for group in plan.get("groups", [])
                                    if group["group_id"] == segment.get("group_id")
                                ),
                                None,
                            ),
                            "planned_round": segment.get("round_number"),
                        }
                        for index, segment in enumerate(plan["segments"], 1)
                    ]
                logical_cycle.append(day_plan)
        assignment_revision.snapshot = {
            **assignment_revision.snapshot,
            "logical_cycle": logical_cycle,
        }
        db.flush()
    if assigned_by.id != target_user.id:
        queue_notification(
            db,
            target_user,
            category="trainer_program_update",
            title="Назначена программа тренировок",
            body=(
                f"Тренер назначил вам программу «{template.title}». "
                f"Первая тренировка — {effective_start_date:%d.%m.%Y}. "
                "Откройте раздел «Программы», чтобы посмотреть план."
            ),
            dedupe_key=f"program_assignment:{user_program.id}",
            action_url="/app?section=programs",
        )
    return user_program, created


def create_and_optionally_assign_program(
    db: Session,
    current_user: User,
    payload: ProgramTemplateCreate,
    *,
    idempotency_key: str | None = None,
):
    target_user = current_user
    receipt: dict[str, object] = {}

    if payload.mode == "coach":
        if not current_user.is_coach:
            raise ProgramError("No permission to assign program as coach")

        if payload.target_telegram_user_id is None:
            raise ProgramError("Target Telegram user id is required in coach mode")
        target_user = _resolve_manageable_user(
            db,
            current_user,
            payload.target_telegram_user_id,
        )
        if payload.link_id is not None and target_user.id == current_user.id:
            raise ProgramError("No permission to manage this user")
        if payload.assign_after_create and target_user.id != current_user.id:
            from fitminiapp_api.services.coach_program_rollout import (
                CoachProgramRolloutError,
                assignment_receipt,
            )

            receipt, replay = assignment_receipt(
                db,
                current_user,
                target_user,
                None,
                payload.model_dump(mode="json"),
                idempotency_key,
            )
            if replay is not None:
                # Only IDs and counts are retained. Resolve the response under current access.
                prior = (
                    db.query(UserProgram)
                    .filter_by(
                        id=replay["user_program_id"],
                        user_id=target_user.id,
                        assigned_by_user_id=current_user.id,
                        template_id=replay["template_id"],
                    )
                    .one_or_none()
                )
                if prior is None:
                    raise CoachProgramRolloutError("Назначение недоступно")
                try:
                    previous_template = get_template_for_user(
                        db, current_user, replay["template_id"]
                    )
                except ProgramError as exc:
                    raise CoachProgramRolloutError("Назначение недоступно") from exc
                return _program_creation_result(
                    db, previous_template, prior, replay["workouts_created"], target_user
                )

    template = create_template(db, current_user, payload, target_user)
    assigned_program = None
    workouts_created = 0

    if payload.assign_after_create:
        assigned_program, workouts_created = assign_template_to_user(
            db,
            template,
            target_user,
            current_user,
            start_date=payload.start_date,
            duration_weeks=payload.duration_weeks,
            schedule_weekdays=payload.schedule_weekdays,
            replace_active=payload.replace_active,
        )

    if target_user.id != current_user.id:
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            target_user_id=target_user.id,
            action="coach.program_template_created",
            resource_type="program_template",
            resource_id=template.id,
            details={
                **receipt,
                "assigned": assigned_program is not None,
                "user_program_id": assigned_program.id if assigned_program else None,
                "workouts_created": workouts_created,
            },
        )

    db.commit()

    loaded_template = (
        db.query(ProgramTemplate)
        .options(
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.exercise),
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions),
        )
        .filter(ProgramTemplate.id == template.id)
        .first()
    )
    if loaded_template is None:
        raise ProgramError("Template not found after creation")
    return _program_creation_result(
        db, loaded_template, assigned_program, workouts_created, target_user
    )


def _program_creation_result(
    db: Session,
    loaded_template: ProgramTemplate,
    assigned_program: UserProgram | None,
    workouts_created: int,
    target_user: User,
):
    target_profile = db.query(UserProfile).filter(UserProfile.user_id == target_user.id).first()
    target_user_data = {
        "id": target_user.id,
        "telegram_user_id": target_user.telegram_user_id,
        "full_name": target_profile.full_name if target_profile else None,
    }

    return loaded_template, assigned_program, workouts_created, target_user_data


def list_user_templates(db: Session, current_user: User) -> list[ProgramTemplate]:
    client_ids = _coach_client_ids(db, current_user) if current_user.is_coach else []
    visibility_filters = [
        ProgramTemplate.is_public.is_(True),
        ProgramTemplate.owner_user_id == current_user.id,
        ProgramTemplate.created_by_user_id == current_user.id,
    ]
    if client_ids:
        visibility_filters.append(ProgramTemplate.owner_user_id.in_(client_ids))

    assigned_template_ids = db.query(UserProgram.template_id).filter(
        UserProgram.user_id == current_user.id,
        UserProgram.template_id.is_not(None),
    )
    visibility_filters.append(ProgramTemplate.id.in_(assigned_template_ids))

    hidden_template_ids = db.query(HiddenProgramTemplate.template_id).filter(
        HiddenProgramTemplate.user_id == current_user.id
    )

    templates = (
        db.query(ProgramTemplate)
        .options(
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.exercise),
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions),
        )
        .filter(or_(*visibility_filters))
        .filter(ProgramTemplate.id.not_in(hidden_template_ids))
        .filter(ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG)
        .order_by(ProgramTemplate.id.desc())
        .all()
    )
    client_id_set = set(client_ids)
    assigned_id_set = {
        template_id
        for (template_id,) in db.query(UserProgram.template_id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.template_id.is_not(None),
        )
        .all()
        if template_id is not None
    }
    return [
        template
        for template in templates
        if (
            template.is_public
            or template.owner_user_id == current_user.id
            or (
                template.created_by_user_id == current_user.id
                and template.owner_user_id in ({None, current_user.id} | client_id_set)
            )
            or (current_user.is_coach and template.owner_user_id in client_id_set)
            or template.id in assigned_id_set
        )
    ]


def list_hidden_example_templates(db: Session, current_user: User) -> list[ProgramTemplate]:
    return (
        db.query(ProgramTemplate)
        .join(HiddenProgramTemplate, HiddenProgramTemplate.template_id == ProgramTemplate.id)
        .options(
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.exercise),
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions),
        )
        .filter(
            HiddenProgramTemplate.user_id == current_user.id,
            ProgramTemplate.is_public.is_(True),
            ProgramTemplate.owner_user_id.is_(None),
            ProgramTemplate.created_by_user_id.is_(None),
            ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG,
        )
        .order_by(HiddenProgramTemplate.hidden_at.desc())
        .all()
    )


def get_template_for_user(
    db: Session,
    current_user: User,
    template_id: int,
) -> ProgramTemplate:
    template = (
        db.query(ProgramTemplate)
        .options(
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.exercise),
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions),
        )
        .filter(
            ProgramTemplate.id == template_id,
            ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG,
        )
        .first()
    )
    if not template:
        raise ProgramError("Template not found")

    if _is_template_hidden(db, current_user, template.id):
        raise ProgramError("Template not found")

    if not _can_view_template(db, current_user, template):
        raise ProgramError("No permission to view template")

    return template


def clone_template_for_coach(
    db: Session,
    current_user: User,
    template_id: int,
) -> ProgramTemplate:
    if not current_user.is_coach:
        raise ProgramError("No permission to clone template")

    source = get_template_for_user(db, current_user, template_id)
    clone = ProgramTemplate(
        slug=f"custom-{uuid4().hex[:10]}",
        title=f"{source.title[:120]} (копия)",
        goal=source.goal,
        level=source.level,
        split_type=source.split_type,
        owner_user_id=current_user.id,
        created_by_user_id=current_user.id,
        is_public=False,
        default_duration_weeks=source.effective_duration_weeks,
        provenance_type=source.provenance_type or "CUSTOM",
        provenance={
            "cloned_from_template_id": source.id,
            "cloned_by_user_id": current_user.id,
            "source_provenance_type": source.provenance_type,
            "source_provenance": source.provenance,
        },
        program_metadata=source.program_metadata,
    )
    for source_day in source.days:
        day = ProgramTemplateDay(
            day_number=source_day.day_number,
            title=source_day.title,
        )
        clone.days.append(day)
        for source_exercise in source_day.exercises:
            exercise = ProgramTemplateExercise(
                exercise_id=source_exercise.exercise_id,
                sort_order=source_exercise.sort_order,
                prescribed_sets=source_exercise.prescribed_sets,
                prescribed_reps=source_exercise.prescribed_reps,
                prescribed_duration_minutes=source_exercise.prescribed_duration_minutes,
                rest_seconds=source_exercise.rest_seconds,
                notes=source_exercise.notes,
                superset_group=source_exercise.superset_group,
                superset_order=source_exercise.superset_order,
                group_id=source_exercise.group_id,
                group_kind=source_exercise.group_kind,
                group_order=source_exercise.group_order,
                prescription=source_exercise.prescription,
            )
            day.exercises.append(exercise)
            for source_week in source_exercise.weekly_prescriptions:
                exercise.weekly_prescriptions.append(
                    ProgramTemplateExerciseWeekPrescription(
                        exercise_id=source_week.exercise_id,
                        week_number=source_week.week_number,
                        prescribed_sets=source_week.prescribed_sets,
                        prescribed_reps=source_week.prescribed_reps,
                        prescribed_duration_minutes=source_week.prescribed_duration_minutes,
                        rest_seconds=source_week.rest_seconds,
                        prescription=source_week.prescription,
                    )
                )

    db.add(clone)
    db.flush()
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        action="coach.program_template_cloned",
        resource_type="program_template",
        resource_id=clone.id,
        details={"source_template_id": source.id},
    )
    db.commit()
    return get_template_for_user(db, current_user, clone.id)


def _update_periodized_template_preserving_structure(
    template: ProgramTemplate,
    payload: ProgramTemplateCreate,
    visible_by_effective_id: dict[int, Exercise],
) -> None:
    """Update editable fields without destroying imported weekly prescriptions."""
    existing_days = sorted(template.days, key=lambda item: item.day_number)
    if len(existing_days) != len(payload.days):
        raise ProgramError(
            "Периодизированный шаблон нельзя переструктурировать; измените его повторным импортом"
        )

    prepared: list[
        tuple[
            ProgramTemplateDay,
            ProgramTemplateDayCreate,
            list[
                tuple[
                    ProgramTemplateExercise,
                    ProgramTemplateExerciseCreate,
                    dict,
                    ExercisePrescription,
                    ProgramTemplateExerciseWeekPrescription,
                ]
            ],
        ]
    ] = []
    for existing_day, payload_day in zip(existing_days, payload.days, strict=True):
        existing_exercises = sorted(existing_day.exercises, key=lambda item: item.sort_order)
        if len(existing_exercises) != len(payload_day.exercises):
            raise ProgramError(
                "Периодизированный шаблон нельзя переструктурировать; измените его повторным импортом"
            )

        day_rows: list[
            tuple[
                ProgramTemplateExercise,
                ProgramTemplateExerciseCreate,
                dict,
                ExercisePrescription,
                ProgramTemplateExerciseWeekPrescription,
            ]
        ] = []
        for existing_exercise, payload_exercise in zip(
            existing_exercises,
            payload_day.exercises,
            strict=True,
        ):
            if existing_exercise.exercise_id != payload_exercise.exercise_id:
                raise ProgramError(
                    "Периодизированный шаблон нельзя переструктурировать; измените его повторным импортом"
                )
            exercise = visible_by_effective_id.get(payload_exercise.exercise_id)
            if exercise is None:
                raise ProgramError("Exercise is not available for current user")
            weekly_by_number = {
                item.week_number: item for item in existing_exercise.weekly_prescriptions
            }
            cycle = (template.program_metadata or {}).get("week_cycle")
            source_weeks = cycle["length_weeks"] if cycle else template.effective_duration_weeks
            if set(weekly_by_number) != set(range(1, source_weeks + 1)):
                raise ProgramError(
                    "Периодизированный шаблон содержит неполную недельную схему; измените его повторным импортом"
                )
            for weekly in weekly_by_number.values():
                if visible_by_effective_id.get(weekly.exercise_id) is None:
                    raise ProgramError("Exercise is not available for current user")
            base_weekly = weekly_by_number[1]
            structured_plan, prescription = _input_prescription(
                exercise,
                prescription=payload_exercise.prescription,
                prescribed_sets=payload_exercise.prescribed_sets,
                prescribed_reps=payload_exercise.prescribed_reps,
                prescribed_duration_minutes=payload_exercise.prescribed_duration_minutes,
                rest_seconds=payload_exercise.rest_seconds,
            )
            day_rows.append(
                (existing_exercise, payload_exercise, structured_plan, prescription, base_weekly)
            )
        prepared.append((existing_day, payload_day, day_rows))

    for existing_day, payload_day, day_rows in prepared:
        existing_day.title = payload_day.title
        for (
            existing_exercise,
            payload_exercise,
            structured_plan,
            prescription,
            base_weekly,
        ) in day_rows:
            existing_exercise.prescribed_sets = prescription.prescribed_sets
            existing_exercise.prescribed_reps = prescription.prescribed_reps
            existing_exercise.prescribed_duration_minutes = prescription.prescribed_duration_minutes
            existing_exercise.rest_seconds = prescription.rest_seconds
            existing_exercise.notes = payload_exercise.notes
            existing_exercise.superset_group = payload_exercise.superset_group
            existing_exercise.superset_order = payload_exercise.superset_order
            (
                existing_exercise.group_id,
                existing_exercise.group_kind,
                existing_exercise.group_order,
            ) = _group_projection(payload_exercise)
            existing_exercise.prescription = (
                structured_plan if payload_exercise.prescription is not None else None
            )
            if payload_exercise.weekly_prescriptions:
                existing_by_week = {
                    item.week_number: item for item in existing_exercise.weekly_prescriptions
                }
                desired = {item.week_number for item in payload_exercise.weekly_prescriptions}
                for old_weekly in list(existing_exercise.weekly_prescriptions):
                    if old_weekly.week_number not in desired:
                        existing_exercise.weekly_prescriptions.remove(old_weekly)
                for weekly_input in payload_exercise.weekly_prescriptions:
                    weekly_exercise = visible_by_effective_id.get(weekly_input.exercise_id)
                    if weekly_exercise is None:
                        raise ProgramError("Weekly exercise is not available for program owner")
                    weekly_plan, weekly_projection = _input_prescription(
                        weekly_exercise,
                        prescription=weekly_input.prescription,
                        prescribed_sets=weekly_input.prescribed_sets,
                        prescribed_reps=weekly_input.prescribed_reps,
                        prescribed_duration_minutes=weekly_input.prescribed_duration_minutes,
                        rest_seconds=weekly_input.rest_seconds,
                    )
                    saved = existing_by_week.get(weekly_input.week_number)
                    if saved is None:
                        saved = ProgramTemplateExerciseWeekPrescription(
                            week_number=weekly_input.week_number
                        )
                        existing_exercise.weekly_prescriptions.append(saved)
                    saved.exercise_id = weekly_input.exercise_id
                    saved.prescribed_sets = weekly_projection.prescribed_sets
                    saved.prescribed_reps = weekly_projection.prescribed_reps
                    saved.prescribed_duration_minutes = (
                        weekly_projection.prescribed_duration_minutes
                    )
                    saved.rest_seconds = weekly_projection.rest_seconds
                    saved.prescription = (
                        weekly_plan if weekly_input.prescription is not None else None
                    )
            else:
                base_weekly.exercise_id = payload_exercise.exercise_id
                base_weekly.prescribed_sets = prescription.prescribed_sets
                base_weekly.prescribed_reps = prescription.prescribed_reps
                base_weekly.prescribed_duration_minutes = prescription.prescribed_duration_minutes
                base_weekly.rest_seconds = prescription.rest_seconds
                base_weekly.prescription = (
                    structured_plan if payload_exercise.prescription is not None else None
                )


def update_template_for_user(
    db: Session,
    current_user: User,
    template_id: int,
    payload: ProgramTemplateCreate,
) -> tuple[ProgramTemplate, dict[str, object]]:
    template = (
        db.query(ProgramTemplate)
        .options(
            selectinload(ProgramTemplate.days)
            .selectinload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions),
        )
        .filter(
            ProgramTemplate.id == template_id,
            ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG,
        )
        .with_for_update()
        .first()
    )
    if not template:
        raise ProgramError("Template not found")

    if not _can_manage_template(db, current_user, template):
        raise ProgramError("No permission to edit template")

    validate_program_payload(
        payload,
        require_coach_target=template.owner_user_id is None and payload.mode == "coach",
    )

    target_user = _template_owner(db, template) or current_user
    if not template.is_public:
        if payload.mode == "coach" and payload.target_telegram_user_id:
            target_user = _resolve_manageable_user(
                db,
                current_user,
                payload.target_telegram_user_id,
            )
        elif payload.mode == "self" and template.owner_user_id in (None, current_user.id):
            target_user = current_user
    visible_by_effective_id = {
        _effective_exercise_id(ex): ex for ex in _load_visible_exercise_rows(db, target_user)
    }
    expected_revision_number = payload.expected_revision_number
    active_program = (
        db.query(UserProgram)
        .filter(
            UserProgram.user_id == target_user.id,
            UserProgram.template_id == template.id,
            UserProgram.is_active.is_(True),
            UserProgram.status.in_({"scheduled", "active"}),
        )
        .with_for_update()
        .first()
    )
    if active_program is not None:
        if expected_revision_number is None:
            raise ProgramError("Active program revision is required")
        if active_program.current_revision_number != expected_revision_number:
            raise ProgramError("Program revision conflict")
        requested_cycle = payload.week_cycle.model_dump() if payload.week_cycle else None
        if "week_cycle" in payload.model_fields_set and requested_cycle != (
            template.program_metadata or {}
        ).get("week_cycle"):
            raise ProgramError("Измените цикл назначенной программы через будущую ревизию")

    is_periodized = (
        template.effective_duration_weeks > 1
        and not (template.program_metadata or {}).get("week_cycle")
    ) or any(exercise.weekly_prescriptions for day in template.days for exercise in day.exercises)
    if (
        payload.week_cycle is not None
        and any(
            exercise.weekly_prescriptions
            and len(exercise.weekly_prescriptions) != payload.week_cycle.length_weeks
            for day in template.days
            for exercise in day.exercises
        )
        and not all(ex.weekly_prescriptions for day in payload.days for ex in day.exercises)
    ):
        raise ProgramError("Длина цикла должна соответствовать сохранённой недельной схеме")
    if is_periodized:
        _update_periodized_template_preserving_structure(
            template,
            payload,
            visible_by_effective_id,
        )
    else:
        old_day_ids = [
            day_id
            for (day_id,) in db.query(ProgramTemplateDay.id)
            .filter(ProgramTemplateDay.program_id == template.id)
            .all()
        ]

        if old_day_ids:
            db.query(ProgramTemplateExercise).filter(
                ProgramTemplateExercise.day_id.in_(old_day_ids)
            ).delete(synchronize_session=False)
            db.query(ProgramTemplateDay).filter(ProgramTemplateDay.id.in_(old_day_ids)).delete(
                synchronize_session=False
            )
            db.flush()

        for index, day in enumerate(payload.days, start=1):
            day_row = ProgramTemplateDay(
                program_id=template.id,
                day_number=index,
                title=day.title,
            )
            db.add(day_row)
            db.flush()

            for sort_order, ex in enumerate(day.exercises, start=1):
                exercise = visible_by_effective_id.get(ex.exercise_id)
                if exercise is None:
                    raise ProgramError("Exercise is not available for current user")
                structured_prescription, prescription = _input_prescription(
                    exercise,
                    prescription=ex.prescription,
                    prescribed_sets=ex.prescribed_sets,
                    prescribed_reps=ex.prescribed_reps,
                    prescribed_duration_minutes=ex.prescribed_duration_minutes,
                    rest_seconds=ex.rest_seconds,
                )

                template_exercise = ProgramTemplateExercise(
                    day_id=day_row.id,
                    exercise_id=ex.exercise_id,
                    sort_order=sort_order,
                    prescribed_sets=prescription.prescribed_sets,
                    prescribed_reps=prescription.prescribed_reps,
                    prescribed_duration_minutes=prescription.prescribed_duration_minutes,
                    rest_seconds=prescription.rest_seconds,
                    notes=ex.notes,
                    superset_group=ex.superset_group,
                    superset_order=ex.superset_order,
                    group_id=_group_projection(ex)[0],
                    group_kind=_group_projection(ex)[1],
                    group_order=_group_projection(ex)[2],
                    prescription=(structured_prescription if ex.prescription is not None else None),
                )
                db.add(template_exercise)
                _add_weekly_prescriptions(template_exercise, ex, visible_by_effective_id)

    template.title = payload.title
    template.goal = payload.goal
    template.level = payload.level
    if "week_cycle" in payload.model_fields_set:
        metadata = dict(template.program_metadata or {})
        previous_cycle = metadata.get("week_cycle")
        if payload.week_cycle is None:
            metadata.pop("week_cycle", None)
            if previous_cycle:
                template.default_duration_weeks = (
                    previous_cycle["length_weeks"] if is_periodized else 1
                )
        else:
            metadata["week_cycle"] = payload.week_cycle.model_dump()
            template.default_duration_weeks = payload.duration_weeks
        template.program_metadata = metadata or None
    if not template.is_public and payload.mode == "coach" and payload.target_telegram_user_id:
        template.owner_user_id = target_user.id
    elif (
        not template.is_public
        and payload.mode == "self"
        and template.owner_user_id
        in (
            None,
            current_user.id,
        )
    ):
        template.owner_user_id = current_user.id

    notification_users = {
        user.id: user
        for user in db.query(User)
        .join(UserProgram, UserProgram.user_id == User.id)
        .filter(
            UserProgram.template_id == template.id,
            UserProgram.assigned_by_user_id == current_user.id,
            UserProgram.is_active.is_(True),
            User.id != current_user.id,
        )
        .all()
    }
    if target_user.id != current_user.id:
        notification_users[target_user.id] = target_user
    for user in notification_users.values():
        queue_notification(
            db,
            user,
            category="trainer_program_update",
            title="Программа тренировок изменена",
            body=(
                f"Тренер обновил программу «{template.title}». "
                "Откройте раздел «Программы», чтобы посмотреть изменения."
            ),
            action_url="/app?section=programs",
        )

    db.flush()
    apply_result: dict[str, object] = {
        "assigned_program_updated": False,
        "future_workouts_updated": 0,
        "assigned_program_revision_number": None,
    }
    if active_program is not None:
        assert expected_revision_number is not None
        _program, workouts_updated, revision_number = apply_imported_template_revision(
            db,
            current_user,
            active_program.id,
            template,
            expected_revision_number=expected_revision_number,
            import_id=f"template-update:{template.id}:{expected_revision_number}",
            reason="Редактирование назначенной программы",
            allow_structure_changes=True,
            schedule_weekdays=payload.schedule_weekdays,
            send_notification=False,
            operation="template_update",
        )
        apply_result = {
            "assigned_program_updated": True,
            "future_workouts_updated": workouts_updated,
            "assigned_program_revision_number": revision_number,
        }

    db.commit()
    return get_template_for_user(db, current_user, template.id), apply_result


def replace_template_exercise_for_user(
    db: Session,
    current_user: User,
    template_id: int,
    template_exercise_id: int,
    replacement_exercise_id: int,
    reason: str | None = None,
) -> ProgramTemplate:
    template = (
        db.query(ProgramTemplate)
        .options(
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions),
        )
        .filter(
            ProgramTemplate.id == template_id,
            ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG,
        )
        .first()
    )
    if template is None:
        raise ProgramError("Template not found")
    if not _can_manage_template(db, current_user, template):
        raise ProgramError("No permission to edit template")

    target = next(
        (
            exercise
            for day in template.days
            for exercise in day.exercises
            if exercise.id == template_exercise_id
        ),
        None,
    )
    if target is None:
        raise ProgramError("Template exercise not found")
    owner = _template_owner(db, template) or current_user
    visible = get_visible_exercise_display_map(db, owner)
    replacement = visible.get(replacement_exercise_id)
    if replacement is None:
        raise ProgramError("Exercise is not available for template owner")
    if exercise_metric_type(target.exercise) != exercise_metric_type(replacement):
        raise ProgramError("Replacement must preserve the exercise metric type")
    original_exercise_id = target.exercise_id

    def preserve_plan(row, exercise: Exercise) -> None:
        if row.prescription is None:
            return
        plan, _projection = _input_prescription(
            exercise,
            prescription=row.prescription,
            prescribed_sets=row.prescribed_sets,
            prescribed_reps=row.prescribed_reps,
            prescribed_duration_minutes=row.prescribed_duration_minutes,
            rest_seconds=row.rest_seconds,
        )
        row.prescription = plan

    target.exercise_id = replacement_exercise_id
    preserve_plan(target, replacement)
    for weekly in target.weekly_prescriptions:
        weekly.exercise_id = replacement_exercise_id
        if weekly.prescription is not None:
            plan, _projection = _input_prescription(
                replacement,
                prescription=weekly.prescription,
                prescribed_sets=weekly.prescribed_sets,
                prescribed_reps=weekly.prescribed_reps,
                prescribed_duration_minutes=weekly.prescribed_duration_minutes,
                rest_seconds=weekly.rest_seconds,
            )
            weekly.prescription = plan

    record_audit_event(
        db,
        actor_user_id=current_user.id,
        target_user_id=template.owner_user_id or current_user.id,
        action="program.template_exercise_replaced",
        resource_type="program_template",
        resource_id=template.id,
        details={
            "template_exercise_id": template_exercise_id,
            "from_exercise_id": original_exercise_id,
            "to_exercise_id": replacement_exercise_id,
            "reason": reason.strip() if reason and reason.strip() else None,
        },
    )
    db.commit()
    return get_template_for_user(db, current_user, template.id)


def coach_program_status(coach_id: int):
    # Match the assignment lock's is_active predicate. Only disclose this coach's
    # own assignments or a self-assignment, never a previous coach or template.
    return case(
        (UserProgram.id.is_(None), "none"),
        (UserProgram.status.not_in(("scheduled", "active")), "unavailable"),
        (UserProgram.assigned_by_user_id == UserProgram.user_id, "personal"),
        (UserProgram.assigned_by_user_id == coach_id, "coach"),
        else_="unavailable",
    )


def list_clients(
    db: Session,
    coach: User,
    *,
    include_preferences_context: bool = False,
) -> list[dict]:
    clients = (
        db.query(
            User,
            CoachClient.private_name,
            CoachClient.operational_status,
            CoachClient.labels,
            CoachClient.nutrition_access,
            coach_program_status(coach.id).label("program_status"),
        )
        .join(CoachClient, CoachClient.client_user_id == User.id)
        .outerjoin(
            UserProgram,
            and_(UserProgram.user_id == User.id, UserProgram.is_active.is_(True)),
        )
        .options(joinedload(User.profile))
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.status == "active",
            User.is_active.is_(True),
        )
        .order_by(User.id.desc())
        .all()
    )
    invites = (
        db.query(CoachClientInvite)
        .filter(
            CoachClientInvite.coach_user_id == coach.id,
            CoachClientInvite.status == "pending",
            or_(
                CoachClientInvite.expires_at.is_(None),
                CoachClientInvite.expires_at >= now_msk_naive(),
            ),
        )
        .order_by(CoachClientInvite.id.desc())
        .all()
    )

    client_users = [row.User for row in clients]
    users_by_id = {user.id: user for user in client_users}
    nutrition_user_ids = [row.User.id for row in clients if row.nutrition_access is not False]
    # One extra query for all clients, never one query per client.
    # Keep each client's local-day cutoff, but group clients sharing that date
    # so the SQL predicate count does not grow with the client list.
    latest_weight_by_user: dict[int, float] = {}
    if client_users:
        client_ids_by_local_day: dict[date, list[int]] = {}
        for user in client_users:
            client_ids_by_local_day.setdefault(today_for_user(user), []).append(user.id)

        ranked = (
            db.query(
                BodyMeasurement.user_id.label("user_id"),
                BodyMeasurement.weight_kg.label("weight_kg"),
                func.row_number()
                .over(
                    partition_by=BodyMeasurement.user_id,
                    order_by=(BodyMeasurement.measured_on.desc(), BodyMeasurement.id.desc()),
                )
                .label("rank"),
            )
            .filter(
                BodyMeasurement.weight_kg.is_not(None),
                or_(
                    *[
                        and_(
                            BodyMeasurement.user_id.in_(client_ids),
                            BodyMeasurement.measured_on <= local_day,
                        )
                        for local_day, client_ids in client_ids_by_local_day.items()
                    ]
                ),
            )
            .subquery()
        )
        latest_weight_by_user = dict(
            db.query(ranked.c.user_id, ranked.c.weight_kg).filter(ranked.c.rank == 1).all()
        )
    assigner_user = aliased(User)
    assigner_profile = aliased(UserProfile)
    nutrition_rows = (
        db.query(NutritionTarget, assigner_user)
        .outerjoin(assigner_user, assigner_user.id == NutritionTarget.assigned_by_user_id)
        .outerjoin(assigner_profile, assigner_profile.user_id == assigner_user.id)
        .options(
            contains_eager(assigner_user.profile, alias=assigner_profile).noload(
                UserProfile.body_priority_links
            )
        )
        .filter(
            NutritionTarget.user_id.in_(nutrition_user_ids),
            NutritionTarget.effective_to.is_(None),
        )
        .all()
        if nutrition_user_ids
        else []
    )
    nutrition_by_user_id = {
        target.user_id: build_nutrition_target_response_from_users(
            target,
            users_by_id[target.user_id],
            assigned_by,
        )
        for target, assigned_by in nutrition_rows
    }

    return [
        _client_entry_from_user(
            db,
            user,
            private_name,
            nutrition_by_user_id.get(user.id),
            include_preferences_context=include_preferences_context,
            operational_status=operational_status,
            labels=labels,
            latest_weight_kg=latest_weight_by_user.get(user.id),
        )
        | {"program_status": status}
        for user, private_name, operational_status, labels, _access, status in clients
    ] + [_client_entry_from_invite(invite) for invite in invites]


def list_coach_assigned_programs(db: Session, coach: User) -> list[dict]:
    """Return programs this coach assigned to clients they currently manage."""
    rows = (
        db.query(UserProgram, User, CoachClient.private_name)
        .join(User, User.id == UserProgram.user_id)
        .join(
            CoachClient,
            CoachClient.client_user_id == UserProgram.user_id,
        )
        .options(
            joinedload(UserProgram.template),
            joinedload(UserProgram.workouts),
            joinedload(User.profile),
        )
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.status == "active",
            User.is_active.is_(True),
            UserProgram.assigned_by_user_id == coach.id,
        )
        .order_by(UserProgram.assigned_at.desc(), UserProgram.id.desc())
        .all()
    )

    from fitminiapp_api.services.schedule_modes import (
        calendar_active_on,
        calendar_segments,
        mode_changes,
    )

    changes_by_program = mode_changes(db, {program.id for program, _client, _name in rows})
    result: list[dict] = []
    for program, client, private_name in rows:
        changes = changes_by_program.get(program.id, [])
        workouts = [
            workout
            for workout in program.workouts
            if workout.status != "planned"
            or (
                program.schedule_mode == "calendar"
                and calendar_active_on(changes, workout.scheduled_date)
            )
        ]
        is_cycle = any(row.source_cycle_week is not None for row in program.workouts)
        today = today_for_user(client)
        if is_cycle and program.is_active and program.status in {"active", "scheduled"}:
            from fitminiapp_api.services.program_versioning import materialize_cycle_read_window

            if materialize_cycle_read_window(db, [program.id], today, today + timedelta(days=27)):
                db.expire(program, ["workouts"])
                workouts = [
                    workout
                    for workout in program.workouts
                    if workout.status != "planned"
                    or (
                        program.schedule_mode == "calendar"
                        and calendar_active_on(changes, workout.scheduled_date)
                    )
                ]
        completed = sum(workout.status == "completed" for workout in workouts)
        planned = sum(workout.status == "planned" for workout in workouts)
        total = len(workouts)
        if is_cycle and changes:
            from fitminiapp_api.services.program_versioning import cycle_workout_count

            end = program.start_date + timedelta(days=program.duration_weeks * 7 - 1)
            segments = calendar_segments(changes, program.start_date, end)
            total = sum(
                cycle_workout_count(db, program, start=start, end=stop) for start, stop in segments
            )
            total += sum(
                row.rotation_epoch is not None and row.status != "cancelled" for row in workouts
            )
            if program.schedule_mode == "calendar" and program.status in {
                "active",
                "scheduled",
                "paused",
            }:
                planned += sum(
                    cycle_workout_count(db, program, start=start, end=stop, missing_only=True)
                    for start, stop in segments
                )
        elif is_cycle:
            from fitminiapp_api.services.program_versioning import cycle_workout_count

            total = cycle_workout_count(db, program)
            if program.status in {"active", "scheduled", "paused"}:
                planned += cycle_workout_count(db, program, missing_only=True)
        upcoming_dates = [
            workout.scheduled_date
            for workout in workouts
            if program.is_active
            and program.schedule_mode == "calendar"
            and workout.status in {"planned", "in_progress"}
            and workout.scheduled_date >= today
            and (workout.status != "planned" or calendar_active_on(changes, workout.scheduled_date))
        ]
        template = program.template
        result.append(
            {
                "id": program.id,
                "client_id": client.id,
                "client_telegram_user_id": client.telegram_user_id,
                "client_username": client.username,
                "client_full_name": private_name,
                "template_id": program.template_id,
                "title": template.title if template else "Архивная программа",
                "goal": template.goal if template else None,
                "level": template.level if template else None,
                "assigned_at": program.assigned_at,
                "is_active": program.is_active,
                "status": program.status,
                "start_date": program.start_date,
                "duration_weeks": program.duration_weeks,
                "schedule_weekdays": program.schedule_weekdays,
                "completed_at": program.completed_at,
                "workouts_total": total,
                "workouts_completed": completed,
                "workouts_planned": planned,
                "next_workout_date": min(upcoming_dates) if upcoming_dates else None,
                "current_revision_number": program.current_revision_number,
            }
        )
    return result


def assign_template_to_self(
    db: Session,
    current_user: User,
    template_id: int,
    start_date: date | None = None,
    duration_weeks: int = 1,
    schedule_weekdays: list[int] | None = None,
    replace_active: bool = False,
    *,
    commit: bool = True,
    public_handoff: bool = False,
) -> tuple[UserProgram, int]:
    template = (
        db.query(ProgramTemplate)
        .options(
            joinedload(ProgramTemplate.days)
            .joinedload(ProgramTemplateDay.exercises)
            .joinedload(ProgramTemplateExercise.weekly_prescriptions)
        )
        .filter(
            ProgramTemplate.id == template_id,
            ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG,
        )
        .first()
    )
    if not template:
        raise ProgramError("Template not found")

    if _is_template_hidden(db, current_user, template.id):
        raise ProgramError("Template not found")

    can_use = (
        template.is_public
        or template.owner_user_id == current_user.id
        or (
            template.created_by_user_id == current_user.id
            and template.owner_user_id in (None, current_user.id)
        )
        or db.query(UserProgram.id)
        .filter(
            UserProgram.user_id == current_user.id,
            UserProgram.template_id == template.id,
        )
        .first()
        is not None
    )
    if not can_use:
        raise ProgramError("No permission to use template")

    if public_handoff:
        if template.slug != PUBLIC_PROGRAM_TEMPLATE_SLUG or not template.is_public:
            raise ProgramError("Template not found")
        db.query(User.id).filter(User.id == current_user.id).with_for_update().one()
        active = (
            db.query(UserProgram)
            .filter(
                UserProgram.user_id == current_user.id,
                UserProgram.template_id == template.id,
                UserProgram.is_active.is_(True),
            )
            .one_or_none()
        )
        if active is not None:
            if commit:
                db.commit()
            return active, 0

    program, created = assign_template_to_user(
        db,
        template,
        current_user,
        current_user,
        start_date=start_date,
        duration_weeks=duration_weeks,
        schedule_weekdays=schedule_weekdays,
        replace_active=replace_active,
    )
    if commit:
        db.commit()
        db.refresh(program)
    return program, created


def delete_assigned_program_for_user(
    db: Session,
    current_user: User,
    program_id: int,
) -> None:
    # Serialise deletion with assignment for this user. The program lock then
    # serialises the operation with workout start/finish mutations.
    db.query(User).filter(User.id == current_user.id).with_for_update().one()
    program = (
        db.query(UserProgram)
        .filter(
            UserProgram.id == program_id,
            UserProgram.user_id == current_user.id,
            UserProgram.is_active.is_(True),
        )
        .populate_existing()
        .with_for_update()
        .first()
    )
    if program is None:
        raise ProgramError("Assigned program not found")

    _archive_active_program(
        db,
        program,
        actor=current_user,
        changed_fields={"removed_by_user": True, "cancelled_future_workouts": True},
        reason="Программа удалена пользователем",
        in_progress_error="Cannot delete a program while a workout is in progress",
    )
    db.commit()


def delete_template_cascade(db: Session, template: ProgramTemplate) -> None:
    # Назначения уже содержат snapshot тренировок. Отвязываем их от шаблона,
    # чтобы удаление шаблона/тренера не уничтожало историю других пользователей.
    db.query(UserProgram).filter(UserProgram.template_id == template.id).update(
        {"template_id": None},
        synchronize_session=False,
    )
    db.query(HiddenProgramTemplate).filter(HiddenProgramTemplate.template_id == template.id).delete(
        synchronize_session=False
    )

    days = db.query(ProgramTemplateDay).filter(ProgramTemplateDay.program_id == template.id).all()
    day_ids = [item.id for item in days]

    if day_ids:
        db.query(ProgramTemplateExerciseWeekPrescription).filter(
            ProgramTemplateExerciseWeekPrescription.template_exercise_id.in_(
                db.query(ProgramTemplateExercise.id).filter(
                    ProgramTemplateExercise.day_id.in_(day_ids)
                )
            )
        ).delete(synchronize_session=False)
        db.query(ProgramTemplateExercise).filter(
            ProgramTemplateExercise.day_id.in_(day_ids)
        ).delete(synchronize_session=False)

        db.query(ProgramTemplateDay).filter(ProgramTemplateDay.id.in_(day_ids)).delete(
            synchronize_session=False
        )

    db.delete(template)


def delete_template_for_user(
    db: Session,
    current_user: User,
    template_id: int,
) -> None:
    template = (
        db.query(ProgramTemplate)
        .filter(
            ProgramTemplate.id == template_id,
            ProgramTemplate.slug != LEGACY_DEMO_TEMPLATE_SLUG,
        )
        .first()
    )
    if not template:
        raise ProgramError("Template not found")

    if _is_example_template(template):
        if not _can_view_template(db, current_user, template):
            raise ProgramError("No permission to delete template")
        if not _is_template_hidden(db, current_user, template.id):
            db.add(HiddenProgramTemplate(user_id=current_user.id, template_id=template.id))
        db.commit()
        return

    if not _can_manage_template(db, current_user, template):
        raise ProgramError("No permission to delete template")

    delete_template_cascade(db, template)
    db.commit()


def restore_example_template_for_user(
    db: Session,
    current_user: User,
    template_id: int,
) -> None:
    hidden = (
        db.query(HiddenProgramTemplate)
        .join(ProgramTemplate, ProgramTemplate.id == HiddenProgramTemplate.template_id)
        .filter(
            HiddenProgramTemplate.user_id == current_user.id,
            HiddenProgramTemplate.template_id == template_id,
            ProgramTemplate.is_public.is_(True),
            ProgramTemplate.owner_user_id.is_(None),
            ProgramTemplate.created_by_user_id.is_(None),
        )
        .first()
    )
    if not hidden:
        raise ProgramError("Hidden template not found")
    db.delete(hidden)
    db.commit()


def _is_example_template(template: ProgramTemplate) -> bool:
    return bool(
        template.is_public
        and template.owner_user_id is None
        and template.created_by_user_id is None
    )


def _is_template_hidden(
    db: Session,
    current_user: User,
    template_id: int,
) -> bool:
    return (
        db.query(HiddenProgramTemplate.id)
        .filter(
            HiddenProgramTemplate.user_id == current_user.id,
            HiddenProgramTemplate.template_id == template_id,
        )
        .first()
        is not None
    )
