from datetime import date
from types import SimpleNamespace

from fitminiapp_api.services.progress_insights import explain


def test_insights_filter_gap_and_preserve_sources():
    a = SimpleNamespace(
        start=date(2024, 2, 23),
        end=date(2024, 2, 29),
        measurement_days={"weight_kg": 7},
        nutrition_samples={"calories": 5},
        volume_sets=8,
    )
    b = SimpleNamespace(
        start=date(2024, 3, 8),
        end=date(2024, 3, 14),
        measurement_days={"weight_kg": 1},
        nutrition_samples={},
        volume_sets=4,
    )
    events = [
        SimpleNamespace(day=day, source="program", kind="assigned", object_id=111)
        for day in (a.end, date(2024, 3, 3), b.start)
    ]
    metrics = {
        "weight_kg": SimpleNamespace(previous=79.2, current=78.8, delta=-0.4),
        "calories": SimpleNamespace(previous=2300, current=None, delta=None),
        "volume_kg_week": SimpleNamespace(previous=30000, current=28000, delta=-2000),
    }
    weight, nutrition, volume = explain(a, b, metrics, events)
    assert (
        weight.source == "body" and weight.previous_from == a.start and weight.current_to == b.end
    )
    assert "0,4 кг меньше" in weight.text and "1 из 7" in weight.text
    assert any("мало замеров" in x for x in weight.limitations)
    assert [e.day for e in weight.events] == [a.end, b.start]
    assert any("Причину" in x for x in weight.limitations)
    assert "Нет данных для сравнения" in nutrition.text
    assert "2000 кг меньше" in volume.text
    assert any("оборудование" in x for x in volume.limitations)
    assert explain(a, b, {}, []) == []
    assert any("пересекаются" in x for x in explain(a, a, metrics, [])[0].limitations)


def test_personal_insights_and_goal_context(client):
    from datetime import timedelta

    from fitminiapp_api.core.timezone import today_msk

    def login(uid):
        token = client.post("/api/v1/auth/dev-login", json={"telegram_user_id": uid}).json()[
            "access_token"
        ]
        return {"Authorization": "Bearer " + token}

    owner = login(67755)
    other = login(67756)
    url = "/api/v1/workouts/progress/insights"
    today = today_msk()
    assert client.get(url).status_code == 401
    assert client.get(url, headers=owner, params={"previous_from": today}).status_code == 422
    for d, w in [(today - timedelta(days=7), 79.2), (today, 78.8)]:
        response = client.post(
            "/api/v1/workouts/diary",
            headers=owner,
            json={"measured_on": d.isoformat(), "weight_kg": w},
        )
        assert response.status_code == 200, response.text
    saved = client.post(
        "/api/v1/me/goals",
        headers=owner,
        json={
            "title": "Вес",
            "metric": "weight_kg",
            "started_on": today.isoformat(),
            "deadline": today.isoformat(),
            "baseline": 80,
            "target": 75,
        },
    )
    assert saved.status_code == 201
    result = client.get(url, headers=owner)
    weight = next(r for r in result.json() if r["metric"] == "weight_kg")
    assert "0,4 кг меньше" in weight["text"]
    assert weight["events"][0]["source"] == "goal"
    assert weight["events"][0]["object_id"] == saved.json()["goal_id"]
    assert client.get(url, headers=other).json() == []
    params = dict.fromkeys(("previous_from", "previous_to", "current_from", "current_to"), today)
    same = client.get(url, headers=owner, params=params).json()
    assert len(same[0]["events"]) == 1
