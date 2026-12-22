from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient

from fitminiapp_api.db.session import engine, get_session_context
from fitminiapp_api.main import app
from fitminiapp_api.models.cardio import CardioTemplateLibrary


def test_template_library_owned_revisioned_and_retry_safe(client) -> None:
    def login(uid):
        token = client.post(
            "/api/v1/auth/dev-login", json={"telegram_user_id": uid, "is_coach": False}
        ).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    owner = login(76101)
    other = login(76102)
    path = "/api/v1/workouts/cardio-templates"
    template = {
        "id": "00000000-0000-4000-8000-000000000075",
        "name": "Бег",
        "activity_type": "running",
        "rounds": 4,
        "work": 60,
        "rest": 30,
        "warmup": 120,
        "cooldown": 60,
        "final_rest": False,
        "favorite": True,
    }
    first = {"revision": 0, "templates": [template]}
    assert client.get(path, headers=owner).json() == {"revision": 0, "templates": []}
    for invalid in (
        [template, template],
        [{**template, "work": True}],
        [{**template, "rounds": 50}],
        [{**template, "name": "   "}],
    ):
        assert (
            client.put(path, headers=owner, json={**first, "templates": invalid}).status_code == 422
        )
    for _ in range(2):
        response = client.put(path, headers=owner, json=first)
        assert response.status_code == 200, response.text
        assert response.json() == {**first, "revision": 1}
    assert client.get(path, headers=other).json()["templates"] == []
    assert client.get("/api/v1/me/export", headers=other).json()["cardio_templates"] == []
    assert client.get("/api/v1/me/export", headers=owner).json()["cardio_templates"] == [template]
    cardio = "/api/v1/workouts/cardio"
    completed = client.post(
        cardio,
        headers=owner,
        json={
            "activity_type": "running",
            "client_request_id": template["id"],
            "scheduled_at": "2025-01-03T10:00",
            "duration_minutes": 0,
            "interval_seconds": [25],
            "interval_kinds": ["warmup"],
        },
    )
    assert completed.status_code == 201, completed.text
    before = client.get(cardio, headers=owner).json()
    assert before[0]["interval_seconds"] == [25]
    edited = {"revision": 1, "templates": [{**template, "name": "Спринт", "favorite": False}]}
    assert client.put(path, headers=owner, json=edited).json()["revision"] == 2
    assert client.put(path, headers=owner, json=first).status_code == 409
    assert client.get(path, headers=login(76101)).json() == {**edited, "revision": 2}
    assert client.put(path, headers=owner, json={"revision": 2, "templates": []}).json() == {
        "revision": 3,
        "templates": [],
    }
    assert client.put(path, headers=owner, json=edited).status_code == 409
    assert client.get(cardio, headers=owner).json() == before
    user_id = client.get("/api/v1/me", headers=owner).json()["id"]
    assert client.put(path, headers=owner, json={**first, "revision": 3}).status_code == 200
    assert (
        client.request(
            "DELETE", "/api/v1/me/account", headers=owner, json={"confirmation": "DELETE"}
        ).status_code
        == 204
    )
    with get_session_context() as db:
        assert db.get(CardioTemplateLibrary, user_id) is None


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="PostgreSQL concurrent writes")
@pytest.mark.parametrize("revision", [0, 1])
def test_library_race_preserves_one_winner(client, revision):
    token = client.post(
        "/api/v1/auth/dev-login", json={"telegram_user_id": 76113, "is_coach": False}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    path = "/api/v1/workouts/cardio-templates"
    if revision:
        assert (
            client.put(path, headers=headers, json={"revision": 0, "templates": []}).status_code
            == 200
        )
    barrier = Barrier(2)

    def write(name):
        isolated = TestClient(app)
        try:
            item = {
                "name": name,
                "id": "00000000-0000-4000-8000-000000000075",
                "activity_type": "elliptical",
                "rounds": 3,
                "work": 45,
                "rest": 15,
                "warmup": 0,
                "cooldown": 0,
                "final_rest": False,
                "favorite": False,
            }
            barrier.wait(timeout=10)
            response = isolated.put(
                path, headers=headers, json={"revision": revision, "templates": [item]}
            )
            return response.status_code, response.json()
        finally:
            isolated.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, ["Утро", "Вечер"]))
    assert sorted(status for status, _ in results) == [200, 409]
    winner = next(body for status, body in results if status == 200)
    assert client.get(path, headers=headers).json() == winner
