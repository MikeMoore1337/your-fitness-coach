"""Persist the preferred application focus without changing access rights."""

import sqlalchemy as sa

from alembic import op

revision = "0163_app_focus"
down_revision = "0162_cardio_duration"
branch_labels = None
depends_on = None

online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable preference without default or backfill. Legacy accounts retain NULL."
)


def upgrade() -> None:
    op.add_column("users", sa.Column("app_focus", sa.String(16), nullable=True))


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM users WHERE app_focus IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Cannot discard saved application preferences")
    op.drop_column("users", "app_focus")
