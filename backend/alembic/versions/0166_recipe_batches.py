"""Optional measured batch basis on an immutable recipe snapshot."""

import sqlalchemy as sa

from alembic import op

revision = "0166_recipe_batches"
down_revision = "0165_cardio_templates"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "Nullable metadata only. Legacy recipes remain editable. Enable batch writes only after rollout."


def upgrade() -> None:
    op.add_column("recipes", sa.Column("batch_basis", sa.String(12), nullable=True))


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM recipes WHERE batch_basis IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Measured batches exist. Preserve the column and roll forward.")
    op.drop_column("recipes", "batch_basis")
