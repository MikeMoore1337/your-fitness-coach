"""Disposable API for paired A runs. Use the repository venv from the repo root."""

import os
import secrets
import sys
import tempfile
from datetime import timedelta
from pathlib import Path

import uvicorn


def main():

    tmp = tempfile.TemporaryDirectory(prefix="yfc15-")
    db_path = Path(tmp.name) / "lab.db"
    (db_path.parent / "assets").mkdir()
    sys.path.insert(0, str(Path.cwd() / "backend"))
    os.environ.update(
        APP_NAME="YFC P15",
        APP_DEBUG="false",
        ACCESS_TOKEN_EXPIRE_MINUTES="60",
        REFRESH_TOKEN_EXPIRE_DAYS="2",
        APP_ENV="dev",
        DATABASE_URL=f"sqlite:///{db_path.as_posix()}",
        SECRET_KEY=secrets.token_urlsafe(42),
        ENABLE_DEV_AUTH="true",
        DEV_AUTH_FIXED_ACCOUNTS_ONLY="true",
        TELEGRAM_BOT_TOKEN="test-token",
        BOT_INTERNAL_TOKEN="test-token",
        NEWS_INGESTION_ENABLED="false",
        NEWS_PUBLICATION_ENABLED="false",
        FRONTEND_BASE_URL="http://127.0.0.1:18080",
        FRONTEND_DIST_DIR=tmp.name,
    )
    from fitminiapp_api.core.timezone import now_msk_naive, today_msk
    from fitminiapp_api.db.base import Base
    from fitminiapp_api.db.session import engine, get_session_context
    from fitminiapp_api.main import app
    from fitminiapp_api.models.coach_crm import CoachBusinessSession
    from fitminiapp_api.models.exercise import Exercise
    from fitminiapp_api.models.exercise_setup_memory import ExerciseSetupMemory
    from fitminiapp_api.models.program import (
        ProgramTemplate,
        UserProgram,
        UserWorkout,
        UserWorkoutExercise,
        UserWorkoutSet,
    )
    from fitminiapp_api.models.user import CoachClient, User, UserProfile
    from fitminiapp_api.models.workout_exercise_note import WorkoutExerciseNote
    from fitminiapp_api.services.program_versioning import record_program_revision
    from fitminiapp_api.services.workout_exercise_notes import _context_key

    if engine.dialect.name != "sqlite" or Path(engine.url.database).resolve() != db_path.resolve():
        raise RuntimeError("Expected disposable SQLite fixture")
    Base.metadata.create_all(engine)
    now, today = now_msk_naive(), today_msk()
    with get_session_context() as db:

        def add(o):
            db.add(o)
            db.flush()
            return o

        coach, member = [
            add(
                User(
                    telegram_user_id=i,
                    is_coach=i == 1002,
                    app_focus="guided",
                    measurement_eligibility="synthetic",
                )
            )
            for i in [1002, 2001]
        ]
        for u, n in [(coach, "Ольга Соколова"), (member, "Иван Орлов")]:
            add(UserProfile(user_id=u.id, full_name=n))
        add(
            CoachClient(
                coach_user_id=coach.id,
                client_user_id=member.id,
                private_name="Иван Орлов",
                status="active",
                accepted_at=now - timedelta(days=70),
                created_at=now - timedelta(days=71),
            )
        )
        add(
            CoachBusinessSession(
                coach_user_id=coach.id,
                client_user_id=member.id,
                starts_at_utc=(now + timedelta(days=1)).replace(
                    hour=15, minute=0, second=0, microsecond=0
                ),
                timezone="Europe/Moscow",
                duration_minutes=60,
                format="other",
            )
        )
        template = add(
            ProgramTemplate(
                slug="p15",
                title="Силовая тренировка",
                goal="muscle_gain",
                level="intermediate",
                owner_user_id=coach.id,
                created_by_user_id=coach.id,
            )
        )
        plan = add(
            UserProgram(
                user_id=member.id,
                template_id=template.id,
                assigned_by_user_id=coach.id,
                duration_weeks=8,
                schedule_weekdays=[today.weekday()],
                start_date=today - timedelta(weeks=5),
            )
        )
        titles = ["Приседания", "Тяга блока", "Жим сидя", "Сгибание ног", "Тяга к поясу"]
        moves = [
            add(
                Exercise(
                    slug="machine-chest-press" if i == 2 else f"lab-{i}",
                    title=name,
                    equipment="machine",
                    metric_type="strength",
                )
            )
            for i, name in enumerate(titles)
        ]
        add(
            ExerciseSetupMemory(
                user_id=member.id,
                exercise_id=moves[2].id,
                body="У окна — сиденье 4, ручки внутрь. У входа — сиденье 7, ручки прямо.",
            )
        )
        for j in range(6):
            active = j == 5
            at = now - timedelta(weeks=5 - j, minutes=min(23, now.hour * 60 + now.minute))
            workout = add(
                UserWorkout(
                    user_program_id=plan.id,
                    scheduled_date=at.date(),
                    day_number=1,
                    week_number=j + 1,
                    plan_revision_number=1 if j < 3 else 2,
                    title="Силовая тренировка",
                    status="in_progress" if active else "completed",
                    started_at=at,
                    started_at_utc=at - timedelta(hours=3),
                    completed_at=None if active else at + timedelta(minutes=21),
                    completed_at_utc=None
                    if active
                    else at - timedelta(hours=3) + timedelta(minutes=21),
                )
            )
            for k, m in enumerate(moves):
                reps = "8-10" if j < 3 and k == 1 else "10-12"
                we = add(
                    UserWorkoutExercise(
                        workout_id=workout.id,
                        exercise_id=m.id,
                        sort_order=k + 1,
                        source_assignment_slot_id=f"00000000-0000-4000-8000-00000000000{k}",
                        completed_title=None if active else m.title,
                        prescribed_sets=3,
                        prescribed_reps=reps,
                        rest_seconds=120 if k != 3 else 90,
                    )
                )
                if k == 2 and j in [3, 4]:
                    add(
                        WorkoutExerciseNote(
                            workout_id=workout.id,
                            workout_exercise_id=we.id,
                            exercise_id=m.id,
                            context_key=_context_key(workout, we),
                            source_assignment_slot_id=we.source_assignment_slot_id,
                            plan_revision_number=2,
                            body="У окна, сиденье 4" if j == 3 else "У входа, сиденье 7",
                        )
                    )
                for s in range(1, 4):
                    done = not active or k < 2
                    weight = (45 if j == 4 else 60) if k == 2 else 35
                    reps = 12 if j == 4 and k == 2 else 10 if k != 1 else [8, 9, 10, 10, 11, 10][j]
                    add(
                        UserWorkoutSet(
                            workout_exercise_id=we.id,
                            set_number=s,
                            is_completed=done,
                            actual_reps=reps if done else None,
                            actual_weight=weight if done else None,
                            rir="2" if done else None,
                        )
                    )
            if j in (2, 4):
                rev = record_program_revision(
                    db,
                    plan,
                    actor=coach,
                    change_kind="assigned" if j == 2 else "plan_updated",
                    changed_fields={"exercise": "Тяга блока"},
                    reason="Начало" if j == 2 else "Слишком высокая нагрузка",
                )
                rev.created_at = at - timedelta(days=15 if j == 2 else 8)
        db.commit()

    try:
        uvicorn.run(app, host="127.0.0.1", port=18715, access_log=False)
    finally:
        engine.dispose()
        tmp.cleanup()


if __name__ == "__main__":
    main()
