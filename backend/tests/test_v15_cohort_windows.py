from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.program import UserProgram, UserWorkout
from fitminiapp_api.models.user import CoachClient, User, UserProfile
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


@pytest.mark.parametrize("zone", ["UTC", "Europe/Berlin", "America/Los_Angeles"])
@pytest.mark.parametrize(
    "age,expected",
    [(timedelta(days=179), 1), (timedelta(days=180), 0), (timedelta(days=180, seconds=1), 0)],
)
def test_first_use_cohort_excludes_accounts_with_expired_registration_evidence(
    monkeypatch, age, expected, zone
):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=365)
        _user(db, now - age, zone)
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


def test_retention_cutoff_includes_registration_day_start_exactly_on_cutoff(monkeypatch):
    now = datetime(2026, 3, 29, 0, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=365)
        registered = now - timedelta(days=180)
        account = _user(db, registered)
        assert record_lifecycle_milestone(
            db,
            account,
            "nutrition_entry_confirmed",
            occurred_at=registered + timedelta(hours=1),
            day_scope=True,
        )
        after = lifecycle_reporting.lifecycle_funnel_report(db, period_days=365)
    assert (
        _rows(after)["nutrition_repeat_rate"]["denominator"]
        == _rows(before)["nutrition_repeat_rate"]["denominator"] + 1
    )
    assert (
        _rows(after)["activation_rate"]["denominator"]
        == _rows(before)["activation_rate"]["denominator"] + 1
    )
    assert (
        after["cohort_accounts_outside_milestone_retention"]
        == before["cohort_accounts_outside_milestone_retention"]
    )


@pytest.mark.parametrize(
    "age,missed_eligible,recovery_eligible",
    [
        (timedelta(days=7) - timedelta(seconds=1), 0, 0),
        (timedelta(days=7), 1, 0),
        (timedelta(days=7, hours=1), 1, 1),
    ],
)
def test_recovery_rates_require_completed_seven_day_windows(
    monkeypatch, age, missed_eligible, recovery_eligible
):
    now = datetime(2026, 3, 29, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, now - timedelta(days=20))
        program, workouts = _workouts(db, account)
        missed_at = (now - age).replace(tzinfo=None)
        recovery_at = missed_at + timedelta(hours=1)
        workouts[0].status = "completed"
        workouts[0].completed_at = recovery_at + timedelta(hours=1)
        workouts[1].status = "cancelled"
        assert record_lifecycle_milestone(
            db,
            account,
            "workout_missed",
            occurred_at=missed_at,
            workout_id=workouts[0].id,
            program_id=program.id,
            missed_at=missed_at,
        )
        assert record_lifecycle_milestone(
            db,
            account,
            "recovery_action_confirmed",
            occurred_at=recovery_at,
            workout_id=workouts[0].id,
            program_id=program.id,
            missed_at=missed_at,
        )
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    for key, eligible in (
        ("missed_workout_recovery_conversion", missed_eligible),
        ("recovery_to_completion_rate", recovery_eligible),
    ):
        assert after[key]["denominator"] - before[key]["denominator"] == eligible
        assert after[key]["numerator"] - before[key]["numerator"] == eligible


@pytest.mark.parametrize("zone", ["UTC", "Europe/Berlin", "America/Los_Angeles"])
def test_weekly_action_uses_actual_review_time_on_registration_day(monkeypatch, zone):
    now = datetime(2026, 4, 5, 10, tzinfo=UTC)
    registration = now - timedelta(days=10)
    reviewed = registration + timedelta(hours=2)
    completed = reviewed + timedelta(hours=1)
    _clock(monkeypatch, now)
    local_review = reviewed.astimezone(ZoneInfo(zone)).replace(tzinfo=None)
    local_completion = completed.astimezone(ZoneInfo(zone)).replace(tzinfo=None)
    with get_session_context() as db:
        before = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
        account = _user(db, registration, zone)
        db.add(
            WeeklyCheckIn(
                user_id=account.id,
                week_start=local_review.date(),
                week_end=local_review.date(),
                submitted_on=local_review.date(),
                timezone=zone,
                status="completed",
                summary_version="test",
                summary={},
                progress_action_kind="workout",
                created_at=local_review,
                progress_action_completed_at=local_completion,
            )
        )
        assert record_lifecycle_milestone(
            db, account, "weekly_review_completed", occurred_at=reviewed, day_scope=True
        )
        assert record_lifecycle_milestone(
            db, account, "progress_next_action_completed", occurred_at=completed
        )
        after = _rows(lifecycle_reporting.lifecycle_funnel_report(db, period_days=60))
    metric = after["progress_next_action_completion_rate"]
    assert (
        metric["denominator"] - before["progress_next_action_completion_rate"]["denominator"] == 1
    )
    assert metric["numerator"] - before["progress_next_action_completion_rate"]["numerator"] == 1
    assert metric["median_seconds"] == 3600.0


@pytest.mark.parametrize("case", ["missing_review", "ambiguous_review", "unmatched_action"])
def test_weekly_action_excludes_unattributable_evidence(monkeypatch, case):
    now = datetime(2026, 11, 6, 10, tzinfo=UTC)
    registration = datetime(2026, 10, 24, 10, tzinfo=UTC)
    _clock(monkeypatch, now)
    zone = "Europe/Berlin" if case == "ambiguous_review" else "UTC"
    reviewed = datetime(2026, 10, 25, 0, 30, tzinfo=UTC)
    local_review = reviewed.astimezone(ZoneInfo(zone)).replace(tzinfo=None)
    with get_session_context() as db:
        before = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
        account = _user(db, registration, zone)
        if case != "missing_review":
            db.add(
                WeeklyCheckIn(
                    user_id=account.id,
                    week_start=local_review.date(),
                    week_end=local_review.date(),
                    submitted_on=local_review.date(),
                    timezone=zone,
                    status="completed",
                    summary_version="test",
                    summary={},
                    progress_action_kind="workout",
                    created_at=local_review,
                    progress_action_completed_at=(
                        local_review + timedelta(hours=1) if case == "unmatched_action" else None
                    ),
                )
            )
        assert record_lifecycle_milestone(
            db, account, "weekly_review_completed", occurred_at=reviewed, day_scope=True
        )
        after = lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)
    assert after["unattributed_weekly_reviews"] == before["unattributed_weekly_reviews"] + 1
    for key in ("progress_next_action_completion_rate", "weekly_loop_completion"):
        assert _rows(after)[key]["denominator"] == _rows(before)[key]["denominator"]
        assert _rows(after)[key]["numerator"] == _rows(before)[key]["numerator"]


def test_activity_ratio_uses_unique_users_and_completed_local_days():
    from types import SimpleNamespace

    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    activity = lifecycle_reporting._weekly_activity
    missing = activity([], [], now=now)
    assert missing["monthly_active_users"] is None
    assert missing["wau_mau_percent"] is None
    with get_session_context() as db:
        user = _user(db, now - timedelta(days=60), "Asia/Tokyo")
        second = SimpleNamespace(id=user.id + 1, created_at=user.created_at, profile=user.profile)
        users = [user, second]

        def event(account, when):
            return SimpleNamespace(
                user_id=account.id,
                milestone_type="nutrition_entry_confirmed",
                occurred_at=datetime.fromisoformat(when),
            )

        events = [
            event(user, "2026-03-22T15:00:00"),
            event(user, "2026-03-29T14:59:59"),
            event(second, "2026-02-27T15:00:00"),
            event(second, "2026-03-29T15:00:00"),
        ]
        result = activity(users, events, now=now)
        assert result["meaningful_active_users"] == 1
        assert result["monthly_active_users"] == 2
        assert result["wau_mau_percent"] == 50
        outside = activity(users, [event(user, "2026-02-27T14:59:59")], now=now)
        assert outside["monthly_active_users"] == 0
        assert outside["wau_mau_percent"] is None


@pytest.mark.parametrize(
    "age_hours,second_hour,expected", [(167, 120, None), (168, 168, 0), (169, 167, 1)]
)
def test_first_week_distinct_completions(monkeypatch, age_hours, second_hour, expected):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    registration = now - timedelta(hours=age_hours)
    with get_session_context() as db:

        def report():
            return lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)[
                "first_week_workouts"
            ]

        before = report()
        account = _user(db, registration)
        program, workouts = _workouts(db, account)
        for workout, hour in ((workouts[0], 5), (workouts[0], 6), (workouts[1], second_hour)):
            record_lifecycle_milestone(
                db,
                account,
                "workout_completed",
                occurred_at=registration.replace(tzinfo=None) + timedelta(hours=hour),
                workout_id=workout.id,
                program_id=program.id,
            )
        after = report()
        if expected is None:
            assert after == before
            return
        assert after["eligible_accounts"] == before["eligible_accounts"] + 1
        assert after["completed_one_or_more"] == (before["completed_one_or_more"] or 0) + 1
        assert after["completed_two_or_more"] == (before["completed_two_or_more"] or 0) + expected
        assert after["second_among_first_percent"] == round(
            100 * after["completed_two_or_more"] / after["completed_one_or_more"], 1
        )


def test_active_coached_client_requires_eligible_current_relationship(monkeypatch):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    with get_session_context() as db:

        def activity():
            db.flush()
            return lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)[
                "weekly_activity"
            ]

        client = _user(db, now - timedelta(days=40))
        coach = User(
            telegram_user_id=988123456,
            is_coach=True,
            is_admin=False,
            measurement_eligibility="real_client",
        )
        db.add(coach)
        db.flush()
        link = CoachClient(
            coach_user_id=coach.id,
            client_user_id=client.id,
            status="active",
            operational_status="active",
        )
        db.add(link)
        before = activity()
        assert before["coached_clients"] == 1
        assert before["active_coached_clients"] == 0
        for day in (27, 28):
            assert record_lifecycle_milestone(
                db, client, "weekly_review_completed", occurred_at=datetime(2026, 3, day, 12)
            )
        current = activity()
        assert current["active_coached_clients"] == 1
        assert current["progress_action_users"] == 1
        assert current["training_action_users"] == 0
        link.operational_status = None
        assert activity()["active_coached_clients"] == 1
        link.ended_at = now.replace(tzinfo=None)
        assert activity()["coached_clients"] == 0
        link.ended_at = None
        link.operational_status = "paused"
        assert activity()["active_coached_clients"] is None
        link.operational_status = "active"
        coach.is_admin = True
        assert activity()["coached_clients"] == 0


def test_observed_training_requires_start_and_distinct_confirmed_completions(monkeypatch):
    now = datetime(2026, 3, 30, 12, tzinfo=UTC)
    _clock(monkeypatch, now)
    registration = now - timedelta(days=20)
    with get_session_context() as db:
        account = _user(db, registration)
        program, workouts = _workouts(db, account)

        def record(kind, index, hours):
            return record_lifecycle_milestone(
                db,
                account,
                kind,
                occurred_at=registration + timedelta(hours=hours),
                workout_id=workouts[index].id,
                program_id=program.id,
            )

        def metric():
            db.flush()
            return lifecycle_reporting.lifecycle_funnel_report(db, period_days=60)[
                "observed_day_one_repeat_v1"
            ]["training"]

        assert record("workout_started", 0, 1)
        assert metric().denominator == 0
        assert record("workout_completed", 0, 2)
        assert not record("workout_completed", 0, 170)
        assert metric().rate_percent == 0
        assert record("workout_completed", 1, 170)
        assert metric().rate_percent == 100
