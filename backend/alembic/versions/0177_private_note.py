"""Scope new private notes and keep unfinished reviews pending."""

import sqlalchemy as sa

from alembic import op

revision = "0177_private_note"
down_revision = "0176_comment_view"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = (
    "Nullable columns without backfill. Keep on application rollback. "
    "Stop writers and preserve all populated records before downgrade."
)


def upgrade() -> None:
    op.add_column("coach_check_in_reviews", sa.Column("note_only", sa.Boolean(), nullable=True))
    op.add_column(
        "coach_check_in_reviews", sa.Column("relationship_id", sa.Integer(), nullable=True)
    )


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM coach_check_in_reviews WHERE note_only IS NOT NULL OR relationship_id IS NOT NULL LIMIT 1"
            )
        )
        .first()
    ):
        raise RuntimeError("Cannot discard 0177_private_note data")
    op.drop_column("coach_check_in_reviews", "relationship_id")
    op.drop_column("coach_check_in_reviews", "note_only")
