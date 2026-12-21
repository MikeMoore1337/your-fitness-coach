from __future__ import annotations

import json
import time

from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.acquisition import FirstTouchAttribution
from fitminiapp_api.schemas.acquisition import FirstTouchAttributionRequest
from fitminiapp_api.services.growth_handoff import HANDOFF_MAX_AGE, NUTRITION_COOKIE, _fernet
from fitminiapp_api.services.public_programs import (
    PUBLIC_PROGRAM_ACCOUNT_PATH,
    PUBLIC_PROGRAM_TEMPLATE_SLUG,
)

_PUBLIC = "https://your-fitness-coach.ru"
_APP = "https://app.your-fitness-coach.ru"
_HANDOFF = f"{_PUBLIC}/api/v1/public/app-handoff"
_PREVIEW = f"{_APP}/api/v1/nutrition/targets/public-preview"
_TARGET = f"{_APP}/api/v1/nutrition/targets"
_TARGET_VALUES = {"calories": 2200, "protein_g": 135, "fat_g": 72, "carbs_g": 253}


def _login(client, telegram_id: int) -> dict[str, str]:
    response = client.post(
        f"{_APP}/api/v1/auth/dev-login",
        json={"telegram_user_id": telegram_id, "is_coach": False},
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _attribution(**overrides: str) -> dict[str, str]:
    data = {
        "first_touch_source": "google",
        "first_touch_medium": "organic",
        "first_landing_path": "/nutrition",
        "first_referrer": "https://www.google.com/search",
        "first_touch_at": "2026-09-10T09:30:00+03:00",
    }
    data.update(overrides)
    return data


def test_public_preview_is_private_and_saves_only_after_confirmation(client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "landing_domain", "your-fitness-coach.ru")
    authenticated = _login(client, 9_825_001)
    monkeypatch.setattr(settings, "app_env", "prod")

    prepared = client.post(
        _HANDOFF,
        headers={"Origin": _PUBLIC},
        json={
            "destination": "nutrition",
            "nutrition": _TARGET_VALUES,
            "attribution": _attribution(),
        },
    )
    assert prepared.status_code == 200, prepared.text
    assert prepared.json() == {"path": "/app?section=nutrition&public_kbju=1"}
    assert prepared.headers["cache-control"] == "no-store"
    cookies = prepared.headers.get_list("set-cookie")
    assert len(cookies) == 2
    for cookie in cookies:
        assert "Domain=your-fitness-coach.ru" in cookie
        assert "HttpOnly" in cookie and "Secure" in cookie
        assert f"Max-Age={HANDOFF_MAX_AGE}" in cookie
        assert '"calories"' not in cookie and "protein_g=" not in cookie

    assert client.post(_PREVIEW).status_code == 401
    first_touch = client.post(
        f"{_APP}/api/v1/me/acquisition",
        headers=authenticated,
        json=_attribution(
            first_landing_path="/app",
            first_touch_at="2026-09-10T10:00:00+03:00",
        ),
    )
    assert first_touch.status_code == 204
    user_id = client.get(f"{_APP}/api/v1/me", headers=authenticated).json()["id"]
    with get_session_context() as db:
        row = db.get(FirstTouchAttribution, user_id)
        assert row is not None
        assert row.first_landing_path == "/nutrition"
        assert row.first_referrer == "https://www.google.com"

    assert client.get(f"{_TARGET}/current", headers=authenticated).json() is None
    review = client.post(_PREVIEW, headers=authenticated)
    assert review.status_code == 200 and review.json() == _TARGET_VALUES
    assert review.headers["cache-control"] == "no-store, private"
    assert client.post(_PREVIEW, headers=authenticated).json() is None
    assert client.get(f"{_TARGET}/current", headers=authenticated).json() is None

    saved = client.post(f"{_TARGET}/manual", headers=authenticated, json=review.json())
    assert saved.status_code == 200, saved.text
    current = client.get(f"{_TARGET}/current", headers=authenticated).json()
    assert {key: current[key] for key in _TARGET_VALUES} == _TARGET_VALUES
    assert current["source"] == "manual"
    repeat = client.post(f"{_TARGET}/manual", headers=authenticated, json=review.json())
    assert repeat.status_code == 200
    assert repeat.json()["id"] == saved.json()["id"]


def test_public_handoff_rejects_bad_origin_and_non_target_data(client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "landing_domain", "your-fitness-coach.ru")
    common = {"destination": "nutrition", "nutrition": _TARGET_VALUES}
    assert client.post(_HANDOFF, json=common).status_code == 403
    assert (
        client.post(
            _HANDOFF, headers={"Origin": "https://unrelated.example"}, json=common
        ).status_code
        == 403
    )
    invalid = client.post(
        _HANDOFF,
        headers={"Origin": _PUBLIC},
        json={
            "destination": "nutrition",
            "nutrition": {**_TARGET_VALUES, "target_telegram_user_id": 300},
        },
    )
    assert invalid.status_code == 422
    assert "target_telegram_user_id" not in invalid.text
    assert "set-cookie" not in invalid.headers
    unknown = client.post(
        _HANDOFF,
        headers={"Origin": _PUBLIC},
        json={"destination": "exercise", "exercise_slug": "not-published"},
    )
    assert unknown.status_code == 422
    started = client.post(_HANDOFF, headers={"Origin": _PUBLIC}, json={"destination": "program"})
    assert started.status_code == 200
    assert started.json() == {"path": PUBLIC_PROGRAM_ACCOUNT_PATH}


def test_same_origin_private_dev_alias_is_allowed_only_in_dev(client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "frontend_base_url", "http://127.0.0.1:18080")
    dev_phone_origin = "http://isolated-dev.example:18080"
    kwargs = {"headers": {"Origin": dev_phone_origin}, "json": {"destination": "program"}}
    path = f"{dev_phone_origin}/api/v1/public/app-handoff"
    assert client.post(path, **kwargs).status_code == 200
    monkeypatch.setattr(settings, "app_env", "prod")
    assert client.post(path, **kwargs).status_code == 403


def test_public_nutrition_preview_rejects_expired_or_invalid_drafts(client) -> None:
    authenticated = _login(client, 9_825_002)
    expired = _fernet(NUTRITION_COOKIE).encrypt_at_time(
        json.dumps(_TARGET_VALUES).encode(), int(time.time()) - HANDOFF_MAX_AGE - 5
    )
    for cookie in (expired.decode(), "invalid-draft"):
        preview = client.post(
            _PREVIEW,
            headers={**authenticated, "Cookie": f"{NUTRITION_COOKIE}={cookie}"},
        )
        assert preview.status_code == 200 and preview.json() is None
        assert "Max-Age=0" in preview.headers["set-cookie"]
    assert client.get(f"{_TARGET}/current", headers=authenticated).json() is None


def test_public_program_activation_reuses_live_assignment(client) -> None:
    authenticated = _login(client, 9_825_003)
    templates = client.get(f"{_APP}/api/v1/programs/templates/mine", headers=authenticated).json()
    template = next(row for row in templates if row["slug"] == PUBLIC_PROGRAM_TEMPLATE_SLUG)
    url = f"{_APP}/api/v1/programs/templates/{template['id']}/assign-to-me"
    first = client.post(url, headers=authenticated, json={"public_handoff": True})
    assert first.status_code == 200, first.text
    assert first.json()["workouts_created"] == 3
    repeat = client.post(
        url, headers=authenticated, json={"public_handoff": True, "replace_active": True}
    )
    assert repeat.status_code == 200
    assert repeat.json()["workouts_created"] == 0
    assert repeat.json()["user_program_id"] == first.json()["user_program_id"]

    another = next(row for row in templates if row["slug"] != PUBLIC_PROGRAM_TEMPLATE_SLUG)
    response = client.post(
        f"{_APP}/api/v1/programs/templates/{another['id']}/assign-to-me",
        headers=authenticated,
        json={"public_handoff": True, "replace_active": True},
    )
    assert response.status_code == 404


def test_capability_paths_are_redacted_for_older_clients() -> None:
    data = FirstTouchAttributionRequest.model_validate(
        _attribution(
            first_landing_path="/share/public-capability",
            first_referrer=f"{_APP}/join/invite-capability",
        )
    )
    assert data.first_landing_path == "/share"
    assert data.first_referrer == f"{_APP}/join"


def test_public_program_copy_requires_activation_and_is_private(client) -> None:
    public_url = f"{_PUBLIC}/api/v1/public/programs/full-body-3-days"
    preview = client.get(public_url)
    assert preview.status_code == 200
    assert len(preview.json()["days"]) == 3
    owner = _login(client, 9_825_051)
    other = _login(client, 9_825_052)
    templates = f"{_APP}/api/v1/programs/templates"

    def source(headers):
        rows = client.get(f"{templates}/mine", headers=headers).json()
        return next(row for row in rows if row["slug"] == PUBLIC_PROGRAM_TEMPLATE_SLUG)

    original = source(owner)
    other_before = source(other)
    fields = ("exercise_id", "prescribed_sets", "prescribed_reps", "rest_seconds")
    days = [
        {
            "title": day["title"],
            "exercises": [
                {field: exercise[field] for field in fields} for exercise in day["exercises"]
            ],
        }
        for day in original["days"]
    ]
    assert [day["title"] for day in days] == [day["title"] for day in preview.json()["days"]]
    days[0]["title"] = "Мой первый день"
    result = client.post(
        templates,
        headers=owner,
        json={
            "title": "Моя копия",
            "mode": "self",
            "level": original["level"],
            "goal": original["goal"],
            "days": days,
            "assign_after_create": False,
        },
    )
    assert result.status_code == 200, result.text
    copy = result.json()
    assert copy["assigned_program_id"] is None and copy["workouts_created"] == 0
    assert copy["template"]["days"][0]["title"] == "Мой первый день"
    copy_id = copy["template"]["id"]
    assert copy_id != original["id"]
    assert client.get(f"{templates}/{copy_id}", headers=other).status_code in (403, 404)
    assert client.get(f"{_APP}/api/v1/workouts/today", headers=owner).status_code == 404
    assigned = client.post(f"{templates}/{copy_id}/assign-to-me", headers=owner, json={})
    assert assigned.status_code == 200, assigned.text
    assert assigned.json()["workouts_created"] == 3
    workout = client.get(f"{_APP}/api/v1/workouts/today", headers=owner)
    assert workout.status_code == 200
    start = f"{_APP}/api/v1/workouts/{workout.json()['id']}/start"
    assert client.post(start, headers=other).status_code in (403, 404)
    assert client.post(start, headers=owner).status_code == 200
    assert source(owner) == original
    assert source(other) == other_before
    assert client.get(public_url).json() == preview.json()
