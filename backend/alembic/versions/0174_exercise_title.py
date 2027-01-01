"""Keep the exercise name recorded at completion or import."""

import sqlalchemy as sa

from alembic import op

revision = "0174_exercise_title"
down_revision = "0173_weekly_diary_date"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable column without backfill. Keep it on application rollback. "
    "Stop writers before downgrade. Never discard historical values."
)


def upgrade() -> None:
    op.add_column(
        "user_workout_exercises", sa.Column("completed_title", sa.String(128), nullable=True)
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM user_workout_exercises WHERE completed_title IS NOT NULL LIMIT 1"
            )
        )
        .first()
    ):
        raise RuntimeError("Cannot discard completed_title values")
    op.drop_column("user_workout_exercises", "completed_title")
