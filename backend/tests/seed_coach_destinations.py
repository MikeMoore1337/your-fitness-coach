"""Seed a disposable compose.dev.yml project after setup, never the default DEV.
Use a separate project, environment file, loopback port 18551 and matching
YFC_DEV_BASE_URL. Override DEV_AUTH_FIXED_ACCOUNTS_ONLY=false for setup and
backend, with no bot or delivery workers. Pipe this file to python inside
that project's backend container. For coach-recipient.spec.ts, use
python - --recipient-matrix instead, once per fresh database.
"""

import sys
from datetime import timedelta

from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from fitminiapp_api.core.config import settings
from fitminiapp_api.core.timezone import now_msk_naive, today_msk
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.program import UserProgram, UserWorkout
from fitminiapp_api.models.user import CoachClient, User, UserProfile
from fitminiapp_api.services.weekly_check_ins import SUMMARY_VERSION, build_weekly_summary

url = make_url(settings.database_url)
if (
    settings.frontend_base_url != "http://127.0.0.1:18551"
    or settings.app_env != "dev"
    or url.host != "db"
    or url.database != "yfc_dev"
    or settings.dev_auth_fixed_accounts_only
):
    raise RuntimeError("Only a disposable DEV stack with synthetic login is supported")


def seed_pair(db: Session, trainer: int, *, interactive: bool) -> None:
    coach = User(telegram_user_id=trainer, is_coach=True, measurement_eligibility="synthetic")
    db.add(coach)
    db.flush()
    db.add(UserProfile(user_id=coach.id, full_name="Тестовый тренер"))
    today = today_msk()
    now = now_msk_naive()
    monday = today - timedelta(days=today.weekday())
    for index, name in enumerate(("Альфа", "Бета"), start=1):
        user = User(
            telegram_user_id=trainer + index if interactive else None,
            measurement_eligibility="synthetic",
        )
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
        program = UserProgram(
            user_id=user.id,
            start_date=monday - timedelta(weeks=3),
            duration_weeks=8,
            status="active",
            is_active=True,
        )
        db.add(program)
        db.flush()
        db.add(
            UserWorkout(
                user_program_id=program.id,
                scheduled_date=today,
                week_number=4,
                day_number=1,
                title=f"Занятие {name}",
                status="completed",
                completed_at=now,
                completion_feedback="harder_than_expected",
                completion_note=f"Отклик {name}",
                completion_feedback_updated_at=now,
            )
        )
        db.flush()
        for index in (2, 1):
            start = monday - timedelta(weeks=index)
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
                    created_at=now - timedelta(hours=index),
                )
            )


with get_session_context() as db:
    if (
        set(db.query(User.telegram_user_id).all()) != {(1001,), (2001,), (2002,)}
        or db.query(WeeklyCheckIn.id).first()
    ):
        raise RuntimeError("Expected only the three built-in DEV accounts")
    if sys.argv[1:] == ["--recipient-matrix"]:
        for case in range(8):
            seed_pair(db, 18560000 + case * 10, interactive=True)
    elif not sys.argv[1:]:
        seed_pair(db, 18550001, interactive=False)
    else:
        raise RuntimeError("Unknown fixture")
    db.commit()
    print(
        "Synthetic records",
        db.query(User).count(),
        db.query(WeeklyCheckIn).count(),
        db.query(UserWorkout).count(),
    )
