"""Remember the chosen nutrition day independently of the frozen review."""

import sqlalchemy as sa

from alembic import op

revision = "0173_weekly_diary_date"
down_revision = "0172_hold_assistance"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable date, no rewrite or backfill. Retain it on application rollback. "
    "Stop writes before schema rollback. Downgrade refuses to discard selected dates."
)


def upgrade() -> None:
    op.add_column(
        "weekly_check_ins", sa.Column("progress_action_diary_date", sa.Date(), nullable=True)
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM weekly_check_ins WHERE progress_action_diary_date IS NOT NULL LIMIT 1"
            )
        )
        .first()
    ):
        raise RuntimeError("Cannot discard selected nutrition days")
    op.drop_column("weekly_check_ins", "progress_action_diary_date")
