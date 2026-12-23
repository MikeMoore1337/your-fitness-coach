"""Retain the selected shopping period. Legacy lists cover seven days."""

import sqlalchemy as sa

from alembic import op

revision = "0167_grocery_range"
down_revision = "0166_recipe_batches"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "Nullable end date only. Legacy lists retain seven days. Enable custom ranges after rollout."


def upgrade() -> None:
    op.add_column("grocery_lists", sa.Column("range_end", sa.Date(), nullable=True))


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM grocery_lists WHERE range_end IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Custom shopping periods still exist")
    op.drop_column("grocery_lists", "range_end")
