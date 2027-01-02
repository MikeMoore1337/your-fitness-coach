"""#1997. Pipe once into a disposable DEV backend only."""

from datetime import datetime, time, timedelta

from sqlalchemy.engine import make_url

from fitminiapp_api.core.config import settings
from fitminiapp_api.core.timezone import today_msk
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_crm import (
    CoachBusinessSession,
    CoachPackage,
    CoachPackageLedgerEntry,
    CoachPayment,
    CoachTask,
)
from fitminiapp_api.models.coach_practice import CoachPeriod
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback, CoachCheckInReview
from fitminiapp_api.models.program import (
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
)
from fitminiapp_api.models.user import CoachClient, CoachClientInvite, User, UserProfile
from fitminiapp_api.services.assignment_outcome import previous_assignment
from fitminiapp_api.services.weekly_check_ins import SUMMARY_VERSION, build_weekly_summary

today = today_msk()
monday = today - timedelta(days=today.weekday())
zone = "Europe/Moscow"
done = datetime.combine(monday - timedelta(days=5), time(10))
noon = datetime.combine(today, time(9))
url = make_url(settings.database_url)
with get_session_context() as db:
    if (
        settings.app_env != "dev"
        or settings.frontend_base_url != "http://127.0.0.1:18551"
        or settings.dev_auth_fixed_accounts_only
        or url.host != "db"
        or url.database != "yfc_dev"
        or set(db.query(User.telegram_user_id).all()) != {(1001,), (2001,), (2002,)}
        or db.query(WeeklyCheckIn).count()
    ):
        raise RuntimeError("Need a fresh disposable 18551 stack")

    def add(row):
        db.add(row)
        db.flush()
        return row

    for n in (0, 3, 10, 30, 100, 22):
        coach = add(
            User(telegram_user_id=19970000 + n, is_coach=True, measurement_eligibility="synthetic")
        )
        add(UserProfile(user_id=coach.id, full_name=f"Тренер {n}"))
        for j in range(3 if n == 22 else n):
            name = (
                ["Вера Север", "Илья Мирный", "Илья Мирный"][j]
                if j < 3
                else (
                    "Александра Оченьдлинная Двойная Фамилия Тестовая"
                    if j == 3
                    else f"Клиент {j:03}"
                )
            )
            user = add(User(measurement_eligibility="synthetic"))
            add(UserProfile(user_id=user.id, full_name=name))
            pair = {"coach_user_id": coach.id, "client_user_id": user.id}
            if j == 6:
                add(
                    CoachClientInvite(
                        **pair,
                        full_name=name,
                        token_hash=f"{n:064d}",
                        expires_at=noon + timedelta(days=5),
                    )
                )
                continue
            link = add(
                CoachClient(
                    **pair,
                    private_name=name,
                    operational_status={4: "paused", 5: "archived"}.get(j, "active"),
                    nutrition_access=j != 7,
                )
            )
            if j > 2 and j != 7:
                continue
            if j == 0:
                for active in (False, True):
                    program = add(
                        UserProgram(
                            user_id=user.id,
                            assigned_by_user_id=coach.id,
                            template_id=1 if active else 2,
                            start_date=monday - timedelta(weeks=4 if active else 16),
                            duration_weeks=8,
                            status="active" if active else "archived",
                            is_active=active,
                        )
                    )
                add(
                    UserWorkout(
                        user_program_id=program.id,
                        scheduled_date=today + timedelta(days=1),
                        week_number=5,
                        day_number=1,
                        title="Тяга Север",
                        status="planned",
                    )
                )

                workout = add(
                    UserWorkout(
                        user_program_id=program.id,
                        scheduled_date=done.date(),
                        week_number=4,
                        day_number=1,
                        title="Контрольный жим",
                        status="completed",
                        completed_at=done + timedelta(hours=3),
                        completed_at_utc=done,
                    )
                )
                entry = add(
                    UserWorkoutExercise(
                        workout_id=workout.id,
                        exercise_id=1,
                        prescribed_sets=1,
                        prescribed_reps="8",
                        sort_order=1,
                        completed_title="Жим лежа",
                    )
                )
                add(
                    UserWorkoutSet(
                        workout_exercise_id=entry.id,
                        set_number=1,
                        actual_reps=8,
                        actual_weight=40,
                        rir=2,
                        is_completed=True,
                        set_kind="working",
                        set_kind_known=True,
                    )
                )
                for days in (0, 1, 7):
                    add(
                        CoachBusinessSession(
                            **pair,
                            timezone=zone,
                            starts_at_utc=noon + timedelta(days=days),
                            duration_minutes=60,
                        )
                    )
                for k in (1, 2):
                    pack = add(
                        CoachPackage(
                            **pair,
                            name="Север старт" if k == 1 else "Север плюс",
                            counts_sessions=True,
                            included_sessions=k,
                            starts_on=today - timedelta(days=10),
                            expires_on=today + timedelta(days=k),
                        )
                    )
                    add(
                        CoachPackageLedgerEntry(
                            package_id=pack.id,
                            actor_user_id=coach.id,
                            entry_type="charge",
                            quantity=1,
                            idempotency_key=f"test-{n}-{k}",
                        )
                    )
                    add(
                        CoachPayment(
                            **pair,
                            package_id=pack.id,
                            currency="RUB",
                            expected_amount_minor=50000,
                            paid_amount_minor=50000 if k == 1 else 0,
                            status="paid" if k == 1 else "expected",
                            payment_date=today,
                        )
                    )
            if j < 3:
                for i in range(3 if n == 22 else 20):
                    add(
                        CoachTask(
                            **pair,
                            title="Проверить темп" if (j, i) == (1, 0) else f"План {j}-{i}",
                            timezone=zone,
                            due_at_utc=noon + timedelta(days=i if i else -2),
                        )
                    )
            reports = {}
            for age in range(1, (10, 9, 9)[j] if n == 22 else 22):
                start = monday - timedelta(weeks=age)
                end = start + timedelta(days=6)
                reports[age] = add(
                    WeeklyCheckIn(
                        user_id=user.id,
                        week_start=start,
                        week_end=end,
                        submitted_on=end,
                        timezone=zone,
                        status="completed",
                        summary_version=SUMMARY_VERSION,
                        summary=build_weekly_summary(db, user, week_start=start, period_end=end),
                        note=f"Контроль {j}-{age:02}",
                        created_at=datetime.combine(end, time(20 - j)),
                    )
                )
            add(
                CoachCheckInReview(
                    **pair,
                    relationship_id=link.id,
                    check_in_id=reports[2].id,
                    status="reviewed",
                    note_only=False,
                )
            )
            add(
                ClientCheckInFeedback(
                    relationship_id=link.id,
                    check_in_id=reports[2].id,
                    task_title=f"Проверить запас {j}",
                    created_at=reports[2].created_at,
                    due_at=done + timedelta(days=1),
                    completed_at=done if j in (0, 1) else None,
                    target_workout_exercise_id=entry.id if j == 0 else None,
                    target_exercise_id=1 if j == 0 else None,
                )
            )
            if j < 3:
                result = previous_assignment(db, coach, user.id, reports[1].id, link.id)
                print(n, j, user.id, reports[1].id, reports[max(reports)].id, result)
    # Only the historical control carries practice periods.
    control = db.query(User).filter_by(telegram_user_id=19970022).one()
    relationship = (
        db.query(CoachClient).filter_by(coach_user_id=control.id, private_name="Вера Север").one()
    )
    for payment in db.query(CoachPayment).filter_by(coach_user_id=control.id):
        service = "Зал" if payment.paid_amount_minor else "План"
        add(
            CoachPeriod(
                coach_id=control.id,
                link_id=relationship.id,
                payment_id=payment.id,
                service=service,
                service_key=service.lower(),
                starts_on=today - timedelta(days=5),
                ends_on=today + timedelta(days=2),
                request_key="baseline-" + service,
                fingerprint=str(payment.id).zfill(64),
            )
        )
    db.commit()
