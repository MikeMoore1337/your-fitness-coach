from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.program import UserProgram, UserWorkout
from fitminiapp_api.models.user import User, UserProfile
from fitminiapp_api.services import lifecycle_reporting
from fitminiapp_api.services.lifecycle_milestones import record_lifecycle_milestone


def _rows(report):
    return {entry["key"]: entry for entry in report["kpis"]}


def _clock(monkeypatch, instant):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    monkeypatch.setattr(settings, "app_env", "prod")
    monkeypatch.setattr(lifecycle_reporting, "datetime", FrozenDateTime)
    monkeypatch.setattr(
        lifecycle_reporting,
        "now_msk_naive",
        lambda: instant.astimezone(ZoneInfo("Europe/Moscow")).replace(tzinfo=None),
    )


def _user(db, registration, zone="UTC"):
    account = User(
        telegram_user_id=987654321,
        is_coach=False,
        is_admin=False,
        measurement_eligibility="real_client",
        created_at=registration.astimezone(ZoneInfo("Europe/Moscow")).replace(tzinfo=None),
    )
    account.profile = UserProfile(timezone=zone)
    db.add(account)
    db.flush()
    return account


def _workouts(db, account):
    program = UserProgram(
        user_id=account.id,
        start_date=account.created_at.date(),
        duration_weeks=1,
        schedule_weekdays=[0],
        status="active",
        is_active=True,
    )
    db.add(program)
    db.flush()
    workouts = [
        UserWorkout(
            user_program_id=program.id,
            scheduled_date=account.created_at.date(),
            day_number=index,
            week_number=1,
            title="Test",
            status="planned",
        )
        for index in (1, 2)
    ]
    db.add_all(workouts)
    db.flush()
    return program, workouts


@pytest.mark.parametrize("zone", ["UTC", "Europe/Berlin", "America/Los_Angeles"])
@pytest.mark.parametrize("offset", [1, 7, 30])
@pytest.mark.parametrize("elapsed_days,expected", [(0, 0), (1, 1)])
def test_retention_uses_only_completed_local_calendar_days(
    monkeypatch, zone, offset, elapsed_days, expected
):
    # The Berlin DST transition makes this a 23-hour local day.
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    local_now = now.astimezone(ZoneInfo(zone))
    registration_day = local_now.date() - timedelta(days=offset + elapsed_days)
    registration = datetime.combine(registration_day, datetime.min.time(), tzinfo=ZoneInfo(zone))
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        _user(db, registration, zone)
        db.flush()
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    key = f"d{offset}_meaningful_return"
    assert after[key]["denominator"] - before[key]["denominator"] == expected


@pytest.mark.parametrize(
    "age,expected", [(timedelta(hours=24) - timedelta(seconds=1), 0), (timedelta(hours=24), 1)]
)
def test_activation_denominator_waits_for_full_24_hours(monkeypatch, age, expected):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        _user(db, now - age)
        db.flush()
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["activation_rate"]["denominator"] - before["activation_rate"]["denominator"]
        == expected
    )


@pytest.mark.parametrize(
    "age,expected", [(timedelta(hours=72) - timedelta(seconds=1), 0), (timedelta(hours=72), 1)]
)
def test_first_workout_denominator_waits_for_full_72_hours(monkeypatch, age, expected):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, now - timedelta(days=10))
        start = (now - age).replace(tzinfo=None)
        program, workouts = _workouts(db, account)
        assert record_lifecycle_milestone(
            db, account, "program_activated", occurred_at=start - timedelta(hours=1)
        )
        assert record_lifecycle_milestone(
            db,
            account,
            "workout_started",
            occurred_at=start,
            workout_id=workouts[0].id,
            program_id=program.id,
        )
        db.flush()
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["first_workout_completion_rate"]["denominator"]
        - before["first_workout_completion_rate"]["denominator"]
        == expected
    )


@pytest.mark.parametrize(
    "age,expected", [(timedelta(hours=24) - timedelta(seconds=1), 0), (timedelta(hours=24), 1)]
)
def test_early_activation_does_not_count_before_denominator_matures(monkeypatch, age, expected):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, now - age)
        event_at = (now - age + timedelta(seconds=1)).replace(tzinfo=None)
        for kind in ("onboarding_completed", "program_activated", "workout_started"):
            assert record_lifecycle_milestone(db, account, kind, occurred_at=event_at)
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["activation_rate"]["numerator"] - before["activation_rate"]["numerator"] == expected
    )
    assert (
        after["activation_rate"]["denominator"] - before["activation_rate"]["denominator"]
        == expected
    )


@pytest.mark.parametrize(
    "age,expected", [(timedelta(days=7) - timedelta(seconds=1), 0), (timedelta(days=7), 1)]
)
def test_nutrition_repeat_denominator_requires_completed_first_week(monkeypatch, age, expected):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, now - age)
        assert record_lifecycle_milestone(
            db,
            account,
            "nutrition_entry_confirmed",
            occurred_at=(now - age + timedelta(hours=1)).replace(tzinfo=None),
        )
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["nutrition_repeat_rate"]["denominator"]
        - before["nutrition_repeat_rate"]["denominator"]
        == expected
    )


def test_future_milestones_do_not_count_as_first_use(monkeypatch):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, now - timedelta(days=2))
        event_at = (now + timedelta(seconds=1)).replace(tzinfo=None)
        assert record_lifecycle_milestone(db, account, "program_activated", occurred_at=event_at)
        assert record_lifecycle_milestone(db, account, "workout_started", occurred_at=event_at)
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["time_to_first_useful_action"]["numerator"]
        == before["time_to_first_useful_action"]["numerator"]
    )


def test_retention_becomes_eligible_at_local_midnight_after_dst_day(monkeypatch):
    zone = ZoneInfo("Europe/Berlin")
    start = datetime(2026, 3, 28, 12, tzinfo=zone).astimezone(UTC)
    midnight = datetime(2026, 3, 30, 0, tzinfo=zone).astimezone(UTC)
    _clock(monkeypatch, midnight - timedelta(seconds=1))
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        _user(db, start, zone.key)
        still_open = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        _clock(monkeypatch, midnight)
        closed = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        still_open["d1_meaningful_return"]["denominator"]
        == before["d1_meaningful_return"]["denominator"]
    )
    assert (
        closed["d1_meaningful_return"]["denominator"]
        == before["d1_meaningful_return"]["denominator"] + 1
    )


def test_first_workout_completion_requires_same_workout_and_excludes_legacy_unknown(monkeypatch):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before_report = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
        account = _user(db, now - timedelta(days=10))
        program, workouts = _workouts(db, account)
        start = (now - timedelta(days=4)).replace(tzinfo=None)
        assert record_lifecycle_milestone(
            db, account, "program_activated", occurred_at=start - timedelta(hours=1)
        )
        assert record_lifecycle_milestone(
            db,
            account,
            "workout_started",
            occurred_at=start,
            workout_id=workouts[0].id,
            program_id=program.id,
        )
        assert record_lifecycle_milestone(
            db,
            account,
            "workout_completed",
            occurred_at=start + timedelta(hours=1),
            workout_id=workouts[1].id,
            program_id=program.id,
        )
        different = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
        assert (
            _rows(different)["first_workout_completion_rate"]["denominator"]
            == _rows(before_report)["first_workout_completion_rate"]["denominator"] + 1
        )
        assert (
            _rows(different)["first_workout_completion_rate"]["numerator"]
            == _rows(before_report)["first_workout_completion_rate"]["numerator"]
        )
        assert record_lifecycle_milestone(
            db,
            account,
            "workout_completed",
            occurred_at=start + timedelta(hours=2),
            workout_id=workouts[0].id,
            program_id=program.id,
        )
        matching = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
        assert (
            _rows(matching)["first_workout_completion_rate"]["numerator"]
            == _rows(before_report)["first_workout_completion_rate"]["numerator"] + 1
        )


def test_legacy_first_workout_without_identity_is_not_counted_as_failure(monkeypatch):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
        account = _user(db, now - timedelta(days=10))
        start = (now - timedelta(days=4)).replace(tzinfo=None)
        assert record_lifecycle_milestone(
            db, account, "program_activated", occurred_at=start - timedelta(hours=1)
        )
        assert record_lifecycle_milestone(db, account, "workout_started", occurred_at=start)
        after = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
    assert (
        _rows(after)["first_workout_completion_rate"]["denominator"]
        == _rows(before)["first_workout_completion_rate"]["denominator"]
    )
    assert (
        after["legacy_first_workout_unattributed"]
        == before["legacy_first_workout_unattributed"] + 1
    )


@pytest.mark.parametrize(
    "age,expected", [(timedelta(days=180), 1), (timedelta(days=180, seconds=1), 0)]
)
def test_first_use_cohort_excludes_accounts_with_expired_registration_evidence(
    monkeypatch, age, expected
):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=365)
        _user(db, now - age)
        after = lifecycle_reporting.lifecycle_funnel_report(db, period_days=365)
    assert (
        _rows(after)["activation_rate"]["denominator"]
        - _rows(before)["activation_rate"]["denominator"]
        == expected
    )
    assert (
        after["cohort_accounts_outside_milestone_retention"]
        - before["cohort_accounts_outside_milestone_retention"]
        == 1 - expected
    )


def test_weekly_activity_counts_distinct_completed_local_days_and_accounts(monkeypatch):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)["weekly_activity"]
        first = _user(db, now - timedelta(days=40), "Europe/Berlin")
        second = User(
            telegram_user_id=987654322,
            is_coach=False,
            is_admin=False,
            measurement_eligibility="real_client",
            created_at=(now - timedelta(days=40))
            .astimezone(ZoneInfo("Europe/Moscow"))
            .replace(tzinfo=None),
        )
        second.profile = UserProfile(timezone="UTC")
        db.add(second)
        db.flush()
        for when in (datetime(2026, 3, 27, 12), datetime(2026, 3, 29, 12)):
            assert record_lifecycle_milestone(
                db, first, "nutrition_entry_confirmed", occurred_at=when, day_scope=True
            )
            assert not record_lifecycle_milestone(
                db,
                first,
                "nutrition_entry_confirmed",
                occurred_at=when + timedelta(hours=1),
                day_scope=True,
            )
        assert record_lifecycle_milestone(
            db, second, "workout_completed", occurred_at=datetime(2026, 3, 29, 12)
        )
        # The current local day is still open; an older day is outside the period.
        assert record_lifecycle_milestone(
            db, second, "workout_started", occurred_at=datetime(2026, 3, 30, 10)
        )
        assert record_lifecycle_milestone(
            db, second, "weekly_review_completed", occurred_at=datetime(2026, 3, 22, 10)
        )
        after = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)["weekly_activity"]
    assert after["meaningful_active_users"] - before["meaningful_active_users"] == 2
    assert after["nutrition_logging_users"] - before["nutrition_logging_users"] == 1
    assert after["nutrition_logging_days"] - before["nutrition_logging_days"] == 2


def test_weekly_workout_completion_rate_matches_instances_and_mature_windows(monkeypatch):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)["weekly_activity"]
        account = _user(db, now - timedelta(days=40))
        program, workouts = _workouts(db, account)
        start = (now - timedelta(days=4)).replace(tzinfo=None)
        for index, workout in enumerate(workouts):
            assert record_lifecycle_milestone(
                db,
                account,
                "workout_started",
                occurred_at=start + timedelta(minutes=index),
                workout_id=workout.id,
                program_id=program.id,
            )
        assert record_lifecycle_milestone(
            db,
            account,
            "workout_completed",
            occurred_at=start + timedelta(hours=1),
            workout_id=workouts[0].id,
            program_id=program.id,
        )
        assert record_lifecycle_milestone(
            db, account, "workout_started", occurred_at=start + timedelta(hours=2)
        )
        after = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)["weekly_activity"]
    assert after["workout_starts_evaluable"] - before["workout_starts_evaluable"] == 2
    assert after["workouts_completed_within_72h"] - before["workouts_completed_within_72h"] == 1
    assert after["workout_starts_without_identity"] - before["workout_starts_without_identity"] == 1


def test_first_day_nutrition_is_not_lost_when_daily_marker_precedes_signup_time(monkeypatch):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    registered = datetime(2026, 3, 21, 18, tzinfo=UTC)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, registered)
        assert record_lifecycle_milestone(
            db,
            account,
            "nutrition_entry_confirmed",
            occurred_at=registered + timedelta(hours=1),
            day_scope=True,
        )
        assert record_lifecycle_milestone(
            db,
            account,
            "nutrition_entry_confirmed",
            occurred_at=registered + timedelta(days=1, hours=1),
            day_scope=True,
        )
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["nutrition_repeat_rate"]["denominator"]
        - before["nutrition_repeat_rate"]["denominator"]
        == 1
    )
    assert (
        after["nutrition_repeat_rate"]["numerator"] - before["nutrition_repeat_rate"]["numerator"]
        == 1
    )


def test_first_week_value_includes_daily_nutrition_marker_on_registration_date(monkeypatch):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    registered = datetime(2026, 3, 21, 18, tzinfo=UTC)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, registered)
        assert record_lifecycle_milestone(
            db,
            account,
            "nutrition_entry_confirmed",
            occurred_at=registered + timedelta(hours=1),
            day_scope=True,
        )
        assert record_lifecycle_milestone(
            db, account, "workout_completed", occurred_at=registered + timedelta(days=1, hours=1)
        )
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    assert (
        after["first_week_value_rate"]["denominator"]
        - before["first_week_value_rate"]["denominator"]
        == 1
    )
    assert (
        after["first_week_value_rate"]["numerator"] - before["first_week_value_rate"]["numerator"]
        == 1
    )


def test_program_import_completion_rate_uses_only_mature_valid_previews(monkeypatch):
    from fitminiapp_api.models.program_import import ProgramImport

    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    local_now = now.astimezone(ZoneInfo("Europe/Moscow")).replace(tzinfo=None)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)[
            "program_import_metrics"
        ]
        account = _user(db, now - timedelta(days=40))
        for index, (status, expiry_delta) in enumerate(
            (("confirmed", -1), ("cancelled", -1), ("pending", -1), ("confirmed", 1))
        ):
            db.add(
                ProgramImport(
                    id=f"synthetic-import-{index}",
                    owner_user_id=account.id,
                    source_format="csv",
                    source_sha256=f"{index:064x}",
                    schema_version=1,
                    parser_version="test",
                    status=status,
                    draft_json={},
                    created_at=local_now - timedelta(days=3),
                    updated_at=local_now - timedelta(days=2),
                    expires_at=local_now + timedelta(days=expiry_delta),
                )
            )
        db.flush()
        report = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
        after = report["program_import_metrics"]
    assert after["mature_previews"] - before["mature_previews"] == 3
    assert after["confirmed_previews"] - before["confirmed_previews"] == 1
    assert "synthetic-import" not in str(report)
