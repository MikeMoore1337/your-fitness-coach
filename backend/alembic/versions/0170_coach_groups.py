"""Private coach groups tied to individual relationships."""

import sqlalchemy as sa

from alembic import op

revision = "0170_coach_groups"
down_revision = "0169_progress_photos"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "Create isolated group and membership tables before deploying the API. Retain both tables on application rollback."


def upgrade() -> None:
    op.create_table(
        "coach_groups",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "coach_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("name_key", sa.String(240), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.UniqueConstraint("coach_id", "name_key", name="uq_coach_group_name"),
    )
    op.create_table(
        "coach_group_members",
        sa.Column(
            "group_id",
            sa.Integer(),
            sa.ForeignKey("coach_groups.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "link_id",
            sa.Integer(),
            sa.ForeignKey("coach_clients.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )
    op.create_index("ix_coach_group_members_link_id", "coach_group_members", ["link_id"])


def downgrade() -> None:
    op.drop_table("coach_group_members")
    op.drop_table("coach_groups")
