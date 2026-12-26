"""Timed holds and anonymous hourly counters."""

import sqlalchemy as sa

from alembic import op

revision = "0172_hold_assistance"
down_revision = "0171_coach_practice"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable seconds and a new aggregate table. Retain both on application rollback."
)


def upgrade() -> None:
    op.add_column("user_workout_sets", sa.Column("hold_seconds", sa.Integer(), nullable=True))
    op.create_table(
        "assistance_counts",
        sa.Column("hour", sa.DateTime(), primary_key=True),
        sa.Column("metric", sa.String(48), primary_key=True),
        sa.Column("total", sa.BigInteger(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("assistance_counts")
    op.drop_column("user_workout_sets", "hold_seconds")
