from datetime import date, datetime, time, timedelta
from hashlib import sha256
from typing import Literal
from unicodedata import normalize

from sqlalchemy import func
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import (
    DEFAULT_TIMEZONE,
    get_user_timezone_name,
    local_naive_to_utc_naive_strict,
    now_msk_naive,
    today_in_timezone,
    utc_naive_to_timezone_naive,
)
from fitminiapp_api.models.coach_crm import (
    CoachBusinessSession,
    CoachPackage,
    CoachPackageLedgerEntry,
    CoachPayment,
)
from fitminiapp_api.models.coach_groups import CoachGroup, CoachGroupMember
from fitminiapp_api.models.coach_practice import CoachMovement, CoachPeriod, CoachSignalReceipt
from fitminiapp_api.models.program import UserProgram
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.schemas.coach_crm import CoachTaskCreate
from fitminiapp_api.schemas.coach_practice import (
    BulkRecipient,
    BulkSelection,
    BulkTarget,
    CashRow,
    CurrencySummary,
    MovementView,
    NewMovement,
    NewPeriod,
    PackageRecord,
    PeriodView,
    PracticeOverview,
)
from fitminiapp_api.schemas.coach_workflow_templates import CommunicationDraftCreate
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.coach_crm import CoachCrmError, create_task, current_relationship
from fitminiapp_api.services.coach_program_rollout import visible_exercises_by_client
from fitminiapp_api.services.coach_receipts import payment_state
from fitminiapp_api.services.coach_workflow_templates import create_communication_draft
from fitminiapp_api.services.program_common import ProgramError
from fitminiapp_api.services.programs import coach_program_status, get_template_for_user


def _today(coach: User) -> date:
    return today_in_timezone(get_user_timezone_name(coach))


def _view(
    period: CoachPeriod, payment: CoachPayment, today: date, *, linked: bool = True
) -> PeriodView:
    return PeriodView(
        id=period.id,
        client_id=payment.client_user_id,
        service=period.service,
        starts_on=period.starts_on,
        ends_on=period.ends_on,
        currency=payment.currency,
        price_minor=payment.expected_amount_minor,
        paid_minor=payment.paid_amount_minor,
        outstanding_minor=payment.expected_amount_minor - payment.paid_amount_minor,
        status="future"
        if period.starts_on > today
        else "ended"
        if period.ends_on < today
        else "active",
        payment_status=payment.status,
        version=period.version,
        reminder=linked
        and not period.reminder_seen
        and period.starts_on <= today
        and 0 <= (period.ends_on - today).days <= 3,
        package_id=payment.package_id,
        note=payment.note,
    )


def _owned(
    db: Session, coach: User, period_id: int, *, lock: bool = False
) -> tuple[CoachPeriod, CoachPayment]:
    query = (
        db.query(CoachPeriod, CoachPayment)
        .join(CoachPayment, CoachPayment.id == CoachPeriod.payment_id)
        .filter(
            CoachPeriod.id == period_id,
            CoachPeriod.coach_id == coach.id,
            CoachPayment.coach_user_id == coach.id,
        )
    )
    if lock:
        query = query.with_for_update()
    row = query.one_or_none()
    if row is None:
        raise CoachCrmError("Период не найден", 404)
    return row[0], row[1]


def create_period(db: Session, coach: User, data: NewPeriod) -> PeriodView:
    today = _today(coach)
    # Serialize overlapping ranges and request keys even before a first period exists.
    db.query(User.id).filter(User.id == coach.id).with_for_update().one()
    link = (
        db.query(CoachClient)
        .join(User, User.id == CoachClient.client_user_id)
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.client_user_id == data.client_id,
            CoachClient.status == "active",
            User.is_active.is_(True),
        )
        .with_for_update(of=CoachClient)
        .one_or_none()
    )
    if link is None:
        raise CoachCrmError("Связь с клиентом не найдена", 404)
    fingerprint = sha256(data.model_dump_json().encode()).hexdigest()
    existing = (
        db.query(CoachPeriod).filter_by(coach_id=coach.id, request_key=data.request_key).first()
    )
    if existing:
        if existing.fingerprint != fingerprint or existing.link_id != link.id:
            raise CoachCrmError("Запрос уже использован для другого периода", 409)
        return _view(*_owned(db, coach, existing.id), today)
    name = " ".join(data.service.split())
    key = normalize("NFC", name).casefold()
    if data.renew_id is not None:
        prior, old = _owned(db, coach, data.renew_id, lock=True)
        if (
            prior.link_id != link.id
            or prior.service_key != key
            or old.currency != data.currency
            or (data.starts_on - prior.ends_on).days != 1
        ):
            raise CoachCrmError(
                "Продление должно начинаться на следующий день для той же услуги", 409
            )
        prior.reminder_seen = True
    if (
        db.query(CoachPeriod.id)
        .filter(
            CoachPeriod.coach_id == coach.id,
            CoachPeriod.link_id == link.id,
            CoachPeriod.service_key == key,
            CoachPeriod.starts_on <= data.ends_on,
            CoachPeriod.ends_on >= data.starts_on,
        )
        .first()
    ):
        raise CoachCrmError("Для этой услуги уже есть период с пересекающимися датами", 409)
    package_id = None
    if data.sessions:
        package = CoachPackage(
            coach_user_id=coach.id,
            client_user_id=data.client_id,
            name=name,
            counts_sessions=True,
            included_sessions=data.sessions,
            starts_on=data.starts_on,
            expires_on=data.ends_on,
        )
        db.add(package)
        db.flush()
        package_id = package.id
    payment = CoachPayment(
        coach_user_id=coach.id,
        client_user_id=data.client_id,
        package_id=package_id,
        expected_amount_minor=data.price_minor,
        currency=data.currency,
        note=data.note,
    )
    db.add(payment)
    db.flush()
    period = CoachPeriod(
        coach_id=coach.id,
        link_id=link.id,
        payment_id=payment.id,
        service=name,
        service_key=key,
        starts_on=data.starts_on,
        ends_on=data.ends_on,
        request_key=data.request_key,
        fingerprint=fingerprint,
    )
    db.add(period)
    db.flush()
    record_audit_event(
        db,
        actor_user_id=coach.id,
        action="coach.period_created",
        resource_type="coach_period",
        resource_id=period.id,
    )
    result = _view(period, payment, today)
    db.commit()
    return result


def add_movement(db: Session, coach: User, period_id: int, data: NewMovement) -> PeriodView:
    today = _today(coach)
    period, payment = _owned(db, coach, period_id, lock=True)
    existing = (
        db.query(CoachMovement).filter_by(period_id=period_id, request_key=data.request_key).first()
    )
    if existing:
        if (existing.kind, existing.amount_minor, existing.occurred_on, existing.note) != (
            data.kind,
            data.amount_minor,
            data.occurred_on,
            data.note,
        ):
            raise CoachCrmError("Повторный запрос содержит другие данные", 409)
        return _view(period, payment, today)
    if period.version != data.version:
        raise CoachCrmError("Баланс изменился. Обновите данные.", 409)
    if data.occurred_on > today or (data.kind != "receipt" and not data.note):
        raise CoachCrmError("Проверьте дату операции и причину возврата или исправления", 422)
    paid = payment.paid_amount_minor + (
        data.amount_minor if data.kind == "receipt" else -data.amount_minor
    )
    if not 0 <= paid <= payment.expected_amount_minor:
        raise CoachCrmError("Сумма выходит за пределы стоимости или полученной оплаты", 409)
    db.add(CoachMovement(period_id=period_id, **data.model_dump(exclude={"version"})))
    db.flush()
    signed = (
        func.sum(func_sign())
        .over(order_by=(CoachMovement.occurred_on, CoachMovement.id))
        .label("running")
    )
    running = db.query(signed).filter(CoachMovement.period_id == period_id).subquery()
    low, high = db.query(func.min(running.c.running), func.max(running.c.running)).one()
    if low < 0 or high > payment.expected_amount_minor:
        raise CoachCrmError("На эту дату сумма не соответствует истории оплаты", 409)
    payment.paid_amount_minor = paid
    payment.status = payment_state(payment.expected_amount_minor, paid)
    if data.kind == "receipt":
        payment.payment_date = max(payment.payment_date or data.occurred_on, data.occurred_on)
    payment.updated_at = now_msk_naive()
    period.version += 1
    record_audit_event(
        db,
        actor_user_id=coach.id,
        action="coach.movement_recorded",
        resource_type="coach_period",
        resource_id=period.id,
    )
    result = _view(period, payment, today)
    db.commit()
    return result


def func_sign():
    from sqlalchemy import case

    return case(
        (CoachMovement.kind == "receipt", CoachMovement.amount_minor),
        else_=-CoachMovement.amount_minor,
    )


def history(db: Session, coach: User, period_id: int) -> list[MovementView]:
    _owned(db, coach, period_id)
    return [
        MovementView.model_validate(row)
        for row in db.query(CoachMovement)
        .filter_by(period_id=period_id)
        .order_by(CoachMovement.occurred_on.desc(), CoachMovement.id.desc())
    ]


def acknowledge(db: Session, coach: User, period_id: int) -> None:
    period, _ = _owned(db, coach, period_id, lock=True)
    period.reminder_seen = True
    db.commit()


def overview(db: Session, coach: User, start: date | None, end: date | None) -> PracticeOverview:
    today = _today(coach)
    start = start or today.replace(day=1)
    end = end or ((today.replace(day=1) + timedelta(days=32)).replace(day=1) - timedelta(days=1))
    if end < start or end.year >= 9999 or start.year < 1900:
        raise CoachCrmError("Проверьте диапазон дат", 422)
    totals: dict[str, CurrencySummary] = {}

    def total(currency: str) -> CurrencySummary:
        return totals.setdefault(currency, CurrencySummary(currency=currency))

    periods = []
    for period, payment, link_status in (
        db.query(CoachPeriod, CoachPayment, CoachClient.status)
        .join(CoachPayment, CoachPeriod.payment_id == CoachPayment.id)
        .outerjoin(CoachClient, CoachClient.id == CoachPeriod.link_id)
        .filter(CoachPeriod.coach_id == coach.id, CoachPayment.coach_user_id == coach.id)
        .order_by(CoachPeriod.ends_on.desc(), CoachPeriod.id.desc())
    ):
        item = _view(period, payment, today, linked=link_status == "active")
        periods.append(item)
        if item.starts_on <= end and item.ends_on >= start:
            summary = total(item.currency)
            summary.outstanding_minor += item.outstanding_minor
            if item.starts_on > today:
                summary.future_minor += item.price_minor
            elif start <= item.ends_on <= min(today, end):
                summary.service_minor += item.price_minor
    for currency, cid, movement in (
        db.query(CoachPayment.currency, CoachPayment.client_user_id, CoachMovement)
        .select_from(CoachMovement)
        .join(CoachPeriod, CoachPeriod.id == CoachMovement.period_id)
        .join(CoachPayment, CoachPayment.id == CoachPeriod.payment_id)
        .filter(
            CoachPeriod.coach_id == coach.id,
            CoachPayment.coach_user_id == coach.id,
            CoachMovement.occurred_on.between(start, end),
        )
        .order_by(CoachMovement.id.desc())
    ):
        total(currency).entries.append(
            CashRow(
                client_id=cid,
                occurred_on=movement.occurred_on,
                kind=movement.kind,
                amount_minor=movement.amount_minor,
                period_id=movement.period_id,
            )
        )
    for payment in (
        db.query(CoachPayment)
        .outerjoin(CoachPeriod, CoachPeriod.payment_id == CoachPayment.id)
        .filter(
            CoachPayment.coach_user_id == coach.id,
            CoachPeriod.id.is_(None),
            CoachPayment.status != "cancelled",
            CoachPayment.paid_amount_minor > 0,
            CoachPayment.payment_date.is_(None) | CoachPayment.payment_date.between(start, end),
        )
    ):
        summary = total(payment.currency)
        if payment.payment_date is None:
            summary.undated_minor += payment.paid_amount_minor
        else:
            summary.entries.append(
                CashRow(
                    client_id=payment.client_user_id,
                    occurred_on=payment.payment_date,
                    kind="receipt",
                    amount_minor=payment.paid_amount_minor,
                    period_id=None,
                )
            )
    for summary in totals.values():
        summary.entries.sort(key=lambda row: row.occurred_on, reverse=True)
        for row in summary.entries:
            if row.kind == "receipt":
                summary.received_minor += row.amount_minor
            elif row.kind == "refund":
                summary.refunds_minor += row.amount_minor
            else:
                summary.corrections_minor += row.amount_minor
    links = db.query(CoachClient).filter(CoachClient.coach_user_id == coach.id)
    zone = get_user_timezone_name(coach)
    first = local_naive_to_utc_naive_strict(datetime.combine(start, time.min), zone)
    after = local_naive_to_utc_naive_strict(
        datetime.combine(end + timedelta(days=1), time.min), zone
    )
    sessions = db.query(CoachBusinessSession).filter(
        CoachBusinessSession.coach_user_id == coach.id,
        CoachBusinessSession.starts_at_utc >= first,
        CoachBusinessSession.starts_at_utc < after,
    )
    return PracticeOverview(
        today=today,
        starts_on=start,
        ends_on=end,
        periods=periods,
        totals=list(totals.values()),
        active_clients=links.filter(CoachClient.status == "active").count(),
        new_clients=links.filter(
            CoachClient.accepted_at >= utc_naive_to_timezone_naive(first, DEFAULT_TIMEZONE),
            CoachClient.accepted_at < utc_naive_to_timezone_naive(after, DEFAULT_TIMEZONE),
        ).count(),
        ended_clients=links.filter(
            CoachClient.ended_at >= utc_naive_to_timezone_naive(first, DEFAULT_TIMEZONE),
            CoachClient.ended_at < utc_naive_to_timezone_naive(after, DEFAULT_TIMEZONE),
        ).count(),
        completed_sessions=sessions.filter(CoachBusinessSession.status == "completed").count(),
        upcoming_sessions=sessions.filter(
            CoachBusinessSession.status == "scheduled",
            current_relationship(CoachBusinessSession),
            CoachBusinessSession.starts_at_utc
            >= local_naive_to_utc_naive_strict(datetime.combine(today, time.min), zone),
        ).count(),
    )


def _check_groups(
    db: Session,
    coach: User,
    groups: dict[int, int],
    *,
    lock: Literal["update", "share_nowait"] | None = None,
) -> None:
    if not groups:
        return
    query = (
        db.query(CoachGroup.id, CoachGroup.version)
        .filter(CoachGroup.coach_id == coach.id, CoachGroup.id.in_(groups.keys()))
        .order_by(CoachGroup.id)
    )
    if lock == "update":
        query = query.with_for_update()
    elif lock == "share_nowait":
        query = query.with_for_update(read=True, nowait=True)
    try:
        current = {row.id: row.version for row in query.all()}
    except OperationalError as exc:
        if getattr(exc.orig, "sqlstate", None) == "55P03":
            raise CoachCrmError(
                "Состав группы меняется. Проверьте получателей заново.", 409
            ) from exc
        raise
    if current != groups:
        raise CoachCrmError("Состав группы изменился. Проверьте получателей заново.", 409)


def _require_membership(db: Session, link_id: int, groups: dict[int, int]) -> None:
    if (
        groups
        and not db.query(CoachGroupMember.link_id)
        .filter(CoachGroupMember.link_id == link_id, CoachGroupMember.group_id.in_(groups.keys()))
        .first()
    ):
        raise CoachCrmError("Клиент больше не входит в группу", 409)


def check_assignment_groups(db: Session, coach: User, link_id: int, groups: dict[int, int]) -> None:
    # Assignment already holds the client lock. Group editing locks in the opposite order.
    _check_groups(db, coach, groups, lock="share_nowait")
    _require_membership(db, link_id, groups)


def _program_exclusions(
    db: Session, coach: User, client_ids: list[int], selection: BulkSelection
) -> dict[int, str]:
    reasons = {"personal": "Есть личная программа", "coach": "Есть программа тренера"}
    excluded = {
        uid: reasons.get(status, "Назначение недоступно")
        for uid, status in db.query(UserProgram.user_id, coach_program_status(coach.id)).filter(
            UserProgram.user_id.in_(client_ids), UserProgram.is_active.is_(True)
        )
    }
    required = set(selection.draft_exercise_ids or [])
    if selection.template_id is not None:
        try:
            template = get_template_for_user(db, coach, selection.template_id)
        except ProgramError as exc:
            raise CoachCrmError("Назначение недоступно", 404) from exc
        for day in template.days:
            for item in day.exercises:
                required.add(item.exercise_id)
                required.update(week.exercise_id for week in item.weekly_prescriptions)
    candidates = [uid for uid in client_ids if uid not in excluded]
    if not required or not candidates:
        return excluded
    draft = selection.draft_exercise_ids is not None
    visible = visible_exercises_by_client(
        db,
        [coach.id, *candidates] if draft else candidates,
        exercise_ids=required,
        allow_overrides_of_deleted=True,
    )
    for uid in candidates:
        # A linked client's own exercises and overrides also appear in the coach's catalog.
        if not required.issubset(visible[uid]) or (
            draft
            and any(
                exercise_id not in visible[coach.id]
                and visible[uid][exercise_id].created_by_user_id != uid
                for exercise_id in required
            )
        ):
            excluded[uid] = "Назначение недоступно"
    return excluded


def preview_bulk(db: Session, coach: User, data: BulkSelection) -> list[BulkRecipient]:
    _check_groups(db, coach, data.groups)
    ids = set(data.client_ids)
    if data.groups:
        ids.update(
            cid
            for (cid,) in db.query(CoachClient.client_user_id)
            .join(CoachGroupMember, CoachGroupMember.link_id == CoachClient.id)
            .filter(
                CoachClient.coach_user_id == coach.id,
                CoachClient.status == "active",
                CoachGroupMember.group_id.in_(data.groups.keys()),
            )
        )
    if not ids or len(ids) > 1000:
        raise CoachCrmError("Выберите от одного до тысячи получателей", 422)
    links = {
        link.client_user_id: link
        for link in db.query(CoachClient)
        .join(User, User.id == CoachClient.client_user_id)
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.client_user_id.in_(ids),
            CoachClient.status == "active",
            User.is_active.is_(True),
        )
    }
    excluded = _program_exclusions(db, coach, list(links), data) if data.action == "program" else {}
    result = []
    for cid in sorted(ids):
        link = links.get(cid)
        reason = None
        if not link:
            reason = "Нет действующей связи"
        elif data.action == "report" and link.nutrition_access is False:
            reason = "Нет доступа к питанию"
        elif cid in excluded:
            reason = excluded[cid]
        result.append(
            BulkRecipient(
                client_id=cid, link_id=link.id if link else None, eligible=not reason, reason=reason
            )
        )
    return result


def apply_bulk_target(db: Session, coach: User, data: BulkTarget) -> int:
    _check_groups(db, coach, data.groups, lock="update")
    link = (
        db.query(CoachClient)
        .join(User, User.id == CoachClient.client_user_id)
        .filter(
            CoachClient.id == data.link_id,
            CoachClient.coach_user_id == coach.id,
            CoachClient.client_user_id == data.client_id,
            CoachClient.status == "active",
            User.is_active.is_(True),
        )
        .with_for_update(of=CoachClient)
        .one_or_none()
    )
    if not link:
        raise CoachCrmError("Нет действующей связи", 403)
    _require_membership(db, link.id, data.groups)
    key = f"bulk:{data.request_key}:{link.id}"
    if data.template_id and not data.task_title:
        draft = create_communication_draft(
            db, coach, data.template_id, CommunicationDraftCreate(client_id=data.client_id), key
        )
        return int(str(draft["id"]))
    if not data.task_title or not data.due_on or data.template_id:
        raise CoachCrmError("Укажите задание и срок или выберите шаблон", 422)
    task = CoachTaskCreate(
        client_id=data.client_id,
        title=data.task_title,
        due_at=datetime.combine(data.due_on, time(18)),
        timezone=get_user_timezone_name(coach),
    )
    return create_task(db, coach, task, idempotency_key=key).id


def package_records(db: Session, coach: User, package_id: int) -> list[PackageRecord]:
    if not db.query(CoachPackage.id).filter_by(coach_user_id=coach.id, id=package_id).first():
        raise CoachCrmError("Пакет не найден", 404)
    return [
        PackageRecord.model_validate(r)
        for r in db.query(CoachPackageLedgerEntry)
        .filter_by(package_id=package_id)
        .order_by(CoachPackageLedgerEntry.id.desc())
    ]


def handle_attention(db: Session, coach: User, signal: str) -> None:
    from fitminiapp_api.services.coach_attention import build_coach_attention

    parts = signal.split(":")
    if (
        len(parts) != 3
        or parts[0]
        not in {"missed_workout", "skipped_workout", "inactive_week", "program_ending_soon"}
        or not parts[1].isascii()
        or not parts[1].isdigit()
        or len(parts[1]) > 9
    ):
        raise CoachCrmError("Сигнал недоступен", 404)
    link = (
        db.query(CoachClient)
        .filter_by(coach_user_id=coach.id, client_user_id=int(parts[1]), status="active")
        .with_for_update()
        .one_or_none()
    )
    if not link:
        raise CoachCrmError("Сигнал недоступен", 404)
    if db.get(CoachSignalReceipt, (link.id, signal)):
        return
    if not any(
        item["key"] == signal for item in build_coach_attention(db, coach, limit=100)["items"]
    ):
        raise CoachCrmError("Сигнал устарел", 409)
    db.add(CoachSignalReceipt(link_id=link.id, signal=signal))
    db.commit()
