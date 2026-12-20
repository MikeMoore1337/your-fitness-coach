"""Explicit client-facing feedback, scoped to one accepted relationship."""

import sqlalchemy as sa

from alembic import op

revision = "0160_client_feedback"
down_revision = "0159_nutrition_meal_notes"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "Add empty feedback table. No existing trainer data is published."


def upgrade() -> None:
    op.create_table(
        "client_check_in_feedback",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "relationship_id",
            sa.Integer(),
            sa.ForeignKey("coach_clients.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "check_in_id",
            sa.Integer(),
            sa.ForeignKey("weekly_check_ins.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("response", sa.Text()),
        sa.Column("task_title", sa.String(240)),
        sa.Column("due_at", sa.DateTime()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("completed_at", sa.DateTime()),
        sa.UniqueConstraint("relationship_id", "check_in_id", name="uq_feedback_relationship_week"),
        sa.CheckConstraint("(task_title IS NULL) = (due_at IS NULL)", name="ck_feedback_deadline"),
    )


def downgrade() -> None:
    op.drop_table("client_check_in_feedback")
