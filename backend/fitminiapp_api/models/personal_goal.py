from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from fitminiapp_api.core.timezone import now_msk_naive
from fitminiapp_api.db.base import Base


class PersonalGoalVersion(Base):
    __tablename__ = "personal_goal_versions"
    __table_args__ = (
        CheckConstraint(
            "version > 0 AND baseline >= 0 AND target > 0 AND deadline >= started_on",
            name="ck_personal_goal_bounds",
        ),
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    goal_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    version: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(100))
    metric: Mapped[str] = mapped_column(String(32))
    baseline: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    target: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    baseline_set_id: Mapped[int | None] = mapped_column(nullable=True)
    started_on: Mapped[date] = mapped_column(Date)
    deadline: Mapped[date] = mapped_column(Date)
    exercise_id: Mapped[int | None]
    condition_value: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    archived: Mapped[bool]
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_msk_naive)
