from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from fitminiapp_api.db.base import Base


class ProgressPhoto(Base):
    __tablename__ = "progress_photos"
    __table_args__ = (Index("ix_progress_photos_owner_day", "user_id", "day"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    day: Mapped[date] = mapped_column(Date, nullable=False)
    pose: Mapped[str] = mapped_column(String(8), nullable=False)
    consented_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    link_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("coach_clients.id", ondelete="SET NULL"), nullable=True
    )
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PendingPhotoDeletion(Base):
    __tablename__ = "pending_photo_deletions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
