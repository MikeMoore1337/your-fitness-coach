"""Time-limited services and immutable cash movements for the coach's own records."""

from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from fitminiapp_api.core.timezone import now_msk_naive
from fitminiapp_api.db.base import Base


class CoachPeriod(Base):
    __tablename__ = "coach_periods"
    __table_args__ = (
        CheckConstraint("starts_on <= ends_on", name="ck_coach_period_dates"),
        UniqueConstraint("coach_id", "request_key", name="uq_coach_period_key"),
        Index("ix_coach_period_service", "coach_id", "link_id", "service_key", "ends_on"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    coach_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    link_id: Mapped[int | None] = mapped_column(ForeignKey("coach_clients.id", ondelete="SET NULL"))
    payment_id: Mapped[int] = mapped_column(
        ForeignKey("coach_payments.id", ondelete="CASCADE"), unique=True
    )
    service: Mapped[str] = mapped_column(String(100))
    service_key: Mapped[str] = mapped_column(String(300))
    starts_on: Mapped[date]
    ends_on: Mapped[date]
    request_key: Mapped[str] = mapped_column(String(100))
    fingerprint: Mapped[str] = mapped_column(String(64))
    reminder_seen: Mapped[bool] = mapped_column(default=False)
    version: Mapped[int] = mapped_column(default=1)


class CoachMovement(Base):
    __tablename__ = "coach_movements"
    __table_args__ = (
        CheckConstraint("amount_minor > 0", name="ck_coach_movement_positive"),
        CheckConstraint("kind IN ('receipt','refund','correction')", name="ck_coach_movement_kind"),
        UniqueConstraint("period_id", "request_key", name="uq_coach_movement_key"),
        Index("ix_coach_movement_date", "period_id", "occurred_on"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    period_id: Mapped[int] = mapped_column(ForeignKey("coach_periods.id", ondelete="CASCADE"))
    request_key: Mapped[str] = mapped_column(String(100))
    kind: Mapped[str] = mapped_column(String(12))
    occurred_on: Mapped[date]
    amount_minor: Mapped[int]
    note: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(default=now_msk_naive)


class CoachSignalReceipt(Base):
    __tablename__ = "coach_signal_receipts"
    link_id: Mapped[int] = mapped_column(
        ForeignKey("coach_clients.id", ondelete="CASCADE"), primary_key=True
    )
    signal: Mapped[str] = mapped_column(String(96), primary_key=True)
    handled_at: Mapped[datetime] = mapped_column(default=now_msk_naive)
