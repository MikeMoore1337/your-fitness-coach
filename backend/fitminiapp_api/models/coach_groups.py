from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from fitminiapp_api.db.base import Base


class CoachGroup(Base):
    __tablename__ = "coach_groups"
    __table_args__ = (UniqueConstraint("coach_id", "name_key", name="uq_coach_group_name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    coach_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(80))
    name_key: Mapped[str] = mapped_column(String(240))
    version: Mapped[int] = mapped_column(default=1)


class CoachGroupMember(Base):
    __tablename__ = "coach_group_members"
    group_id: Mapped[int] = mapped_column(
        ForeignKey("coach_groups.id", ondelete="CASCADE"), primary_key=True
    )
    link_id: Mapped[int] = mapped_column(
        ForeignKey("coach_clients.id", ondelete="CASCADE"), primary_key=True, index=True
    )
