import runpy
import subprocess
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy
from alembic.config import Config
from alembic.script import ScriptDirectory


def test_alembic_env_accepts_percent_encoded_database_url(monkeypatch) -> None:
    from alembic import context
    from fitminiapp_api.core import config as app_config

    root = Path(__file__).resolve().parents[2]
    captured: dict[str, str] = {}
    fake_config = SimpleNamespace(
        config_file_name=None,
        config_ini_section="alembic",
        set_main_option=lambda key, value: captured.setdefault(key, value),
        get_main_option=lambda key: captured[key],
    )
    monkeypatch.setattr(context, "config", fake_config, raising=False)
    monkeypatch.setattr(context, "is_offline_mode", lambda: True)
    monkeypatch.setattr(context, "configure", lambda **_kwargs: None)
    monkeypatch.setattr(context, "begin_transaction", nullcontext)
    monkeypatch.setattr(context, "run_migrations", lambda: None)
    monkeypatch.setattr(
        app_config.settings,
        "database_url",
        "postgresql+psycopg://app:encoded%21password@db/app",
    )

    runpy.run_path(str(root / "backend" / "alembic" / "env.py"))

    assert captured["sqlalchemy.url"] == ("postgresql+psycopg://app:encoded%%21password@db/app")


@pytest.mark.parametrize("migration_fails", [False, True])
def test_alembic_online_engine_uses_fixed_application_marker(monkeypatch, migration_fails) -> None:
    from alembic import context
    from fitminiapp_api.core import config as app_config

    root = Path(__file__).resolve().parents[2]
    captured: dict[str, object] = {}
    fake_config = SimpleNamespace(
        config_file_name=None,
        config_ini_section="alembic",
        attributes={},
        set_main_option=lambda _key, _value: None,
        get_section=lambda *_args: {"sqlalchemy.url": "postgresql+psycopg://app:password@db/app"},
    )

    class Connection:
        dialect = SimpleNamespace(name="postgresql")

        def in_transaction(self):
            return False

        def execute(self, statement, *_args, **_kwargs) -> None:
            captured.setdefault("statements", []).append(str(statement))

        def rollback(self):
            return None

        def commit(self):
            return None

    class Connectable:
        def connect(self):
            return nullcontext(Connection())

    def fake_engine_from_config(*_args, **kwargs):
        captured["connect_args"] = kwargs["connect_args"]
        return Connectable()

    monkeypatch.setattr(context, "config", fake_config, raising=False)
    monkeypatch.setattr(context, "is_offline_mode", lambda: False)
    monkeypatch.setattr(context, "configure", lambda **_kwargs: None)
    monkeypatch.setattr(context, "begin_transaction", nullcontext)

    def migrate():
        if migration_fails:
            raise RuntimeError("injected migration failure")

    monkeypatch.setattr(context, "run_migrations", migrate)
    monkeypatch.setattr(sqlalchemy, "engine_from_config", fake_engine_from_config)
    monkeypatch.setattr(
        app_config.settings,
        "database_url",
        "postgresql+psycopg://app:password@db/app",
    )

    with (
        pytest.raises(RuntimeError, match="injected migration failure")
        if migration_fails
        else nullcontext()
    ):
        runpy.run_path(str(root / "backend" / "alembic" / "env.py"))

    assert captured["connect_args"] == {"application_name": "yfc-migration"}
    assert captured["statements"] == [
        "SELECT pg_advisory_lock(:lock_id)",
        "SELECT pg_advisory_unlock(:lock_id)",
    ]


def test_legacy_support_revision_remains_in_the_linear_upgrade_path() -> None:
    root = Path(__file__).resolve().parents[2]
    config = Config(str(root / "backend" / "alembic.ini"))
    config.set_main_option("script_location", str(root / "backend" / "alembic"))
    revisions = ScriptDirectory.from_config(config)

    legacy_support = revisions.get_revision("0033_bot_support_cases")
    auth_families = revisions.get_revision("0033_auth_session_families")
    relocated_marker = revisions.get_revision("0051_bot_support_cases")

    assert legacy_support is not None
    assert auth_families is not None
    assert relocated_marker is not None
    assert auth_families.down_revision == legacy_support.revision
    assert revisions.get_heads() == ["0178_assignment_outcome"]
    assert revisions.get_revision("0178_assignment_outcome").down_revision == "0177_private_note"
    assert revisions.get_revision("0177_private_note").down_revision == "0176_comment_view"
    assert revisions.get_revision("0176_comment_view").down_revision == "0175_goal_baseline"
    assert revisions.get_revision("0175_goal_baseline").down_revision == "0174_exercise_title"
    assert revisions.get_revision("0174_exercise_title").down_revision == "0173_weekly_diary_date"
    assert revisions.get_revision("0173_weekly_diary_date").down_revision == "0172_hold_assistance"
    assert revisions.get_revision("0172_hold_assistance").down_revision == "0171_coach_practice"
    assert revisions.get_revision("0171_coach_practice").down_revision == "0170_coach_groups"
    assert revisions.get_revision("0170_coach_groups").down_revision == "0169_progress_photos"
    assert revisions.get_revision("0169_progress_photos").down_revision == "0168_personal_goals"
    assert revisions.get_revision("0168_personal_goals").down_revision == "0167_grocery_range"
    assert revisions.get_revision("0167_grocery_range").down_revision == "0166_recipe_batches"
    assert revisions.get_revision("0166_recipe_batches").down_revision == "0165_cardio_templates"
    assert (
        revisions.get_revision("0165_cardio_templates").down_revision == "0164_cardio_stage_kinds"
    )
    assert revisions.get_revision("0164_cardio_stage_kinds").down_revision == "0163_app_focus"
    assert revisions.get_revision("0163_app_focus").down_revision == "0162_cardio_duration"
    assert revisions.get_revision("0162_cardio_duration").down_revision == "0161_cardio_intervals"
    assert revisions.get_revision("0161_cardio_intervals").down_revision == "0160_client_feedback"
    assert (
        revisions.get_revision("0160_client_feedback").down_revision == "0159_nutrition_meal_notes"
    )
    assert (
        revisions.get_revision("0159_nutrition_meal_notes").down_revision
        == "0158_coach_nutrition_proposals"
    )
    assert (
        revisions.get_revision("0158_coach_nutrition_proposals").down_revision
        == "0157_coach_nutrition_access"
    )
    assert (
        revisions.get_revision("0157_coach_nutrition_access").down_revision
        == "0156_nutrition_catalog_check"
    )
    assert (
        revisions.get_revision("0156_nutrition_catalog_check").down_revision
        == "0155_nutrition_catalog_indexes"
    )
    assert (
        revisions.get_revision("0155_nutrition_catalog_indexes").down_revision
        == "0154_nutrition_catalog_import"
    )
    assert (
        revisions.get_revision("0154_nutrition_catalog_import").down_revision
        == "0153_nutrition_import_drafts"
    )
    assert (
        revisions.get_revision("0153_nutrition_import_drafts").down_revision
        == "0152_nutrition_override_day_type"
    )
    assert (
        revisions.get_revision("0152_nutrition_override_day_type").down_revision
        == "0151_nutrition_schedule_rules"
    )
    assert (
        revisions.get_revision("0151_nutrition_schedule_rules").down_revision
        == "0150_nutrition_date_overrides"
    )
    assert (
        revisions.get_revision("0150_nutrition_date_overrides").down_revision
        == "0149_nutrition_target_snapshots"
    )
    assert (
        revisions.get_revision("0149_nutrition_target_snapshots").down_revision
        == "0148_import_self_assignment"
    )
    assert (
        revisions.get_revision("0148_import_self_assignment").down_revision
        == "0147_session_rotation"
    )
    assert (
        revisions.get_revision("0147_session_rotation").down_revision
        == "0146_assignment_exercise_slots"
    )
    assert (
        revisions.get_revision("0146_assignment_exercise_slots").down_revision
        == "0145_history_provider_provenance"
    )
    assert (
        revisions.get_revision("0145_history_provider_provenance").down_revision
        == "0144_workout_side_metadata_ck"
    )
    assert {"0134_workout_completed_at_utc", "0136_program_week_unbounded"} <= {
        item.revision for item in revisions.iterate_revisions("head", "0133_profile_height_numeric")
    }
    assert all(len(item.revision) <= 32 for item in revisions.walk_revisions())
    assert relocated_marker.revision in {
        revision.revision
        for revision in revisions.iterate_revisions("head", legacy_support.revision)
    }


def test_lifecycle_milestone_migration_passes_the_online_rollout_gate(monkeypatch) -> None:
    root = Path(__file__).resolve().parents[2]
    active_revision = subprocess.run(
        [
            "git",
            "log",
            "-1",
            "--format=%H",
            "--",
            "backend/alembic/versions/0111_coach_task_source_kind_constraint.py",
        ],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    target_revision = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    checker = runpy.run_path(str(root / "scripts" / "check_online_migrations.py"))

    monkeypatch.chdir(root)
    migration_path = Path("backend/alembic/versions/0112_lifecycle_milestones.py")
    checker["validate_added_migration"](migration_path)
    checker["validate_added_migration"](
        Path("backend/alembic/versions/0113_lifecycle_workout_instances.py")
    )
    checker["validate_added_migration"](
        Path("backend/alembic/versions/0114_lifecycle_missed_workout_constraint.py")
    )
    checker["validate_added_migration"](Path("backend/alembic/versions/0170_coach_groups.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0171_coach_practice.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0172_hold_assistance.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0173_weekly_diary_date.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0174_exercise_title.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0175_goal_baseline.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0176_comment_view.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0177_private_note.py"))
    checker["validate_added_migration"](Path("backend/alembic/versions/0178_assignment_outcome.py"))
    checker["check_online_migrations"](active_revision, target_revision)


def test_check_in_templates_migration_passes_the_online_rollout_gate() -> None:
    root = Path(__file__).resolve().parents[2]
    checker = runpy.run_path(str(root / "scripts" / "check_online_migrations.py"))

    checker["validate_added_migration"](
        root / "backend" / "alembic" / "versions" / "0127_configurable_check_in_templates.py"
    )
