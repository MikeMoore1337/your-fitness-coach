"""Preserve actual stage roles alongside legacy seconds."""

import sqlalchemy as sa

from alembic import op

revision = "0164_cardio_stage_kinds"
down_revision = "0163_app_focus"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable stage kinds. Legacy intervals retain NULL and alternating work/rest."
)


def upgrade() -> None:
    op.add_column(
        "cardio_sessions", sa.Column("interval_kinds", sa.JSON(none_as_null=True), nullable=True)
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM cardio_sessions WHERE interval_kinds IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Cannot discard recorded cardio stage kinds")
    op.drop_column("cardio_sessions", "interval_kinds")
