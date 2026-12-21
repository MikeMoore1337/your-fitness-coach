"""Allow completed intervals shorter than one minute."""

import sqlalchemy as sa

from alembic import op

revision = "0162_cardio_duration"
down_revision = "0161_cardio_intervals"
branch_labels = None
depends_on = None
online_rollout_phase = "constraint_swap"
online_rollout_notes = "Keep the manual duration range, allow zero full minutes for intervals only. Limit lock wait to 3s and validation to 30s."
online_rollout_constraint_table = "cardio_sessions"
online_rollout_constraint_name = "ck_cardio_sessions_duration_minutes"
online_rollout_lock_timeout_seconds = 3
online_rollout_statement_timeout_seconds = 30


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '3s'")
        op.execute("SET LOCAL statement_timeout = '30s'")
        op.execute(
            "ALTER TABLE cardio_sessions DROP CONSTRAINT IF EXISTS ck_cardio_sessions_duration_minutes, ADD CONSTRAINT ck_cardio_sessions_duration_minutes CHECK ((interval_seconds IS NULL AND duration_minutes BETWEEN 1 AND 600) OR (interval_seconds IS NOT NULL AND duration_minutes BETWEEN 0 AND 600 AND status = 'completed')) NOT VALID"
        )
        op.execute(
            "ALTER TABLE cardio_sessions VALIDATE CONSTRAINT ck_cardio_sessions_duration_minutes"
        )
    elif bind.dialect.name == "sqlite":
        with op.batch_alter_table("cardio_sessions") as batch:
            batch.drop_constraint("ck_cardio_sessions_duration_minutes", type_="check")
            batch.create_check_constraint(
                "ck_cardio_sessions_duration_minutes",
                "(interval_seconds IS NULL AND duration_minutes BETWEEN 1 AND 600) OR (interval_seconds IS NOT NULL AND duration_minutes BETWEEN 0 AND 600 AND status = 'completed')",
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
    with op.batch_alter_table("cardio_sessions") as batch:
        batch.drop_constraint("ck_cardio_sessions_duration_minutes", type_="check")
        batch.create_check_constraint(
            "ck_cardio_sessions_duration_minutes", "duration_minutes BETWEEN 1 AND 600"
        )
