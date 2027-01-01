from datetime import date, datetime

from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.nutrition import NutritionTarget
from fitminiapp_api.models.personal_goal import PersonalGoalVersion
from fitminiapp_api.models.program import (
    ProgramRevision,
    UserProgram,
    UserWorkout,
    WorkoutAdaptation,
)
from fitminiapp_api.models.user import User


def test_events_are_personal_dated_and_filtered(client):
    def auth(uid):
        token = client.post("/api/v1/auth/dev-login", json={"telegram_user_id": uid}).json()[
            "access_token"
        ]
        return {"Authorization": "Bearer " + token}

    owner = auth(67191)
    other = auth(67192)
    day = date(2024, 1, 1)
    with get_session_context() as db:
        user = db.query(User).filter_by(telegram_user_id=67191).one()
        user.profile.timezone = "Asia/Tokyo"
        program = UserProgram(
            user_id=user.id,
            start_date=day,
            duration_weeks=8,
            schedule_weekdays=[0],
            status="active",
            is_active=True,
        )
        db.add(program)
        db.flush()
        workout = UserWorkout(
            user_program_id=program.id,
            scheduled_date=day,
            day_number=1,
            week_number=1,
            title="Тест",
            status="planned",
        )
        db.add(workout)
        db.flush()
        db.add(
            WorkoutAdaptation(
                workout_id=workout.id,
                reason="replace_exercise",
                preview_token="a" * 64,
                request_payload={},
                original_snapshot={},
                applied_diff=[{"kind": "replaced", "from_title": "Жим", "to_title": "Отжимания"}],
                ruleset_version="test",
                applied_at=datetime(2024, 1, 1, 21),
            )
        )
        db.add(
            ProgramRevision(
                user_program_id=program.id,
                revision_number=1,
                change_kind="assigned",
                actor_role="self",
                snapshot={"program": {"title": "Сила и техника"}},
                created_at=datetime(2023, 12, 31, 20),
            )
        )
        for start, end, kcal in [(date(2023, 12, 1), date(2023, 12, 31), 2600), (day, None, 2400)]:
            db.add(
                NutritionTarget(
                    user_id=user.id,
                    effective_from=start,
                    effective_to=end,
                    source="manual",
                    calories=kcal,
                    protein_g=150,
                    fat_g=80,
                    carbs_g=250,
                )
            )
    url = "/api/v1/workouts/progress/events"
    params = {"date_from": day, "date_to": day}
    assert client.get(url, params=params).status_code == 401
    assert client.get(url, headers=other, params=params).json() == []
    rows = client.get(url, headers=owner, params=params).json()
    assert [r["kind"] for r in rows] == ["assigned", "replaced", "calories"]
    assert rows[0]["version"] == 1 and rows[0]["after"] is None
    assert rows[0]["title"] == "Сила и техника"
    assert rows[2]["unit"] == "kcal"
    assert rows[1]["after"] == "Отжимания"
    assert (rows[2]["before"], rows[2]["after"]) == (2600, 2400)
    assert (
        client.get(url, headers=owner, params={**params, "source": "nutrition"}).json() == rows[2:]
    )
    assert (
        client.get(url, headers=owner, params={**params, "date_to": "2023-12-31"}).status_code
        == 422
    )

    with get_session_context() as db:
        user = db.query(User).filter_by(telegram_user_id=67191).one()
        for version, target, title, created in [
            (1, 75, "Старая цель", datetime(2023, 12, 30, 18)),
            (2, 72.5, "Новая цель", datetime(2023, 12, 31, 18)),
            (3, 72.5, "Новая цель", datetime(2024, 1, 1, 14)),
        ]:
            db.add(
                PersonalGoalVersion(
                    user_id=user.id,
                    goal_id="a",
                    version=version,
                    title=title,
                    metric="weight_kg",
                    target=target,
                    baseline=80,
                    started_on=date(2023, 12, 20),
                    deadline=date(2024, 3, 1),
                    archived=version == 3,
                    created_at=created,
                )
            )
        db.add(
            PersonalGoalVersion(
                user_id=user.id,
                goal_id="b",
                version=1,
                title="Первая",
                metric="workouts",
                target=5,
                baseline=0,
                started_on=day,
                deadline=date(2024, 3, 1),
                archived=False,
                created_at=datetime(2024, 1, 1, 15),
            )
        )
    events = client.get(url, headers=owner, params={**params, "source": "goal"}).json()
    updated, archived, created = events
    assert (updated["previous_title"], updated["title"]) == ("Старая цель", "Новая цель")
    assert (updated["before"], updated["after"], updated["unit"]) == ("75.00", "72.50", "kg")
    assert archived["kind"] == "archived" and archived["version"] == 3
    assert archived["after"] is None and archived["before"] is None
    assert created["after"] == "5.00" and created["unit"] == "sessions"
    assert len(client.get(url, headers=owner, params=params).json()) == 6
    assert client.get(url, headers=other, params=params).json() == []
