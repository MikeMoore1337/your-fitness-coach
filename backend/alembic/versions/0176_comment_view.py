"""Remember the last workout comment version actually presented to its client."""

import sqlalchemy as sa

from alembic import op

revision = "0176_comment_view"
down_revision = "0175_goal_baseline"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable column without backfill. Keep on application rollback. "
    "Stop writers before downgrade and preserve existing read receipts."
)


def upgrade() -> None:
    op.add_column("workout_comments", sa.Column("viewed_version", sa.Integer(), nullable=True))


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM workout_comments WHERE viewed_version IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Cannot discard comment views")
    op.drop_column("workout_comments", "viewed_version")
