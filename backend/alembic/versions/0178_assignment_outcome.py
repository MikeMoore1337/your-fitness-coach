"""Keep the explicit exercise instance and the independent coach decision."""

import sqlalchemy as sa

from alembic import op

revision = "0178_assignment_outcome"
down_revision = "0177_private_note"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable columns without backfill. Keep on application rollback. "
    "Stop writers and preserve all populated records before downgrade."
)


def upgrade() -> None:
    op.add_column(
        "client_check_in_feedback",
        sa.Column("target_workout_exercise_id", sa.Integer(), nullable=True),
    )
    op.add_column(
        "client_check_in_feedback", sa.Column("target_exercise_id", sa.Integer(), nullable=True)
    )
    op.add_column(
        "client_check_in_feedback", sa.Column("verified_at", sa.DateTime(), nullable=True)
    )
    op.add_column(
        "client_check_in_feedback",
        sa.Column("verified_for_check_in_id", sa.Integer(), nullable=True),
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM client_check_in_feedback WHERE target_workout_exercise_id IS NOT NULL OR target_exercise_id IS NOT NULL OR verified_at IS NOT NULL OR verified_for_check_in_id IS NOT NULL LIMIT 1"
            )
        )
        .first()
    ):
        raise RuntimeError("Cannot discard 0178_assignment_outcome data")
    op.drop_column("client_check_in_feedback", "verified_for_check_in_id")
    op.drop_column("client_check_in_feedback", "verified_at")
    op.drop_column("client_check_in_feedback", "target_exercise_id")
    op.drop_column("client_check_in_feedback", "target_workout_exercise_id")
