"""Run after seed_coach_destinations.py in the same disposable local stack."""

from datetime import timedelta

from sqlalchemy.engine import make_url

from fitminiapp_api.core.config import settings
from fitminiapp_api.core.timezone import now_msk_naive, today_msk
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.program import UserProgram
from fitminiapp_api.models.user import CoachClient, User, UserProfile
from fitminiapp_api.services.weekly_check_ins import SUMMARY_VERSION, build_weekly_summary

url = make_url(settings.database_url)
with get_session_context() as db:
    if (
        settings.app_env != "dev"
        or settings.dev_auth_fixed_accounts_only
        or settings.frontend_base_url != "http://127.0.0.1:18551"
        or url.host != "db"
        or url.database != "yfc_dev"
        or set(db.query(User.telegram_user_id).all())
        != {(1001,), (2001,), (2002,), (18550001,), (None,)}
        or db.query(User).count() != 6
        or db.query(WeeklyCheckIn).count() != 4
    ):
        raise RuntimeError("Only the ephemeral #1855 fixtures are permitted")
    now = now_msk_naive()
    today = today_msk()
    monday = today - timedelta(days=today.weekday())
    for count in (0, 1, 24):
        coach = User(
            telegram_user_id=18557000 + count, is_coach=True, measurement_eligibility="synthetic"
        )
        db.add(coach)
        db.flush()
        db.add(UserProfile(user_id=coach.id, full_name=f"Тест очереди {count}"))
        for j, name in enumerate(("Гамма", "Дельта")):
            user = User(measurement_eligibility="synthetic")
            db.add(user)
            db.flush()
            db.add(UserProfile(user_id=user.id, full_name=name))
            db.add(
                CoachClient(
                    coach_user_id=coach.id,
                    client_user_id=user.id,
                    private_name=name,
                    status="active",
                    nutrition_access=True,
                )
            )
            db.flush()
            db.add(
                UserProgram(
                    user_id=user.id,
                    start_date=monday,
                    duration_weeks=8,
                    status="active",
                    is_active=True,
                )
            )
            for ordinal in range(j, count, 2):
                start = monday - timedelta(weeks=1 + ordinal // 2)
                end = start + timedelta(days=6)
                db.add(
                    WeeklyCheckIn(
                        user_id=user.id,
                        week_start=start,
                        week_end=end,
                        submitted_on=end,
                        timezone="Europe/Moscow",
                        status="completed",
                        summary_version=SUMMARY_VERSION,
                        summary=build_weekly_summary(db, user, week_start=start, period_end=end),
                        note=f"Анкета {name} {start}",
                        created_at=now - timedelta(hours=ordinal + 1),
                    )
                )
    db.flush()
    assert db.query(WeeklyCheckIn).count() == 29
    db.commit()
    print("New isolated queues seeded: 0, 1, 24 reports")
