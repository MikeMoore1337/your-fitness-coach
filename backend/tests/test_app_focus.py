import pytest


def login(client, identity):
    response = client.post("/api/v1/auth/dev-login", json={"telegram_user_id": identity})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_focus_is_optional_owned_and_does_not_grant_roles(client):
    url = "/api/v1/me/app-focus"
    owner, other = login(client, 190291), login(client, 190292)
    previous = client.get("/api/v1/me", headers=other).json()
    for focus in ("training", "nutrition", "both", "guided", "coaching", "skipped"):
        saved = client.patch(url, headers=owner, json={"app_focus": focus})
        assert saved.status_code == 200
        assert saved.json()["app_focus"] == focus
        assert not any(saved.json()[role] for role in ("is_admin", "is_root", "is_coach"))
        assert client.get("/api/v1/me", headers=owner).json()["app_focus"] == focus
    assert client.get("/api/v1/me", headers=other).json()["app_focus"] == previous["app_focus"]
    assert (
        client.get("/api/v1/me/export", headers=owner).json()["account"]["app_focus"] == "skipped"
    )


@pytest.mark.parametrize(
    "body",
    [
        {"app_focus": "pending"},
        {"app_focus": None},
        {"app_focus": "coaching", "is_coach": True},
        {"app_focus": "unknown"},
    ],
)
def test_focus_rejects_invalid_writes(client, body):
    assert (
        client.patch("/api/v1/me/app-focus", headers=login(client, 190293), json=body).status_code
        == 422
    )
