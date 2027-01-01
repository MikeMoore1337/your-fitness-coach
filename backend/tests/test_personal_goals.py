from datetime import date, datetime
from decimal import Decimal

import pytest

from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.user import BodyMeasurement, User
from fitminiapp_api.services.personal_goals import GoalRecord, evaluate


@pytest.mark.parametrize(
    ("start", "target", "current", "expected", "status"),
    [
        (85, 75, 79, 60, "active"),
        (80, 100, 90, 50, "active"),
        (80, 100, 70, -50, "active"),
        (80, 100, 100, 100, "achieved"),
        (80, 100, 110, 150, "achieved"),
        (80, 80, 80, 100, "achieved"),
        (80, 80, 81, None, "active"),
        (80, 70, None, None, "insufficient"),
    ],
)
def test_direction(start, target, current, expected, status):
    day = date(2024, 2, 29)
    goal = GoalRecord.model_validate(
        {
            "goal_id": "g",
            "title": "Цель",
            "version": 1,
            "created_at": datetime(2024, 1, 1),
            "metric": "weight_kg",
            "baseline": start,
            "target": target,
            "started_on": date(2024, 1, 1),
            "deadline": day,
            "archived": False,
        }
    )
    result = evaluate(goal, Decimal(current) if current else None, day if current else None, day)
    assert (result.percent, result.status) == (expected, status)
    if status == "active":
        assert evaluate(goal, Decimal(current), day, date(2024, 3, 1)).status == "overdue"


def test_goal_versions_follow_facts(client):
    def auth(uid):
        token = client.post("/api/v1/auth/dev-login", json={"telegram_user_id": uid}).json()[
            "access_token"
        ]
        return {"Authorization": "Bearer " + token}

    owner = auth(67193)
    other = auth(67194)
    url = "/api/v1/me/goals"
    payload = {
        "title": "Вес",
        "baseline": 85,
        "target": 75,
        "metric": "weight_kg",
        "started_on": "2024-01-01",
        "deadline": "2024-03-01",
    }
    assert client.get(url).status_code == 401
    assert (
        client.post(url, headers=owner, json={**payload, "deadline": "2023-01-01"}).status_code
        == 422
    )
    response = client.post(url, headers=owner, json=payload)
    assert response.status_code == 201, response.text
    path = url + "/" + response.json()["goal_id"]
    assert client.get(path + "/versions", headers=other).status_code == 404
    assert client.get(url, headers=other).json() == []
    with get_session_context() as db:
        uid = db.query(User.id).filter_by(telegram_user_id=67193).scalar()
        db.add(BodyMeasurement(user_id=uid, measured_on=date(2024, 2, 1), weight_kg=Decimal(75)))
    assert client.get(url, headers=owner).json()[0]["status"] == "achieved"
    with get_session_context() as db:
        db.query(BodyMeasurement).filter_by(user_id=uid).delete()
    assert client.get(url, headers=owner).json()[0]["status"] == "insufficient"
    update = {"version": 1, "title": "Вес", "target": 74, "deadline": "2024-04-01"}
    assert client.put(path, headers=other, json=update).status_code == 404
    assert client.put(path, headers=owner, json=update).status_code == 200
    assert client.put(path, headers=owner, json=update).status_code == 409
    assert (
        client.put(path, headers=owner, json={**update, "version": 2, "archived": True}).status_code
        == 200
    )
    assert client.get(url, headers=owner).json()[0]["status"] == "archived"
    versions = client.get(path + "/versions", headers=owner).json()
    assert [int(Decimal(v["target"])) for v in versions] == [74, 74, 75]


def test_migration_retains_versions_on_rollback():
    import importlib.util
    from pathlib import Path

    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    path = Path(__file__).resolve().parents[1] / "alembic/versions/0168_personal_goals.py"
    spec = importlib.util.spec_from_file_location("goal_migration", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with sa.create_engine("sqlite:///:memory:", poolclass=sa.pool.NullPool).begin() as connection:
        migration.op = Operations(MigrationContext.configure(connection))
        connection.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY)")
        connection.exec_driver_sql("INSERT INTO users VALUES (1)")
        migration.upgrade()
        migration.downgrade()
        migration.upgrade()
        connection.exec_driver_sql(
            "INSERT INTO personal_goal_versions VALUES "
            "(1,'goal',1,'Вес','weight_kg',85,75,'2024-01-01','2024-03-01',NULL,NULL,0,CURRENT_TIMESTAMP)"
        )
        with pytest.raises(RuntimeError, match="Retain personal goal history"):
            migration.downgrade()
        assert (
            connection.exec_driver_sql("SELECT target FROM personal_goal_versions").scalar() == 75
        )


def test_training_goals_only_count_matching_completed_facts(client):
    from fitminiapp_api.models.cardio import CardioSession
    from fitminiapp_api.models.program import (
        UserProgram,
        UserWorkout,
        UserWorkoutExercise,
        UserWorkoutSet,
    )
    from fitminiapp_api.services.exercise_catalog import get_visible_exercise_display_map

    uid = 67195
    headers = {
        "Authorization": "Bearer "
        + client.post("/api/v1/auth/dev-login", json={"telegram_user_id": uid}).json()[
            "access_token"
        ]
    }
    day = date(2024, 1, 1)
    with get_session_context() as db:
        user = db.query(User).filter_by(telegram_user_id=uid).one()
        exercise_id = next(iter(get_visible_exercise_display_map(db, user)))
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
        for n in (1, 2, 8):
            workout = UserWorkout(
                user_program_id=program.id,
                scheduled_date=date(2024, 1, n),
                day_number=n,
                week_number=1,
                title="Тест",
                status="completed",
            )
            db.add(workout)
            db.flush()
            exercise = UserWorkoutExercise(
                workout_id=workout.id,
                exercise_id=exercise_id,
                sort_order=1,
                prescribed_sets=1,
                prescribed_reps="5",
                rest_seconds=90,
            )
            db.add(exercise)
            db.flush()
            for index, (kind, reps, kg, mode) in enumerate(
                [
                    ("working", 5, 90, None),
                    ("warmup", 5, 110, None),
                    ("working", 1, 100, None),
                    ("drop", 8, 90, None),
                    ("working", 7, 110, None),
                    ("working", 9, 105, None),
                    ("warmup", 8, 115, None),
                    ("working", 8, 130, "per_side"),
                    ("working", 8, 80 if n == 2 else 95, None),
                    ("working", 8, 80 if n == 2 else 95, "bilateral"),
                    ("working", 12, 0, None),
                ],
                1,
            ):
                db.add(
                    UserWorkoutSet(
                        workout_exercise_id=exercise.id,
                        set_number=index,
                        actual_reps=reps,
                        actual_weight=Decimal(kg),
                        is_completed=True,
                        set_kind=kind,
                        execution_mode=mode,
                    )
                )
        db.add(
            CardioSession(
                user_id=user.id,
                client_request_id="00000000-0000-0000-0000-000000000022",
                activity_type="running",
                interval_seconds=[30, 60],
                duration_minutes=2,
                scheduled_at=datetime(2024, 1, 3, 14),
                status="completed",
            )
        )
    url = "/api/v1/me/goals"
    base = {
        "title": "Цель",
        "baseline": 0,
        "target": 10,
        "started_on": "2024-01-01",
        "deadline": "2024-01-31",
    }
    for metric in ("workouts", "active_weeks", "cardio_minutes", "working_kg", "reps"):
        fields = {}
        if metric in ("working_kg", "reps"):
            fields = {
                "exercise_id": exercise_id,
                "condition_value": 5 if metric == "working_kg" else 90,
            }
        if metric == "working_kg":
            fields.update(baseline=80, target=100)
        response = client.post(url, headers=headers, json={**base, "metric": metric, **fields})
        assert response.status_code == 201, response.text
    by_metric = {r["goal"]["metric"]: r for r in client.get(url, headers=headers).json()}
    assert {k: float(v["current"]) for k, v in by_metric.items()} == {
        "workouts": 3,
        "active_weeks": 2,
        "cardio_minutes": 1.5,
        "working_kg": 90,
        "reps": 5,
    }
    assert by_metric["working_kg"]["percent"] == 50
    assert by_metric["reps"]["credited_set"]["set_number"] == 1
    assert by_metric["working_kg"]["credited_set"]["day"] == "2024-01-08"
    params = {
        "exercise_id": exercise_id,
        "metric": "working_kg",
        "condition_value": 8,
        "started_on": "2024-01-02",
    }
    path = url + "/strength-baseline"
    assert client.get(path, params=params).status_code == 401
    suggestion = client.get(path, headers=headers, params=params).json()
    assert suggestion["set_number"] == 10 and float(suggestion["value"]) == 80
    assert (
        client.get(path, headers=headers, params={**params, "condition_value": 99}).json() is None
    )
    other = {
        "Authorization": "Bearer "
        + client.post("/api/v1/auth/dev-login", json={"telegram_user_id": 67196}).json()[
            "access_token"
        ]
    }
    assert client.get(path, headers=other, params=params).json() is None
    data = {
        **base,
        **params,
        "title": "Произвольное название 1 кг",
        "baseline": 80,
        "target": 85,
        "deadline": "2024-01-02",
        "baseline_set_id": suggestion["set_id"],
    }
    for bad in [{"baseline": 81}, {"baseline_set_id": 1}, {"condition_value": 7}]:
        assert client.post(url, headers=headers, json={**data, **bad}).status_code == 422
    assert client.post(url, headers=other, json=data).status_code == 422

    def create_view(payload):
        response = client.post(url, headers=headers, json=payload)
        assert response.status_code == 201, response.text
        goal_id = response.json()["goal_id"]
        return next(
            v for v in client.get(url, headers=headers).json() if v["goal"]["goal_id"] == goal_id
        )

    exact = create_view(data)
    assert exact["credited_set"] == suggestion
    assert exact["status"] == "overdue"
    assert float(exact["current"]) == 80
    assert exact["measured_on"] == "2024-01-02"
    record = client.get(
        f"/api/v1/workouts/history/sets/{suggestion['set_id']}", headers=headers
    ).json()
    assert record["entry"]["reps"] == 8 and record["entry"]["weight_kg"] == 80
    update = {"version": 1, "title": "Изменённая цель", "target": 90, "deadline": "2024-01-08"}
    edit = url + "/" + exact["goal"]["goal_id"]
    assert (
        client.put(edit, json=update, headers=headers).json()["baseline_set_id"]
        == suggestion["set_id"]
    )
    assert client.put(edit, json=update, headers=headers).status_code == 409
    updated = next(
        v
        for v in client.get(url, headers=headers).json()
        if v["goal"]["title"] == "Изменённая цель"
    )
    assert updated["status"] == "achieved" and updated["credited_set"]["day"] == "2024-01-08"
    assert (
        client.put(
            edit, json={**update, "archived": True, "version": 2}, headers=headers
        ).status_code
        == 200
    )
    assert any(
        v["status"] == "archived" and v["credited_set"] == updated["credited_set"]
        for v in client.get(url, headers=headers).json()
    )
    zero = create_view({**base, **params, "condition_value": 12})
    assert float(zero["current"]) == 0 and zero["credited_set"] is not None
    missing = create_view({**base, **params, "condition_value": 11})
    assert missing["current"] is None and missing["credited_set"] is None
    assert (
        client.post(url, headers=headers, json={**base, "metric": "working_kg"}).status_code == 422
    )
