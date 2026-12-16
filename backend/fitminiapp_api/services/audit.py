from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from fitminiapp_api.models.audit import AuditEvent

AUDIT_RETENTION_BATCH_SIZE = 500
logger = logging.getLogger(__name__)


def record_audit_event(
    db: Session,
    *,
    action: str,
    resource_type: str,
    actor_user_id: int | None = None,
    target_user_id: int | None = None,
    resource_id: int | str | None = None,
    details: Mapping[str, object] | None = None,
) -> AuditEvent:
    """Stage an append-only event in the caller's current transaction."""

    event = AuditEvent(
        actor_user_id=actor_user_id,
        target_user_id=target_user_id,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        details=dict(details or {}),
    )
    db.add(event)
    return event


def import_attempt_id(raw: str | None) -> tuple[str, bool]:
    """Accept only random UUIDs; never persist arbitrary client-provided text."""
    try:
        value = UUID(raw or "")
    except ValueError, AttributeError:
        return str(uuid4()), False
    if value.version != 4 or str(value) != raw:
        return str(uuid4()), False
    return str(value), True


def record_import_attempt(
    db: Session,
    *,
    actor_user_id: int,
    kind: str,
    attempt_id: str,
    keyed: bool,
    outcome: str,
    draft_id: str | None = None,
    source: str = "server",
) -> AuditEvent:
    """Stage a content-free observed import result in the existing audit ledger."""
    if kind not in {"program", "nutrition", "workout_history", "shared_program"}:
        raise ValueError("unsupported import kind")
    if outcome not in {"preview", "rejected", "completed", "duplicate"}:
        raise ValueError("unsupported import outcome")
    if source not in {"server", "client_validation"}:
        raise ValueError("unsupported import event source")
    details: dict[str, object] = {"kind": kind, "keyed": keyed, "outcome": outcome}
    if source != "server":
        details["source"] = source
    if draft_id is not None:
        details["draft_id"] = str(UUID(draft_id))
    event = record_audit_event(
        db,
        action="import_measurement.attempt",
        resource_type="import_attempt",
        actor_user_id=actor_user_id,
        resource_id=attempt_id,
        details=details,
    )
    event.created_at = datetime.now(UTC).replace(tzinfo=None)
    return event


def record_import_confirmation(
    db: Session, *, actor_user_id: int, kind: str, draft_id: str
) -> AuditEvent:
    """Record only a server-confirmed outcome with an explicit UTC timestamp."""
    if kind not in {
        "program",
        "nutrition_diary",
        "nutrition_history",
        "nutrition_catalog",
        "workout_history",
    }:
        raise ValueError("unsupported import confirmation kind")
    event = record_audit_event(
        db,
        action="import_measurement.confirmed",
        resource_type=kind,
        actor_user_id=actor_user_id,
        resource_id=str(UUID(draft_id)),
    )
    event.created_at = datetime.now(UTC).replace(tzinfo=None)
    return event


def record_rejected_import(
    db: Session,
    *,
    actor_user_id: int,
    kind: str,
    attempt_id: str,
    keyed: bool,
    source: str = "server",
) -> None:
    """Record rejection after rollback without changing the user-facing failure."""
    try:
        record_import_attempt(
            db,
            actor_user_id=actor_user_id,
            kind=kind,
            attempt_id=attempt_id,
            keyed=keyed,
            outcome="rejected",
            source=source,
        )
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        logger.warning("import_measurement_rejection_unavailable")


def record_duplicate_import(
    db: Session,
    *,
    actor_user_id: int,
    kind: str,
    attempt_id: str,
    keyed: bool,
) -> None:
    """Record an already-existing result without making telemetry a user-facing gate."""
    try:
        record_import_attempt(
            db,
            actor_user_id=actor_user_id,
            kind=kind,
            attempt_id=attempt_id,
            keyed=keyed,
            outcome="duplicate",
        )
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        logger.warning("import_measurement_duplicate_unavailable")


def prune_audit_events(
    db: Session,
    *,
    retention_days: int,
    now: datetime | None = None,
    batch_size: int = AUDIT_RETENTION_BATCH_SIZE,
) -> int:
    """Delete one bounded batch of expired pseudonymous audit history."""

    current = now or datetime.now(UTC).replace(tzinfo=None)
    cutoff = current - timedelta(days=retention_days)
    event_ids = [
        event_id
        for (event_id,) in (
            db.query(AuditEvent.id)
            .filter(AuditEvent.created_at < cutoff)
            .order_by(AuditEvent.created_at.asc(), AuditEvent.id.asc())
            .limit(batch_size)
            .all()
        )
    ]
    if not event_ids:
        return 0
    return int(
        db.query(AuditEvent).filter(AuditEvent.id.in_(event_ids)).delete(synchronize_session=False)
    )
