"""Anonymous hourly counts. No actor, input, outcome content or request identifier."""

from datetime import timedelta

from sqlalchemy import delete, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import now_msk_naive
from fitminiapp_api.db.session import SessionLocal
from fitminiapp_api.models.audit import AssistanceCount as Count


def record_count(metric: str, amount: int = 1) -> None:
    hour = now_msk_naive().replace(minute=0, second=0, microsecond=0)
    try:
        with SessionLocal.begin() as db:
            db.execute(text("SET LOCAL lock_timeout = '250ms'"))
            db.execute(delete(Count).where(Count.hour < hour - timedelta(hours=23)))
            db.execute(
                insert(Count)
                .values(hour=hour, metric=metric, total=amount)
                .on_conflict_do_update(
                    index_elements=[Count.hour, Count.metric], set_={"total": Count.total + amount}
                )
            )
    except SQLAlchemyError:
        # Optional observations must not change an admission or save outcome.
        return


def observations(db: Session) -> dict[str, int]:
    hour = now_msk_naive().replace(minute=0, second=0, microsecond=0)
    rows = db.execute(
        select(Count.metric, func.sum(Count.total))
        .where(Count.hour.between(hour - timedelta(hours=23), hour))
        .group_by(Count.metric)
    )
    return {key: int(value) for key, value in rows}
