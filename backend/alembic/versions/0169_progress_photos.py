"""Private progress photos and pending object deletions."""

import sqlalchemy as sa

from alembic import op

revision = "0169_progress_photos"
down_revision = "0168_personal_goals"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "New isolated table only. Deploy readers and writers after migrations. Retain the table on application rollback."


def upgrade() -> None:
    op.create_table(
        "progress_photos",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("pose", sa.String(8), nullable=False),
        sa.Column("consented_at", sa.DateTime(), nullable=False),
        sa.Column(
            "link_id",
            sa.Integer(),
            sa.ForeignKey("coach_clients.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("accepted_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_progress_photos_owner_day", "progress_photos", ["user_id", "day"])
    op.create_table("pending_photo_deletions", sa.Column("id", sa.String(36), primary_key=True))


def downgrade() -> None:
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT id FROM progress_photos UNION ALL SELECT id FROM pending_photo_deletions LIMIT 1"
            )
        )
        .first()
    ):
        raise RuntimeError("Retain private photos and roll forward")
    op.drop_table("pending_photo_deletions")
    op.drop_table("progress_photos")
