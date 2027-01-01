from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Literal, cast
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, exists, func, or_, select
from sqlalchemy.orm import Query, Session
from sqlalchemy.sql.selectable import Exists

from fitminiapp_api.core.timezone import (
    local_naive_to_utc_naive_strict,
    now_msk_naive,
)
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_crm import CoachTask
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback, CoachCheckInReview
from fitminiapp_api.models.user import CoachClient, User, UserProfile
from fitminiapp_api.schemas.coach_crm import (
    CoachTaskKind,
    CoachTaskResponse,
    CoachTaskSourceKind,
)
from fitminiapp_api.schemas.coach_reviews import (
    ClientFeedbackItem,
    CoachCheckInReviewItem,
    CoachCheckInReviewRequest,
    PendingClientReviews,
)
from fitminiapp_api.services.assignment_outcome import CoachReviewError, require_target
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.coach_clients import get_client_with_nutrition_access
from fitminiapp_api.services.feedback_access import accessible_feedback
from fitminiapp_api.services.notifications import feedback_destination, queue_notification
from fitminiapp_api.services.program_common import ProgramError


def _client_name(
    user: User,
    private_name: str | None,
    profile: UserProfile | None = None,
) -> str:
    if private_name and private_name.strip():
        return private_name.strip()
    profile = profile or user.profile
    if profile and profile.full_name and profile.full_name.strip():
        return profile.full_name.strip()
    return user.username or f"Клиент #{user.id}"


def _local_response(value: datetime, timezone_name: str) -> datetime:
    return value.replace(tzinfo=UTC).astimezone(ZoneInfo(timezone_name))


def _task_response(task: CoachTask, client_name: str) -> CoachTaskResponse:
    return CoachTaskResponse(
        id=task.id,
        client_id=task.client_user_id,
        client_name=client_name,
        title=task.title,
        due_at=_local_response(task.due_at_utc, task.timezone),
        due_at_utc=task.due_at_utc.replace(tzinfo=UTC),
        timezone=task.timezone,
        kind=cast(CoachTaskKind, task.kind),
        source_kind=cast(CoachTaskSourceKind | None, task.source_kind),
        source_id=task.source_id,
        reason=task.reason,
        state=cast(Literal["open", "completed"], task.state),
        completed_at=task.completed_at,
        created_at=task.created_at,
        updated_at=task.updated_at,
    )


def _item(
    coach: User,
    check_in: WeeklyCheckIn,
    client: User,
    private_name: str | None,
    profile: UserProfile | None,
    review: CoachCheckInReview | None,
    follow_up: CoachTask | None,
    relationship_id: int | None = None,
    shared: ClientCheckInFeedback | None = None,
) -> CoachCheckInReviewItem:
    client_name = _client_name(client, private_name, profile)
    return CoachCheckInReviewItem(
        id=check_in.id,
        relationship_id=relationship_id,
        shared_feedback=published_feedback(shared, coach, check_in) if shared else None,
        client_id=client.id,
        client_name=client_name,
        check_in_id=check_in.id,
        week_start=check_in.week_start,
        week_end=check_in.week_end,
        submitted_on=check_in.submitted_on,
        status=cast(Literal["completed", "skipped"], check_in.status),
        training_load=check_in.training_load,
        recovery=check_in.recovery,
        hunger=check_in.hunger,
        adherence_difficulty=check_in.adherence_difficulty,
        note=check_in.note,
        # Only the selected, permission-checked workspace projects the extended facts.
        summary={key: value for key, value in check_in.summary.items() if key != "weekly_facts"},
        review_status="reviewed" if review is not None and not review.note_only else "pending",
        review_response=review.response if review else None,
        reviewed_at=review.reviewed_at if review else None,
        follow_up=_task_response(follow_up, client_name) if follow_up else None,
        created_at=check_in.created_at,
    )


def check_in_events(db: Session, coach: User, client: User, limit: int, offset: int) -> dict:
    """The timeline only needs event metadata, even for incomplete legacy snapshots."""
    rows = (
        db.query(
            WeeklyCheckIn.id,
            WeeklyCheckIn.user_id,
            WeeklyCheckIn.week_start,
            WeeklyCheckIn.week_end,
            WeeklyCheckIn.submitted_on,
            WeeklyCheckIn.status,
            CoachCheckInReview.id.is_not(None).label("reviewed"),
        )
        .outerjoin(
            CoachCheckInReview,
            and_(
                CoachCheckInReview.check_in_id == WeeklyCheckIn.id,
                CoachCheckInReview.coach_user_id == coach.id,
                current_weekly_record(CoachCheckInReview),
                CoachCheckInReview.note_only.is_not(True),
            ),
        )
        .filter(WeeklyCheckIn.user_id == client.id)
        .order_by(WeeklyCheckIn.week_start.desc(), WeeklyCheckIn.id.desc())
        .limit(limit)
        .offset(offset)
        .all()
    )
    return {"items": [dict(row._mapping) for row in rows]}


def current_weekly_record(model: type[CoachCheckInReview] | type[CoachTask]) -> Exists:
    """Legacy reviews have no relationship key. Do not reopen them on a new invitation."""
    return exists(
        select(CoachClient.id)
        .join(User, User.id == CoachClient.client_user_id)
        .where(
            *(
                [
                    or_(
                        CoachCheckInReview.relationship_id.is_(None),
                        CoachCheckInReview.relationship_id == CoachClient.id,
                    )
                ]
                if model is CoachCheckInReview
                else []
            ),
            CoachClient.coach_user_id == model.coach_user_id,
            CoachClient.client_user_id == model.client_user_id,
            CoachClient.status == "active",
            CoachClient.nutrition_access.is_not(False),
            User.is_active.is_(True),
            func.coalesce(CoachClient.accepted_at, CoachClient.created_at) <= model.created_at,
        )
        .correlate(model)
    )


def _review_query(db: Session, coach: User, status: str | None) -> Query:
    review_join = and_(
        CoachCheckInReview.check_in_id == WeeklyCheckIn.id,
        CoachCheckInReview.coach_user_id == coach.id,
    )
    query = (
        db.query(
            WeeklyCheckIn,
            User,
            UserProfile,
            CoachClient.private_name,
            case((CoachClient.nutrition_access.is_(True), CoachClient.id)),
            ClientCheckInFeedback,
            CoachCheckInReview,
        )
        .join(User, User.id == WeeklyCheckIn.user_id)
        .join(
            CoachClient,
            and_(
                CoachClient.client_user_id == WeeklyCheckIn.user_id,
                CoachClient.coach_user_id == coach.id,
                CoachClient.status == "active",
                CoachClient.nutrition_access.is_not(False),
            ),
        )
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .outerjoin(CoachCheckInReview, review_join)
        .outerjoin(
            ClientCheckInFeedback,
            and_(
                CoachClient.nutrition_access.is_(True),
                ClientCheckInFeedback.relationship_id == CoachClient.id,
                ClientCheckInFeedback.check_in_id == WeeklyCheckIn.id,
            ),
        )
        .filter(
            WeeklyCheckIn.status == "completed",
            User.is_active.is_(True),
            or_(CoachCheckInReview.id.is_(None), current_weekly_record(CoachCheckInReview)),
        )
    )
    if status == "pending":
        query = query.filter(
            or_(CoachCheckInReview.id.is_(None), CoachCheckInReview.note_only.is_(True))
        )
    elif status == "reviewed":
        query = query.filter(
            CoachCheckInReview.id.is_not(None), CoachCheckInReview.note_only.is_not(True)
        )

    return query


def pending_by_client(db: Session, coach: User) -> list[PendingClientReviews]:
    """One bounded row per recipient, ordered like the paginated review list."""
    ranked = (
        _review_query(db, coach, "pending")
        .with_entities(
            WeeklyCheckIn.user_id.label("client_id"),
            WeeklyCheckIn.id.label("check_in_id"),
            WeeklyCheckIn.week_start,
            func.count().over(partition_by=WeeklyCheckIn.user_id).label("total"),
            func.row_number()
            .over(
                partition_by=WeeklyCheckIn.user_id,
                order_by=(WeeklyCheckIn.created_at.desc(), WeeklyCheckIn.id.desc()),
            )
            .label("position"),
        )
        .subquery()
    )
    return [
        PendingClientReviews(
            client_id=row.client_id,
            count=row.total,
            check_in_id=row.check_in_id,
            week_start=row.week_start,
        )
        for row in db.execute(select(ranked).where(ranked.c.position == 1))
    ]


def list_coach_check_in_reviews(
    db: Session,
    coach: User,
    *,
    status: str | None,
    limit: int,
    offset: int,
    pending_summary: list[PendingClientReviews] | None = None,
) -> dict[str, object]:
    query = _review_query(db, coach, status)
    total = (
        sum(row.count for row in pending_summary)
        if status == "pending" and pending_summary is not None
        else query.count()
    )
    rows = (
        query.order_by(WeeklyCheckIn.created_at.desc(), WeeklyCheckIn.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    task_ids = {
        review.follow_up_task_id
        for *_prefix, review in rows
        if review is not None and review.follow_up_task_id is not None
    }
    tasks = (
        {task.id: task for task in db.query(CoachTask).filter(CoachTask.id.in_(task_ids)).all()}
        if task_ids
        else {}
    )
    return {
        "items": [
            _item(
                coach,
                check_in,
                client,
                private_name,
                _profile,
                review,
                tasks.get(review.follow_up_task_id) if review else None,
                relationship_id,
                shared,
            ).model_dump(mode="json")
            for check_in, client, _profile, private_name, relationship_id, shared, review in rows
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def _review_task(
    db: Session,
    coach_id: int,
    check_in: WeeklyCheckIn,
    payload: CoachCheckInReviewRequest,
    linked_id: int | None,
) -> CoachTask | None:
    if payload.follow_up_title is None:
        return None
    if payload.follow_up_due_at is None or payload.follow_up_timezone is None:
        raise CoachReviewError("Для задачи укажите название, срок и часовой пояс", 422)
    try:
        due = local_naive_to_utc_naive_strict(
            payload.follow_up_due_at, payload.follow_up_timezone, fold=payload.fold
        )
    except ValueError as exc:
        raise CoachReviewError("Проверьте время задачи и часовой пояс", 422) from exc
    title = payload.follow_up_title.strip()
    if linked_id is not None:
        # The check-in lock serializes submissions, including a retry after a lost response.
        linked = (
            db.query(CoachTask)
            .filter_by(
                id=linked_id,
                coach_user_id=coach_id,
                client_user_id=check_in.user_id,
                source_kind="weekly_check_in",
                source_id=check_in.id,
            )
            .with_for_update()
            .first()
        )
        if linked is None or (linked.title, linked.due_at_utc, linked.timezone) != (
            title,
            due,
            payload.follow_up_timezone,
        ):
            raise CoachReviewError(
                "К этому итогу уже привязана другая задача. Проверьте список задач.", 409
            )
        return linked
    return CoachTask(
        coach_user_id=coach_id,
        client_user_id=check_in.user_id,
        idempotency_key=f"coach-review-{coach_id}-{check_in.id}",
        title=title,
        due_at_utc=due,
        timezone=payload.follow_up_timezone,
        kind="schedule_follow_up",
        source_kind="weekly_check_in",
        source_id=check_in.id,
        reason="Задача создана после проверки недельного итога.",
    )


def review_coach_check_in(
    db: Session,
    coach: User,
    check_in_id: int,
    payload: CoachCheckInReviewRequest,
) -> CoachCheckInReviewItem:
    check_in = (
        db.query(WeeklyCheckIn)
        .filter(WeeklyCheckIn.id == check_in_id, WeeklyCheckIn.status == "completed")
        .with_for_update()
        .first()
    )
    if check_in is None or (
        payload.client_id is not None and payload.client_id != check_in.user_id
    ):
        raise CoachReviewError("Недельный итог не найден", 404)
    try:
        client = get_client_with_nutrition_access(db, coach, check_in.user_id)
    except ProgramError as exc:
        raise CoachReviewError("Недельный итог не найден", 404) from exc

    relation = (
        db.query(CoachClient)
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.client_user_id == client.id,
            CoachClient.status == "active",
        )
        .populate_existing()
        .with_for_update()
        .first()
    )
    if (
        not relation
        or relation.nutrition_access is False
        or payload.expected_relationship_id not in (None, relation.id)
        or (
            (
                payload.expected_relationship_id is not None
                or payload.publish_to_relationship_id is not None
            )
            and relation.nutrition_access is not True
        )
        or payload.publish_to_relationship_id not in (None, relation.id)
    ):
        raise CoachReviewError("Связь с клиентом изменилась", 404)
    private_name = relation.private_name
    review = (
        db.query(CoachCheckInReview)
        .filter(
            CoachCheckInReview.coach_user_id == coach.id,
            CoachCheckInReview.check_in_id == check_in.id,
        )
        .with_for_update()
        .first()
    )
    if review is not None and (
        review.relationship_id not in (None, relation.id)
        or review.created_at < (relation.accepted_at or relation.created_at)
    ):
        raise CoachReviewError("Запись недоступна", 404)
    shared = None
    if payload.publish_to_relationship_id is not None:
        shared, created = _publish_feedback(db, client, relation, check_in, payload, review)
        if not created:
            return _item(
                coach,
                check_in,
                client,
                private_name,
                client.profile,
                review,
                None,
                relation.id,
                shared,
            )
        # Publication has its own recipient, text and optional assignment.
        payload = CoachCheckInReviewRequest()
    previous = review.response if review else None
    response = previous
    if "response" in payload.model_fields_set:
        response = (payload.response or "").strip() or None
        # Compare under the row lock. Identical retries never replace a newer value.
        if response != previous and payload.expected_reviewed_at != (
            review.reviewed_at if review else None
        ):
            raise CoachReviewError(
                "Заметка изменилась в другой вкладке. Ваш черновик сохранён в форме.", 409
            )
    linked_id = review.follow_up_task_id if review else None
    follow_up = _review_task(db, coach.id, check_in, payload, linked_id)
    created_task = follow_up is not None and linked_id is None
    if created_task:
        db.add(follow_up)
        db.flush()
    now = now_msk_naive()
    if review is None:
        review = CoachCheckInReview(
            coach_user_id=coach.id,
            client_user_id=client.id,
            check_in_id=check_in.id,
            relationship_id=relation.id,
            note_only=payload.save_note_only,
            status="reviewed",
            response=response,
            reviewed_at=now,
            created_at=now,
            updated_at=now,
        )
        db.add(review)
        db.flush()
    else:
        review.relationship_id = relation.id
        if not payload.save_note_only:
            review.note_only = False
        review.status = "reviewed"
        review.response = response
        # reviewed_at is also the optimistic token. Keep it distinct even for rapid saves.
        review.reviewed_at = max(now, review.reviewed_at + timedelta(microseconds=1))
        review.updated_at = now

    if follow_up is not None:
        review.follow_up_task_id = follow_up.id

    record_audit_event(
        db,
        actor_user_id=coach.id,
        target_user_id=client.id,
        action="coach.weekly_note_saved"
        if payload.save_note_only
        else "coach.weekly_check_in_reviewed",
        resource_type="weekly_check_in",
        resource_id=check_in.id,
        details={"follow_up_created": created_task},
    )
    result = _item(
        coach,
        check_in,
        client,
        private_name,
        client.profile,
        review,
        follow_up,
        relation.id,
        shared,
    )
    db.commit()
    return result


__all__ = [
    "CoachReviewError",
    "list_coach_check_in_reviews",
    "review_coach_check_in",
]


def _publish_feedback(
    db: Session,
    client: User,
    relation: CoachClient,
    check_in: WeeklyCheckIn,
    payload: CoachCheckInReviewRequest,
    review: CoachCheckInReview | None,
) -> tuple[ClientCheckInFeedback, bool]:
    response = (payload.response or "").strip() or None
    title = (payload.follow_up_title or "").strip() or None
    if not response and not title:
        raise CoachReviewError("Введите ответ или задание", 422)
    due = None
    if title:
        if not payload.follow_up_due_at or not payload.follow_up_timezone:
            raise CoachReviewError("Укажите срок", 422)
        try:
            due = local_naive_to_utc_naive_strict(
                payload.follow_up_due_at.replace(tzinfo=None),
                payload.follow_up_timezone,
                fold=payload.fold,
            )
        except (ValueError, KeyError) as exc:
            raise CoachReviewError("Проверьте время задания", 422) from exc
    existing = (
        db.query(ClientCheckInFeedback)
        .filter_by(relationship_id=relation.id, check_in_id=check_in.id)
        .first()
    )
    if existing:
        if (
            existing.response,
            existing.task_title,
            existing.due_at,
            existing.target_workout_exercise_id,
            existing.target_exercise_id,
        ) != (response, title, due, payload.target_workout_exercise_id, payload.target_exercise_id):
            raise CoachReviewError("Ответ уже отправлен. Обновите список.", 409)
        return existing, False
    if "expected_reviewed_at" in payload.model_fields_set and payload.expected_reviewed_at != (
        review.reviewed_at if review else None
    ):
        raise CoachReviewError("Итог изменился. Проверьте ответ ещё раз.", 409)
    if payload.target_workout_exercise_id:
        require_target(db, client.id, relation, payload)
    row = ClientCheckInFeedback(
        target_workout_exercise_id=payload.target_workout_exercise_id,
        target_exercise_id=payload.target_exercise_id,
        relationship_id=relation.id,
        check_in_id=check_in.id,
        response=response,
        task_title=title,
        due_at=due,
        created_at=datetime.now(UTC).replace(tzinfo=None),
    )
    db.add(row)
    db.flush()
    queue_notification(
        db,
        client,
        category="coach_feedback",
        title="Ответ тренера",
        body="Ответ доступен в приложении.",
        dedupe_key=f"coach_feedback:{relation.id}:{row.id}",
        action_url=feedback_destination(row.id),
    )
    return row, True


def published_feedback(
    row: ClientCheckInFeedback, coach: User, check_in: WeeklyCheckIn
) -> ClientFeedbackItem:
    name = (
        (coach.profile.full_name if coach.profile else None)
        or coach.first_name
        or coach.username
        or "Тренер"
    )
    return _feedback_item(row, name, check_in.week_start, check_in.week_end)


def _feedback_item(
    row: ClientCheckInFeedback, name: str, start: date, end: date
) -> ClientFeedbackItem:
    return ClientFeedbackItem(
        id=row.id,
        coach_name=name,
        week_start=start,
        week_end=end,
        relationship_id=row.relationship_id,
        response=row.response,
        task_title=row.task_title,
        due_at=row.due_at.replace(tzinfo=UTC) if row.due_at else None,
        created_at=row.created_at.replace(tzinfo=UTC),
        completed_at=row.completed_at.replace(tzinfo=UTC) if row.completed_at else None,
    )


def visible_feedback_query(db: Session, client: User) -> Query[ClientCheckInFeedback]:
    return accessible_feedback(db, client.id)


def client_feedback(
    db: Session,
    client: User,
    complete_id: int | None = None,
    *,
    exact_id: int | None = None,
    outstanding: bool = False,
    before: int | None = None,
) -> list[ClientFeedbackItem]:
    query = visible_feedback_query(db, client).add_columns(
        User.username,
        func.coalesce(
            select(UserProfile.full_name).where(UserProfile.user_id == User.id).scalar_subquery(),
            User.first_name,
        ),
        WeeklyCheckIn.week_start,
        WeeklyCheckIn.week_end,
    )
    selected = complete_id if complete_id is not None else exact_id
    if selected is not None:
        query = query.filter(ClientCheckInFeedback.id == selected)
    if complete_id is not None:
        query = query.filter(ClientCheckInFeedback.task_title.is_not(None)).with_for_update()
    if before is not None:
        query = query.filter(ClientCheckInFeedback.id < before)
    if outstanding:
        # Overdue first, then today, upcoming, undated. Equal deadlines keep creation order.
        query = query.filter(
            ClientCheckInFeedback.completed_at.is_(None),
            ClientCheckInFeedback.task_title.is_not(None),
        ).order_by(ClientCheckInFeedback.due_at.asc().nulls_last(), ClientCheckInFeedback.id.asc())
    else:
        query = query.order_by(ClientCheckInFeedback.id.desc())

    result = []
    for row, username, first_name, start, end in query.limit(
        1 if outstanding or selected is not None else 100
    ):
        if complete_id is not None and row.completed_at is None:
            row.completed_at = datetime.now(UTC).replace(tzinfo=None)
        result.append(_feedback_item(row, first_name or username or "Тренер", start, end))
    if selected is not None and not result:
        raise CoachReviewError("Ответ недоступен", 404)
    if complete_id is not None:
        db.commit()
    return result
