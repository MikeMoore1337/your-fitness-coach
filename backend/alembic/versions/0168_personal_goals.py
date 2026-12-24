"""Append-only personal measurement goals."""

import sqlalchemy as sa

from alembic import op

revision = "0168_personal_goals"
down_revision = "0167_grocery_range"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "New isolated table only. Deploy readers and writers after migrations. Retain the table on application rollback."


def upgrade() -> None:
    op.create_table(
        "personal_goal_versions",
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("goal_id", sa.String(36), primary_key=True),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("metric", sa.String(32), nullable=False),
        sa.Column("baseline", sa.Numeric(8, 2), nullable=False),
        sa.Column("target", sa.Numeric(8, 2), nullable=False),
        sa.Column("started_on", sa.Date(), nullable=False),
        sa.Column("deadline", sa.Date(), nullable=False),
        sa.Column("exercise_id", sa.Integer(), nullable=True),
        sa.Column("condition_value", sa.Numeric(8, 2), nullable=True),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "version > 0 AND baseline >= 0 AND target > 0 AND deadline >= started_on",
            name="ck_personal_goal_bounds",
        ),
    )


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM personal_goal_versions LIMIT 1")).first():
        raise RuntimeError("Retain personal goal history and roll forward")
    op.drop_table("personal_goal_versions")
