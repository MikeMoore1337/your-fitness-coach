import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations

from alembic import command


def test_utc_completion_migration_preserves_existing_and_blocks_data_loss():
    path = Path(__file__).resolve().parents[1] / "alembic/versions/0134_workout_completed_at_utc.py"
    spec = importlib.util.spec_from_file_location("activity_heatmap_migration", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE user_workouts (id INTEGER PRIMARY KEY)"))
        connection.execute(sa.text("INSERT INTO user_workouts (id) VALUES (1)"))
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        assert (
            connection.execute(sa.text("SELECT completed_at_utc FROM user_workouts")).scalar()
            is None
        )
        connection.execute(
            sa.text("UPDATE user_workouts SET completed_at_utc = '2026-03-08 04:30:00'")
        )
        with pytest.raises(RuntimeError, match="Cannot discard"):
            migration.downgrade()
        assert connection.execute(sa.text("SELECT completed_at_utc FROM user_workouts")).scalar()
    engine.dispose()


def test_nutrition_target_migration_preserves_existing_and_blocks_data_loss():
    path = Path(__file__).resolve().parents[1] / "alembic/versions/0173_weekly_diary_date.py"
    spec = importlib.util.spec_from_file_location("weekly_diary_migration", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE weekly_check_ins (id INTEGER PRIMARY KEY)"))
        connection.execute(sa.text("INSERT INTO weekly_check_ins (id) VALUES (1)"))
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        assert (
            connection.execute(
                sa.text("SELECT progress_action_diary_date FROM weekly_check_ins")
            ).scalar()
            is None
        )
        connection.execute(
            sa.text("UPDATE weekly_check_ins SET progress_action_diary_date = '2026-03-08'")
        )
        with pytest.raises(RuntimeError, match="Cannot discard"):
            migration.downgrade()
        assert connection.execute(
            sa.text("SELECT progress_action_diary_date FROM weekly_check_ins")
        ).scalar()
    engine.dispose()


@pytest.mark.parametrize(
    "starting_revision", ["0134_workout_completed_at_utc", "0136_program_week_unbounded"]
)
def test_activity_and_cycle_migrations_converge_without_rewriting_facts(starting_revision, request):
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    engine = sa.create_engine("sqlite:///:memory:")
    request.addfinalizer(engine.dispose)
    with engine.connect() as connection:
        for statement in (
            "CREATE TABLE weekly_check_ins (id INTEGER PRIMARY KEY, summary TEXT NOT NULL)",
            "INSERT INTO weekly_check_ins VALUES (1, 'frozen')",
            "CREATE TABLE coach_check_in_reviews (id INTEGER PRIMARY KEY)",
            "CREATE TABLE workout_comments (id INTEGER PRIMARY KEY)",
            "INSERT INTO workout_comments VALUES (1)",
            "CREATE TABLE grocery_lists (id INTEGER PRIMARY KEY)",
            "CREATE TABLE recipes (id INTEGER PRIMARY KEY, final_weight_g NUMERIC)",
            "INSERT INTO recipes VALUES (1, 840)",
            "CREATE TABLE program_templates (id INTEGER PRIMARY KEY, default_duration_weeks INTEGER)",
            "CREATE TABLE program_imports (id VARCHAR(36) PRIMARY KEY, status VARCHAR(16) NOT NULL)",
            "CREATE TABLE program_template_exercise_weeks (id INTEGER PRIMARY KEY, week_number INTEGER CONSTRAINT ck_program_template_exercise_weeks_number CHECK (week_number >= 1 AND week_number <= 24))",
            "CREATE TABLE user_programs (id INTEGER PRIMARY KEY)",
            "CREATE TABLE nutrition_targets (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL)",
            "CREATE TABLE foods (id INTEGER PRIMARY KEY, catalog_identity VARCHAR(512), food_type TEXT, source_name TEXT, status TEXT NOT NULL, energy_kcal_per_100g NUMERIC, protein_g_per_100g NUMERIC, fat_g_per_100g NUMERIC, carbs_g_per_100g NUMERIC, canonical_complete BOOLEAN, canonical_facts JSON, nutrition_basis_kind TEXT, standard_serving_amount NUMERIC, standard_serving_unit TEXT, CONSTRAINT ck_foods_active_nutrients CHECK (status <> 'active' OR (energy_kcal_per_100g IS NOT NULL AND protein_g_per_100g IS NOT NULL AND fat_g_per_100g IS NOT NULL AND carbs_g_per_100g IS NOT NULL)))",
            "CREATE TABLE user_workouts (id INTEGER PRIMARY KEY, user_program_id INTEGER NOT NULL, week_number INTEGER NOT NULL, day_number INTEGER NOT NULL, status TEXT, completed_at TEXT)",
            "CREATE TABLE user_workout_exercises (id INTEGER PRIMARY KEY, prescribed_sets INTEGER NOT NULL, prescribed_reps VARCHAR(32) NOT NULL, rest_seconds INTEGER NOT NULL)",
            "CREATE TABLE cardio_sessions (id INTEGER PRIMARY KEY, status TEXT NOT NULL, duration_minutes INTEGER NOT NULL, CONSTRAINT ck_cardio_sessions_duration_minutes CHECK (duration_minutes BETWEEN 1 AND 600))",
            "INSERT INTO cardio_sessions VALUES (1, 'completed', 35)",
            "CREATE TABLE users (id INTEGER PRIMARY KEY)",
            "CREATE TABLE coach_clients (id INTEGER PRIMARY KEY)",
            "CREATE TABLE user_workout_sets (id INTEGER PRIMARY KEY, actual_weight NUMERIC, actual_reps INTEGER, is_completed BOOLEAN)",
            "CREATE TABLE user_profiles (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL)",
            "INSERT INTO program_templates VALUES (1, 16)",
            "INSERT INTO program_imports VALUES ('existing-import', 'confirmed')",
            "INSERT INTO program_template_exercise_weeks VALUES (1, 1)",
            "INSERT INTO user_programs VALUES (1)",
            "INSERT INTO user_workouts VALUES (1, 1, 1, 1, 'completed', '2026-08-01 12:00:00')",
            "INSERT INTO user_workout_sets VALUES (1, 42.25, 8, 1)",
            "INSERT INTO user_profiles VALUES (1, 7)",
        ):
            connection.exec_driver_sql(statement)
        connection.commit()
        config.attributes["connection"] = connection
        command.stamp(config, "0133_profile_height_numeric")
        connection.commit()
        command.upgrade(config, starting_revision)
        connection.commit()
        activity_first = starting_revision == "0134_workout_completed_at_utc"
        if activity_first:
            connection.exec_driver_sql(
                "UPDATE user_workouts SET completed_at_utc = '2026-08-01 09:00:00'"
            )
        else:
            connection.exec_driver_sql(
                "UPDATE user_workouts SET source_cycle_week=1, cycle_iteration=2, plan_revision_number=3"
            )
            connection.exec_driver_sql("UPDATE user_workout_sets SET plan_version=3")
        connection.commit()
        command.upgrade(config, "head")
        connection.commit()
        assert connection.exec_driver_sql("SELECT version_num FROM alembic_version").all() == [
            ("0178_assignment_outcome",)
        ]
        assert connection.exec_driver_sql("SELECT viewed_version FROM workout_comments").one() == (
            None,
        )
        assert connection.exec_driver_sql(
            "SELECT summary, progress_action_diary_date FROM weekly_check_ins"
        ).one() == ("frozen", None)
        assert connection.exec_driver_sql(
            "SELECT final_weight_g, batch_basis FROM recipes"
        ).one() == (840, None)
        assert connection.exec_driver_sql(
            "SELECT duration_minutes, interval_seconds FROM cardio_sessions"
        ).one() == (35, None)
        assert connection.exec_driver_sql(
            "SELECT status, self_assigned_program_id, self_assignment_request_hash FROM program_imports"
        ).one() == ("confirmed", None, None)
        assert (
            connection.exec_driver_sql("SELECT schedule_mode FROM user_programs").scalar_one()
            is None
        )
        assert connection.exec_driver_sql(
            "SELECT user_id, equipment_profiles, active_equipment_profile_id, equipment_profiles_revision FROM user_profiles"
        ).one() == (7, None, None, None)
        assert connection.exec_driver_sql(
            "SELECT status, completed_at, completed_at_utc, source_cycle_week, cycle_iteration, plan_revision_number FROM user_workouts"
        ).one() == (
            "completed",
            "2026-08-01 12:00:00",
            "2026-08-01 09:00:00" if activity_first else None,
            None if activity_first else 1,
            None if activity_first else 2,
            None if activity_first else 3,
        )
        assert connection.exec_driver_sql(
            "SELECT actual_weight, actual_reps, is_completed, plan_version, execution_mode, first_side FROM user_workout_sets"
        ).one() == (42.25, 8, 1, None if activity_first else 3, None, None)
        assert (
            connection.exec_driver_sql("SELECT COUNT(*) FROM user_workout_set_sides").scalar() == 0
        )
