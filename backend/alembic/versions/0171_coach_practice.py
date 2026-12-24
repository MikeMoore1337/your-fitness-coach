"""Coach service windows and dated payment records."""

import sqlalchemy as sa

from alembic import op

revision = "0171_coach_practice"
down_revision = "0170_coach_groups"
branch_labels = None
depends_on = None
online_rollout_phase = "expand"
online_rollout_notes = "New coach tables only. Retain the tables on application rollback and correct forward after writes."


def upgrade() -> None:
    op.create_table(
        "coach_periods",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "coach_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("link_id", sa.Integer(), sa.ForeignKey("coach_clients.id", ondelete="SET NULL")),
        sa.Column(
            "payment_id",
            sa.Integer(),
            sa.ForeignKey("coach_payments.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("service", sa.String(100), nullable=False),
        sa.Column("service_key", sa.String(300), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("request_key", sa.String(100), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("reminder_seen", sa.Boolean(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("starts_on <= ends_on", name="ck_coach_period_dates"),
        sa.UniqueConstraint("coach_id", "request_key", name="uq_coach_period_key"),
    )
    op.create_index(
        "ix_coach_period_service",
        "coach_periods",
        ["coach_id", "link_id", "service_key", "ends_on"],
    )
    op.create_table(
        "coach_movements",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "period_id",
            sa.Integer(),
            sa.ForeignKey("coach_periods.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("request_key", sa.String(100), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("occurred_on", sa.Date(), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(500)),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("amount_minor > 0", name="ck_coach_movement_positive"),
        sa.CheckConstraint(
            "kind IN ('receipt','refund','correction')", name="ck_coach_movement_kind"
        ),
        sa.UniqueConstraint("period_id", "request_key", name="uq_coach_movement_key"),
    )
    op.create_index("ix_coach_movement_date", "coach_movements", ["period_id", "occurred_on"])

    op.create_table(
        "coach_signal_receipts",
        sa.Column(
            "link_id",
            sa.Integer(),
            sa.ForeignKey("coach_clients.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("signal", sa.String(96), primary_key=True),
        sa.Column("handled_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("coach_signal_receipts")
    op.drop_table("coach_movements")
    op.drop_table("coach_periods")
