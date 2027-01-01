"""Remember the confirmed historical source of a strength goal baseline."""

import sqlalchemy as sa

from alembic import op

revision = "0175_goal_baseline"
down_revision = "0174_exercise_title"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable column without backfill. Keep it on application rollback. "
    "Stop writers before downgrade. Never discard historical values."
)


def upgrade() -> None:
    op.add_column(
        "personal_goal_versions", sa.Column("baseline_set_id", sa.Integer(), nullable=True)
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM personal_goal_versions WHERE baseline_set_id IS NOT NULL LIMIT 1"
            )
        )
        .first()
    ):
        raise RuntimeError("Cannot discard baseline_set_id values")
    op.drop_column("personal_goal_versions", "baseline_set_id")
