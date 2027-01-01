from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, date, timedelta
from typing import cast

from sqlalchemy.orm import Session, joinedload, selectinload

from fitminiapp_api.core.timezone import now_msk_naive, today_for_user
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_crm import CoachBusinessSession, CoachTask
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback, CoachCheckInReview
from fitminiapp_api.models.program import UserProgram
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.schemas.coach_crm import CoachTaskResponse
from fitminiapp_api.schemas.coach_review_workspace import (
    CoachReviewActionState,
    CoachReviewChange,
    CoachReviewCheckInSnapshot,
    CoachReviewMeasurementFacts,
    CoachReviewNutritionFacts,
    CoachReviewPrivateNote,
    CoachReviewProgram,
    CoachReviewProgressionFacts,
    CoachReviewTrainingFacts,
    CoachReviewWorkspaceResponse,
)
from fitminiapp_api.services.coach_crm import current_relationship
from fitminiapp_api.services.coach_reviews import (
    CoachReviewError,
    current_weekly_record,
    published_feedback,
)

_PRIVATE_NOTE_LOOKBACK = timedelta(days=180)


def _number(value: object, *, integer: bool = False) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(value) if integer else float(value)


def _mapping(value: object) -> dict[str, object]:
    return value if isinstance(value, dict) else {}


def _date_value(value: object) -> date | None:
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value)
        except ValueError:
            return None
    return None


def _client_name(client: User) -> str:
    profile = client.profile
    return (
        profile.full_name.strip()
        if profile and profile.full_name and profile.full_name.strip()
        else client.username or f"Клиент #{client.id}"
    )


def _task_response(task: CoachTask, client_name: str) -> CoachTaskResponse:
    from zoneinfo import ZoneInfo

    return CoachTaskResponse(
        id=task.id,
        client_id=task.client_user_id,
        client_name=client_name,
        title=task.title,
        due_at=task.due_at_utc.replace(tzinfo=UTC).astimezone(ZoneInfo(task.timezone)),
        due_at_utc=task.due_at_utc.replace(tzinfo=UTC),
        timezone=task.timezone,
        kind=cast(object, task.kind),
        source_kind=cast(object, task.source_kind),
        source_id=task.source_id,
        reason=task.reason,
        state=cast(object, task.state),
        completed_at=task.completed_at,
        created_at=task.created_at,
        updated_at=task.updated_at,
    )


def _count(value: object) -> int | None:
    return value if type(value) is int and value >= 0 else None


def _training_facts(check_in: WeeklyCheckIn | None) -> CoachReviewTrainingFacts:
    if check_in is None:
        return CoachReviewTrainingFacts()
    summary = _mapping(check_in.summary)
    training = _mapping(summary.get("training"))
    adherence = _mapping(training.get("adherence"))
    progression = _mapping(summary.get("progression"))
    facts = _mapping(summary.get("weekly_facts"))
    return CoachReviewTrainingFacts(
        performed_sets=_count(facts.get("performed_sets")),
        planned_sets=_count(facts.get("planned_sets")),
        warmup_sets=_count(facts.get("warmup_sets")),
        additional_sets=_count(facts.get("additional_sets")),
        planned_workouts=_number(training.get("planned_workouts"), integer=True),
        completed_workouts=_number(training.get("completed_workouts"), integer=True),
        adherence_percent=_number(adherence.get("percent")),
        volume_kg=_number(progression.get("training_volume_kg")),
        training_load=check_in.training_load,
        recovery=check_in.recovery,
        adherence_difficulty=check_in.adherence_difficulty,
    )


def _progression_facts(check_in: WeeklyCheckIn | None) -> CoachReviewProgressionFacts:
    if check_in is None:
        return CoachReviewProgressionFacts()
    progression = _mapping(_mapping(check_in.summary).get("progression"))
    return CoachReviewProgressionFacts(
        training_volume_kg=_number(progression.get("training_volume_kg")),
        new_personal_records=_number(progression.get("new_personal_records"), integer=True),
    )


def _nutrition_facts(
    check_in: WeeklyCheckIn | None, *, explicit: bool
) -> CoachReviewNutritionFacts:
    if check_in is None:
        return CoachReviewNutritionFacts()
    nutrition = _mapping(_mapping(check_in.summary).get("nutrition"))
    missing = nutrition.get("missing_weekdays")
    observed = nutrition.get("observed_days")
    if (
        type(observed) is not int
        or not 0 <= observed <= 7
        or not isinstance(missing, list)
        or not all(type(day) is int and 0 <= day < 7 for day in missing)
        or len(set(missing)) != len(missing)
        or len(missing) + observed > 7
        or len(missing) != nutrition.get("unlogged_days")
    ):
        missing = None
        observed = None
    facts = _mapping(_mapping(check_in.summary).get("weekly_facts")) if explicit else {}
    eligible = _count(facts.get("eligible_days"))
    if eligible is None or not 1 <= eligible <= 7:
        eligible = None
    samples = _mapping(facts.get("sample_days"))
    days = {
        metric: count
        for metric in ("calories", "protein_g", "fat_g", "carbs_g")
        if (count := _count(samples.get(metric))) is not None and count <= (eligible or 7)
    }
    return CoachReviewNutritionFacts(
        eligible_days=eligible,
        sample_days=days or None,
        missing_weekdays=missing,
        observed_days=observed,
        logged_days=_number(nutrition.get("logged_days"), integer=True),
        complete_days=_number(nutrition.get("complete_days"), integer=True),
        average_calories=_number(nutrition.get("average_calories")),
        target_calories=_number(nutrition.get("target_calories"), integer=True),
        average_protein_g=_number(nutrition.get("average_protein_g")),
        target_protein_g=_number(nutrition.get("target_protein_g"), integer=True),
    )


def _measurement_facts(check_in: WeeklyCheckIn | None) -> CoachReviewMeasurementFacts:
    if check_in is None:
        return CoachReviewMeasurementFacts()
    summary = _mapping(check_in.summary)
    weight = _mapping(summary.get("weight_trend"))
    anthropometry = summary.get("anthropometry_trends")
    waist = next(
        (
            _mapping(item)
            for item in (anthropometry if isinstance(anthropometry, list) else [])
            if isinstance(item, dict) and item.get("metric") == "waist_cm"
        ),
        {},
    )
    return CoachReviewMeasurementFacts(
        weight_kg=_number(weight.get("latest_value")),
        weight_change_kg=_number(weight.get("change")),
        waist_cm=_number(waist.get("latest_value")),
        latest_measured_on=_date_value(weight.get("latest_measured_on")),
    )


def _snapshot(
    check_in: WeeklyCheckIn | None, *, nutrition_visible: bool, explicit: bool
) -> CoachReviewCheckInSnapshot | None:
    if check_in is None:
        return None
    return CoachReviewCheckInSnapshot(
        id=check_in.id,
        week_start=check_in.week_start,
        week_end=check_in.week_end,
        period_start=_date_value(_mapping(check_in.summary).get("period_start")),
        period_end=_date_value(_mapping(check_in.summary).get("period_end")),
        submitted_on=check_in.submitted_on,
        status=cast(object, check_in.status),
        training=_training_facts(check_in),
        progression=_progression_facts(check_in),
        nutrition=_nutrition_facts(check_in, explicit=explicit)
        if nutrition_visible
        else CoachReviewNutritionFacts(),
        measurements=_measurement_facts(check_in),
    )


def _state(current: CoachReviewCheckInSnapshot | None) -> str:
    if current is None:
        return "no_data"
    sections = (current.training, current.progression, current.nutrition, current.measurements)
    populated = sum(
        any(value is not None for value in section.model_dump().values()) for section in sections
    )
    return "available" if populated == len(sections) else "partial"


def _changes(
    previous: CoachReviewCheckInSnapshot | None,
    current: CoachReviewCheckInSnapshot | None,
) -> list[CoachReviewChange]:
    if previous is None or current is None:
        return []
    changes: list[CoachReviewChange] = []
    comparisons = (
        (
            "training",
            "completed_workouts",
            "Завершённые тренировки",
            previous.training.completed_workouts,
            current.training.completed_workouts,
        ),
        (
            "training",
            "adherence_percent",
            "Соблюдение плана",
            previous.training.adherence_percent,
            current.training.adherence_percent,
        ),
        (
            "progression",
            "training_volume_kg",
            "Объём тренинга",
            previous.progression.training_volume_kg,
            current.progression.training_volume_kg,
        ),
        (
            "progression",
            "new_personal_records",
            "Новые личные рекорды",
            previous.progression.new_personal_records,
            current.progression.new_personal_records,
        ),
        (
            "nutrition",
            "logged_days",
            "Дни с дневником питания",
            previous.nutrition.logged_days,
            current.nutrition.logged_days,
        ),
        (
            "nutrition",
            "average_calories",
            "Средняя калорийность",
            previous.nutrition.average_calories,
            current.nutrition.average_calories,
        ),
        (
            "nutrition",
            "average_protein_g",
            "Средний белок",
            previous.nutrition.average_protein_g,
            current.nutrition.average_protein_g,
        ),
        (
            "measurements",
            "weight_kg",
            "Последний вес",
            previous.measurements.weight_kg,
            current.measurements.weight_kg,
        ),
        (
            "measurements",
            "waist_cm",
            "Талия",
            previous.measurements.waist_cm,
            current.measurements.waist_cm,
        ),
    )
    for domain, key, label, old, new in comparisons:
        if old is None or new is None or old == new:
            continue
        changes.append(
            CoachReviewChange(
                domain=cast(object, domain),
                key=f"{domain}.{key}",
                label=label,
                previous=old,
                current=new,
                source="weekly_check_in",
                source_id=current.id,
                reason=f"{label}: {old} → {new}",
                occurred_at=current.submitted_on,
            )
        )
    return changes


def _programs(
    db: Session,
    clients: Iterable[User],
) -> dict[int, CoachReviewProgram]:
    client_by_id = {client.id: client for client in clients}
    if not client_by_id:
        return {}
    rows = (
        db.query(UserProgram)
        .options(joinedload(UserProgram.template), selectinload(UserProgram.workouts))
        .filter(
            UserProgram.user_id.in_(client_by_id),
            UserProgram.is_active.is_(True),
            UserProgram.status.in_(("scheduled", "active", "paused")),
        )
        .order_by(UserProgram.user_id.asc(), UserProgram.assigned_at.desc(), UserProgram.id.desc())
        .all()
    )
    result: dict[int, CoachReviewProgram] = {}
    for program in rows:
        if program.user_id in result:
            continue
        client = client_by_id[program.user_id]
        today = today_for_user(client)
        workouts = list(program.workouts)
        upcoming = [
            workout.scheduled_date
            for workout in workouts
            if workout.status in {"planned", "in_progress"} and workout.scheduled_date >= today
        ]
        result[program.user_id] = CoachReviewProgram(
            id=program.id,
            title=program.template.title if program.template else "Архивная программа",
            status=cast(object, program.status),
            start_date=program.start_date,
            duration_weeks=program.duration_weeks,
            current_revision_number=program.current_revision_number,
            workouts_total=len(workouts),
            workouts_completed=sum(workout.status == "completed" for workout in workouts),
            next_workout_date=min(upcoming) if upcoming else None,
        )
    return result


def _private_notes(
    db: Session,
    coach: User,
    client_ids: Iterable[int],
) -> dict[int, list[CoachReviewPrivateNote]]:
    client_ids = list(client_ids)
    if not client_ids:
        return {}
    rows = (
        db.query(CoachBusinessSession)
        .filter(
            CoachBusinessSession.coach_user_id == coach.id,
            CoachBusinessSession.client_user_id.in_(client_ids),
            CoachBusinessSession.status != "cancelled",
            current_relationship(CoachBusinessSession),
            CoachBusinessSession.private_note.is_not(None),
            CoachBusinessSession.starts_at_utc >= now_msk_naive() - _PRIVATE_NOTE_LOOKBACK,
        )
        .order_by(CoachBusinessSession.starts_at_utc.desc(), CoachBusinessSession.id.desc())
        .all()
    )
    result: dict[int, list[CoachReviewPrivateNote]] = defaultdict(list)
    for row in rows:
        if row.private_note and len(result[row.client_user_id]) < 10:
            result[row.client_user_id].append(
                CoachReviewPrivateNote(
                    session_id=row.id,
                    starts_at_utc=row.starts_at_utc,
                    status=cast(object, row.status),
                    text=row.private_note,
                )
            )
    return dict(result)


def _actions(
    db: Session,
    coach: User,
    clients: dict[int, User],
    current_by_client: dict[int, WeeklyCheckIn | None],
    relationships: dict[int, int],
) -> dict[int, CoachReviewActionState]:
    client_ids = list(clients)
    selected = {row.id: row for row in current_by_client.values() if row is not None}
    shared = (
        {
            (row.relationship_id, row.check_in_id): published_feedback(
                row, coach, selected[row.check_in_id]
            )
            for row in db.query(ClientCheckInFeedback).filter(
                ClientCheckInFeedback.relationship_id.in_(relationships.values()),
                ClientCheckInFeedback.check_in_id.in_(selected.keys()),
            )
        }
        if selected and relationships
        else {}
    )
    reviews = (
        db.query(CoachCheckInReview)
        .filter(
            CoachCheckInReview.coach_user_id == coach.id,
            CoachCheckInReview.client_user_id.in_(client_ids),
            CoachCheckInReview.check_in_id.in_(selected.keys()),
            current_weekly_record(CoachCheckInReview),
        )
        .all()
        if client_ids
        else []
    )
    reviews_by_check_in = {review.check_in_id: review for review in reviews}
    task_rows = (
        db.query(CoachTask)
        .filter(
            CoachTask.coach_user_id == coach.id,
            current_relationship(CoachTask),
            CoachTask.client_user_id.in_(client_ids),
            CoachTask.kind.in_(("update_program", "schedule_follow_up")),
            CoachTask.source_kind.is_distinct_from("weekly_check_in")
            | current_weekly_record(CoachTask),
        )
        .order_by(CoachTask.created_at.desc(), CoachTask.id.desc())
        .all()
        if client_ids
        else []
    )
    tasks_by_client: dict[int, list[CoachTask]] = defaultdict(list)
    for task in task_rows:
        if len(tasks_by_client[task.client_user_id]) < 20:
            tasks_by_client[task.client_user_id].append(task)

    result: dict[int, CoachReviewActionState] = {}
    for client_id, client in clients.items():
        current = current_by_client.get(client_id)
        review = reviews_by_check_in.get(current.id) if current else None
        tasks = tasks_by_client.get(client_id, [])
        follow_up = next(
            (task for task in tasks if review and task.id == review.follow_up_task_id),
            None,
        )
        result[client_id] = CoachReviewActionState(
            relationship_id=relationships.get(client_id),
            shared_feedback=shared.get((relationships[client_id], current.id))
            if current and client_id in relationships
            else None,
            review_status=(
                "no_check_in"
                if current is None
                else "reviewed"
                if review and not review.note_only
                else "pending"
            ),
            review_response=review.response if review else None,
            reviewed_at=review.reviewed_at if review else None,
            follow_up=_task_response(follow_up, _client_name(client)) if follow_up else None,
            program_proposals=[
                _task_response(task, _client_name(client))
                for task in tasks
                if task.kind == "update_program"
            ],
            next_reviews=[
                _task_response(task, _client_name(client))
                for task in tasks
                if task.kind == "schedule_follow_up"
                and task.id != (follow_up.id if follow_up else None)
            ],
        )
    return result


def _build(
    db: Session,
    coach: User,
    clients: list[User],
    *,
    check_in_id: int | None = None,
) -> dict[int, CoachReviewWorkspaceResponse]:
    client_ids = [client.id for client in clients]
    access = (
        db.query(CoachClient.client_user_id, CoachClient.nutrition_access, CoachClient.id)
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.client_user_id.in_(client_ids),
            CoachClient.status == "active",
            CoachClient.nutrition_access.is_not(False),
        )
        .all()
    )
    nutrition_permissions = {uid: flag for uid, flag, _ in access}
    relationships = {uid: rid for uid, flag, rid in access if flag is True}
    query = db.query(WeeklyCheckIn).filter(
        WeeklyCheckIn.user_id.in_(client_ids), WeeklyCheckIn.status == "completed"
    )
    if check_in_id is not None:
        # A previous week is relative to the selected report, not to today's date.
        selected_week = (
            query.with_entities(WeeklyCheckIn.week_start)
            .filter(
                WeeklyCheckIn.id == check_in_id,
                WeeklyCheckIn.user_id.in_(nutrition_permissions.keys()),
            )
            .correlate(None)
            .scalar_subquery()
        )
        query = query.filter(WeeklyCheckIn.week_start <= selected_week)
    query = query.order_by(
        WeeklyCheckIn.user_id.asc(), WeeklyCheckIn.week_start.desc(), WeeklyCheckIn.id.desc()
    )
    check_ins = (query.limit(2) if len(client_ids) == 1 else query).all() if client_ids else []
    if check_in_id is not None and (not check_ins or check_ins[0].id != check_in_id):
        raise CoachReviewError("Недельный итог не найден", 404)
    check_ins_by_client: dict[int, list[WeeklyCheckIn]] = defaultdict(list)
    for row in check_ins:
        if len(check_ins_by_client[row.user_id]) < 2:
            check_ins_by_client[row.user_id].append(row)
    current_by_client = {
        client.id: check_ins_by_client.get(client.id, [None])[0] for client in clients
    }
    programs = _programs(db, clients)
    notes = _private_notes(db, coach, client_ids)
    actions = _actions(
        db, coach, {client.id: client for client in clients}, current_by_client, relationships
    )
    result: dict[int, CoachReviewWorkspaceResponse] = {}
    for client in clients:
        rows = check_ins_by_client.get(client.id, [])
        nutrition_visible = client.id in nutrition_permissions
        explicit = nutrition_permissions.get(client.id) is True
        current = _snapshot(
            rows[0] if rows else None, nutrition_visible=nutrition_visible, explicit=explicit
        )
        previous = _snapshot(
            rows[1] if len(rows) > 1 else None,
            nutrition_visible=nutrition_visible,
            explicit=explicit,
        )
        training = current.training if current else CoachReviewTrainingFacts()
        progression = current.progression if current else CoachReviewProgressionFacts()
        nutrition = current.nutrition if current else CoachReviewNutritionFacts()
        measurements = current.measurements if current else CoachReviewMeasurementFacts()
        result[client.id] = CoachReviewWorkspaceResponse(
            client_id=client.id,
            client_name=_client_name(client),
            state=cast(object, _state(current)),
            previous_check_in=previous,
            current_check_in=current,
            selected_check_in_note=rows[0].note if check_in_id is not None else None,
            training_actuals=training,
            progression_facts=progression,
            nutrition=nutrition,
            measurements=measurements,
            current_program=programs.get(client.id),
            private_notes=notes.get(client.id, []),
            meaningful_changes=_changes(previous, current),
            actions=actions[client.id],
        )
    return result


def build_coach_review_workspace(
    db: Session,
    coach: User,
    client: User,
    *,
    check_in_id: int | None = None,
) -> CoachReviewWorkspaceResponse:
    return _build(db, coach, [client], check_in_id=check_in_id)[client.id]


def build_coach_review_workspaces(
    db: Session,
    coach: User,
    clients: list[User],
) -> dict[int, CoachReviewWorkspaceResponse]:
    return _build(db, coach, clients)


__all__ = [
    "build_coach_review_workspace",
    "build_coach_review_workspaces",
]
