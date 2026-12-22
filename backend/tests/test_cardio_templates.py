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
    assert client.get("/api/v1/me/export", headers=owner).json()["cardio_templates"] == [template]
    edited = {"revision": 1, "templates": [{**template, "name": "Спринт", "favorite": False}]}
    assert client.put(path, headers=owner, json=edited).json()["revision"] == 2
    assert client.put(path, headers=owner, json=first).status_code == 409
    assert client.get(path, headers=login(76101)).json() == {**edited, "revision": 2}
    assert client.put(path, headers=owner, json={"revision": 2, "templates": []}).json() == {
        "revision": 3,
        "templates": [],
    }
    assert client.put(path, headers=owner, json=edited).status_code == 409
