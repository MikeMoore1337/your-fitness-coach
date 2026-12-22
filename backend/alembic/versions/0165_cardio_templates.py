"""Private, revisioned interval template libraries."""

import sqlalchemy as sa

from alembic import op

revision = "0165_cardio_templates"
down_revision = "0164_cardio_stage_kinds"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "New table only. Existing accounts have an empty library until first save."


def upgrade() -> None:
    op.create_table(
        "cardio_template_libraries",
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("templates", sa.JSON(), nullable=False),
        sa.CheckConstraint("revision > 0", name="ck_cardio_library_revision"),
    )


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM cardio_template_libraries LIMIT 1")).first():
        raise RuntimeError("Cannot discard saved cardio libraries")
    op.drop_table("cardio_template_libraries")
