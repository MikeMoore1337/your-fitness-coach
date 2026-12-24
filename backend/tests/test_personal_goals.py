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
            "(1,'goal',1,'Вес','weight_kg',85,75,'2024-01-01','2024-03-01',0,CURRENT_TIMESTAMP)"
        )
        with pytest.raises(RuntimeError, match="Retain personal goal history"):
            migration.downgrade()
        assert (
            connection.exec_driver_sql("SELECT target FROM personal_goal_versions").scalar() == 75
        )
