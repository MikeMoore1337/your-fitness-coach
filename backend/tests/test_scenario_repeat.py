from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.services.lifecycle_reporting import lifecycle_funnel_report
from fitminiapp_api.services.scenario_repeat import summarize

START = datetime(2026, 12, 24, 20, 59)
ZONE = ZoneInfo("Europe/Moscow")


def test_reference():
    accounts = dict.fromkeys(range(6), (START, ZONE))
    accounts[4] = (START + timedelta(days=2), ZONE)
    signals = {i: [("training", at)] for i, (at, _) in accounts.items()}
    # Independently enumerated calendar dates, including midnight Moscow.
    d7 = datetime(2026, 12, 30, 12)
    d8 = datetime(2026, 12, 30, 21)
    d14 = datetime(2027, 1, 6, 20, 59)
    d15 = datetime(2027, 1, 6, 21)
    dates = [[START, START, d8, d8], [d14, d7], [START, d15], [START, d7], [d7, d14], [d8]]
    events = {i: [("training", t) for t in times] for i, times in enumerate(dates)}
    row = summarize(accounts, signals, events, d15, START)["training"]
    assert (row.accounts, row.immature, row.numerator, row.denominator, row.rate_percent) == (
        6,
        1,
        2,
        4,
        50,
    )


@pytest.mark.parametrize("kind", ["nutrition", "training", "coach"])
def test_scenario(kind):
    later = START + timedelta(days=8)
    now = START + timedelta(days=15)
    accounts = {1: (START, ZONE)}
    signals = {1: [(kind, START), ("coach", later)]}
    events = {1: [(kind, START)]}
    assert summarize(accounts, signals, events, now, START)[kind].rate_percent == 0
    events[1].append((kind, later))
    assert summarize(accounts, signals, events, now, START)[kind].rate_percent == 100
    assert summarize(accounts, {}, events, now, START)["unknown"].numerator == 1
    assert summarize(accounts, {}, events, now, later)["unknown"].history_missing == 1
    assert summarize({}, {}, {}, now, START)[kind].rate_percent is None
    signals[1] = [("training", START), ("nutrition", START)]
    events[1] = [("training", START), ("nutrition", later)]
    assert summarize(accounts, signals, events, now, START)["unknown"].numerator == 0


def test_feedback_scope(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "prod")
    start = datetime.now(UTC).replace(tzinfo=None, hour=9) - timedelta(days=17)
    with get_session_context() as db:
        coach = User(is_coach=True, created_at=start, measurement_eligibility="real_client")
        client = User(created_at=start, measurement_eligibility="real_client")
        db.add_all([coach, client])
        db.flush()
        link = CoachClient(coach_user_id=coach.id, client_user_id=client.id, accepted_at=start)
        db.add(link)
        db.flush()

        def counts():
            db.flush()
            return lifecycle_funnel_report(db, period_days=30)["observed_day_one_repeat_v1"][
                "coach"
            ]

        assert counts().denominator == 0
        for offset in (1, 9):
            sent = start + timedelta(days=offset)
            day = sent.date()
            check = WeeklyCheckIn(
                user_id=client.id,
                week_start=day,
                week_end=day,
                submitted_on=day,
                timezone="UTC",
                status="completed",
                summary_version="test",
                summary={},
            )
            db.add(check)
            db.flush()
            db.add(
                ClientCheckInFeedback(
                    relationship_id=link.id,
                    check_in_id=check.id,
                    response="fixture",
                    created_at=sent,
                )
            )
        assert counts().numerator == 1
        client.measurement_eligibility = "synthetic"
        assert counts().denominator == 0
        client.measurement_eligibility = "real_client"
        link.ended_at = start + timedelta(days=12)
        assert counts().denominator == 0


def test_diary_without_training(monkeypatch):
    from fitminiapp_api.models.food_diary import FoodDiaryEntry

    monkeypatch.setattr(settings, "app_env", "prod")
    start = datetime.now(UTC).replace(tzinfo=None, hour=10) - timedelta(days=19)
    with get_session_context() as db:
        user = User(created_at=start, measurement_eligibility="real_client")
        db.add(user)
        db.flush()
        for offset in (0, 7, 8):
            created = start + timedelta(days=offset)
            db.add(
                FoodDiaryEntry(
                    user_id=user.id,
                    created_at=created,
                    diary_date=start.date(),
                    meal_type="lunch",
                    amount=1,
                    amount_unit="serving",
                    entry_kind="quick_add",
                    food_name="fixture",
                    quick_energy_kcal=100,
                )
            )
        db.flush()
        report = lifecycle_funnel_report(db, period_days=30)["observed_day_one_repeat_v1"]
        assert report["nutrition"].numerator == report["nutrition"].denominator == 1
        assert report["training"].denominator == 0
        assert "fixture" not in repr(report)
