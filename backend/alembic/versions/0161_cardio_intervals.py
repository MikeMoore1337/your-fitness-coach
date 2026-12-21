"""Preserve actual cardio intervals without changing manual history."""

import sqlalchemy as sa

from alembic import op

revision = "0161_cardio_intervals"
down_revision = "0160_client_feedback"
branch_labels = None
depends_on = None

online_rollout_phase = "expand"
online_rollout_notes = (
    "One nullable JSON column without default or backfill. Existing manual rows remain NULL."
)


def upgrade() -> None:
    op.add_column(
        "cardio_sessions", sa.Column("interval_seconds", sa.JSON(none_as_null=True), nullable=True)
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text("SELECT 1 FROM cardio_sessions WHERE interval_seconds IS NOT NULL LIMIT 1")
        )
        .first()
    ):
        raise RuntimeError("Cannot discard recorded cardio intervals")
    op.drop_column("cardio_sessions", "interval_seconds")
