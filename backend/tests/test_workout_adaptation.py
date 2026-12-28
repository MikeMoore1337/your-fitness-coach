import pytest

from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.program import UserProgram, UserWorkout, WorkoutAdaptation


def _auth(client, telegram_user_id: int) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/dev-login",
        json={"telegram_user_id": telegram_user_id, "is_coach": False},
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _assign_today_workout(
    client,
    headers: dict[str, str],
    slugs: list[str],
    *,
    prescribed_sets: int = 3,
    prescribed_duration_minutes: int | None = None,
) -> dict:
    catalog = client.get("/api/v1/programs/exercises", headers=headers).json()
    exercise_ids = {item["slug"]: item["id"] for item in catalog}
    response = client.post(
        "/api/v1/programs/templates",
        headers=headers,
        json={
            "title": "Адаптация на сегодня",
            "goal": "recomposition",
            "level": "intermediate",
            "mode": "self",
            "assign_after_create": True,
            "days": [
                {
                    "title": "Тренировка A",
                    "exercises": [
                        {
                            "exercise_id": exercise_ids[slug],
                            "prescribed_sets": prescribed_sets,
                            "prescribed_reps": "8-10",
                            "rest_seconds": 90,
                            **(
                                {"prescribed_duration_minutes": prescribed_duration_minutes}
                                if prescribed_duration_minutes is not None
                                else {}
                            ),
                        }
                        for slug in slugs
                    ],
                }
            ],
        },
    )
    assert response.status_code == 200, response.text
    today = client.get("/api/v1/workouts/today", headers=headers)
    assert today.status_code == 200
    return today.json()


def _bench_replacement(client, headers: dict[str, str], workout: dict) -> dict:
    target_id = workout["exercises"][0]["id"]
    response = client.get(
        f"/api/v1/workouts/{workout['id']}/exercises/{target_id}/alternatives",
        params={
            "available_equipment_ids": ["dumbbell", "bench"],
        },
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return next(item for item in response.json() if item["title"] == "Жим гантелей лежа")


def _bench_replacement_payload(workout: dict, replacement: dict) -> dict:
    return {
        "reason": "replace_exercise",
        "target_workout_exercise_id": workout["exercises"][0]["id"],
        "replacement_exercise_id": replacement["exercise_id"],
        "available_equipment_ids": ["dumbbell", "bench"],
    }


def test_active_profile_accessories_are_checked_again_and_stale_preview_is_rejected(client) -> None:
    headers = _auth(client, 1203010)
    workout = _assign_today_workout(client, headers, ["lat-pulldown"])
    catalog = client.get("/api/v1/programs/exercises", headers=headers).json()
    pullup_id = next(item["id"] for item in catalog if item["slug"] == "pull-up")
    path = "/api/v1/me/equipment-profiles"
    created = client.put(
        path,
        headers=headers,
        json={"revision": 0, "profiles": [{"name": "Дом", "equipment_ids": ["bodyweight"]}]},
    ).json()
    created["active_profile_id"] = created["profiles"][0]["id"]
    state = client.put(path, headers=headers, json=created).json()
    alternatives_path = (
        f"/api/v1/workouts/{workout['id']}/exercises/{workout['exercises'][0]['id']}/alternatives"
    )
    params = {"available_equipment_ids": ["bodyweight"]}
    missing = client.get(alternatives_path, headers=headers, params=params)
    assert missing.status_code == 200
    assert pullup_id not in {item["exercise_id"] for item in missing.json()}

    state["profiles"][0]["equipment_ids"].append("pullup_bar")
    state = client.put(path, headers=headers, json=state).json()
    present = client.get(alternatives_path, headers=headers, params=params)
    assert present.status_code == 200
    assert pullup_id in {item["exercise_id"] for item in present.json()}
    spoofed = client.get(
        alternatives_path, headers=headers, params={"available_equipment_ids": ["pullup_bar"]}
    )
    assert spoofed.status_code == 422

    payload = {
        "reason": "replace_exercise",
        "target_workout_exercise_id": workout["exercises"][0]["id"],
        "replacement_exercise_id": pullup_id,
        "available_equipment_ids": ["bodyweight"],
    }
    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview", headers=headers, json=payload
    )
    assert preview.status_code == 200, preview.text
    state["profiles"][0]["equipment_ids"].remove("pullup_bar")
    assert client.put(path, headers=headers, json=state).status_code == 200
    applied = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert applied.status_code == 409
    after = client.get("/api/v1/workouts/today", headers=headers).json()
    assert after["exercises"][0]["exercise_id"] == workout["exercises"][0]["exercise_id"]
    with get_session_context() as db:
        assert db.query(WorkoutAdaptation).count() == 0


def test_different_environment_keeps_unknown_equipment_unchanged(client) -> None:
    headers = _auth(client, 1203011)
    workout = _assign_today_workout(client, headers, ["lat-pulldown"])
    path = "/api/v1/me/equipment-profiles"
    state = client.put(
        path, headers=headers, json={"revision": 0, "profiles": [{"name": "Дом"}]}
    ).json()
    state["active_profile_id"] = state["profiles"][0]["id"]
    assert client.put(path, headers=headers, json=state).status_code == 200
    response = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json={"reason": "different_environment", "available_equipment_ids": ["bodyweight"]},
    )
    assert response.status_code == 200, response.text
    assert response.json()["changes"] == []
    assert any("оставлены без изменений" in warning for warning in response.json()["warnings"])
    assert (
        client.get("/api/v1/workouts/today", headers=headers).json()["exercises"][0]["exercise_id"]
        == workout["exercises"][0]["exercise_id"]
    )


def test_profile_changes_preserve_completed_history_and_another_users_assignment(client) -> None:
    owner = _auth(client, 1203012)
    other = _auth(client, 1203013)
    workout = _assign_today_workout(client, owner, ["bench-press"], prescribed_sets=1)
    other_workout = _assign_today_workout(client, other, ["squat"], prescribed_sets=1)
    started = client.post(f"/api/v1/workouts/{workout['id']}/start", headers=owner).json()
    set_id = started["exercises"][0]["sets"][0]["id"]
    assert (
        client.patch(
            f"/api/v1/workouts/sets/{set_id}",
            headers=owner,
            json={"actual_reps": 8, "actual_weight": 42, "is_completed": True},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/workouts/{workout['id']}/finish",
            headers=owner,
            json={"confirm_incomplete": True},
        ).status_code
        == 200
    )
    history_before = client.get("/api/v1/workouts/history", headers=owner).json()
    other_before = client.get("/api/v1/workouts/today", headers=other).json()
    assert other_before["id"] == other_workout["id"]
    path = "/api/v1/me/equipment-profiles"
    state = client.put(
        path,
        headers=owner,
        json={"revision": 0, "profiles": [{"name": "Дом", "equipment_ids": ["dumbbell"]}]},
    ).json()
    state["active_profile_id"] = state["profiles"][0]["id"]
    state = client.put(path, headers=owner, json=state).json()
    state["active_profile_id"] = None
    state["profiles"] = []
    assert client.put(path, headers=owner, json=state).status_code == 200
    assert client.get("/api/v1/workouts/history", headers=owner).json() == history_before
    assert client.get("/api/v1/workouts/today", headers=other).json() == other_before
    assert client.get(path, headers=other).json()["profiles"] == []


def test_time_budget_preview_cancel_apply_and_history_show_actual_workout(client) -> None:
    headers = _auth(client, 93501)
    original = _assign_today_workout(
        client,
        headers,
        ["bench-press", "squat", "dumbbell-curl", "crunch", "standing-calf-raise"],
    )
    payload = {"reason": "limited_time", "time_budget_minutes": 20}

    preview = client.post(
        f"/api/v1/workouts/{original['id']}/adaptations/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text
    preview_data = preview.json()
    assert preview_data["status"] == "preview"
    assert preview_data["original_estimated_minutes"] > 20
    assert preview_data["adapted_estimated_minutes"] <= 20
    assert {item["priority"] for item in preview_data["original_exercises"][:2]} == {"core"}
    assert all(
        change["from_title"]
        not in {item["title"] for item in preview_data["original_exercises"][:2]}
        for change in preview_data["changes"]
    )

    # Preview/cancel is read-only: without apply the materialized workout is unchanged.
    unchanged = client.get("/api/v1/workouts/today", headers=headers).json()
    assert [item["exercise_id"] for item in unchanged["exercises"]] == [
        item["exercise_id"] for item in original["exercises"]
    ]
    with get_session_context() as db:
        assert db.query(WorkoutAdaptation).count() == 0

    applied = client.post(
        f"/api/v1/workouts/{original['id']}/adaptations/apply",
        headers=headers,
        json={**payload, "preview_token": preview_data["preview_token"]},
    )
    assert applied.status_code == 200, applied.text
    applied_data = applied.json()
    assert len(applied_data["workout"]["exercises"]) == len(preview_data["adapted_exercises"])
    retried = client.post(
        f"/api/v1/workouts/{original['id']}/adaptations/apply",
        headers=headers,
        json={**payload, "preview_token": preview_data["preview_token"]},
    )
    assert retried.status_code == 200
    assert retried.json()["adaptation_id"] == applied_data["adaptation_id"]
    with get_session_context() as db:
        assert db.query(WorkoutAdaptation).count() == 1

    started = client.post(
        f"/api/v1/workouts/{original['id']}/start",
        headers=headers,
    )
    assert started.status_code == 200
    set_id = started.json()["exercises"][0]["sets"][0]["id"]
    assert (
        client.patch(
            f"/api/v1/workouts/sets/{set_id}",
            headers=headers,
            json={"actual_reps": 8, "actual_weight": 20, "is_completed": True},
        ).status_code
        == 200
    )
    finished = client.post(
        f"/api/v1/workouts/{original['id']}/finish",
        headers=headers,
        json={"confirm_incomplete": True},
    )
    assert finished.status_code == 200

    history = client.get("/api/v1/workouts/history", headers=headers).json()
    assert len(history) == 1
    assert [item["title"] for item in history[0]["exercises"]] == [
        item["title"] for item in preview_data["adapted_exercises"]
    ]
    assert history[0]["adaptations"][0]["reason"] == "limited_time"
    assert history[0]["adaptations"][0]["changes"] == preview_data["changes"]


def test_replacement_requires_curated_compatible_alternative_and_fresh_preview(client) -> None:
    headers = _auth(client, 93502)
    workout = _assign_today_workout(client, headers, ["bench-press"], prescribed_sets=1)
    workout_exercise_id = workout["exercises"][0]["id"]
    query = "available_equipment_ids=dumbbell&available_equipment_ids=bench"
    alternatives = client.get(
        f"/api/v1/workouts/{workout['id']}/exercises/{workout_exercise_id}/alternatives?{query}",
        headers=headers,
    )
    assert alternatives.status_code == 200
    assert all(
        "curated_pair" in item["reason_keys"]
        or {"movement_pattern", "primary_muscle"}.issubset(item["reason_keys"])
        for item in alternatives.json()
    )
    replacement = next(item for item in alternatives.json() if item["title"] == "Жим гантелей лежа")
    catalog = client.get("/api/v1/programs/exercises", headers=headers).json()
    matching = next(item for item in catalog if item["id"] == replacement["exercise_id"])
    assert replacement["aliases"] == matching["aliases"]
    assert "dumbbell bench press" in replacement["aliases"]
    assert replacement["media_thumbnail_url"] == (
        "/static/exercise-guides/gymvisual/dumbbell-bench-press-0289-SpYC0Kp.jpg"
    )
    assert replacement["media_thumbnail_sources"]
    assert all(
        source["url"].startswith("/static/exercise-guides/")
        for source in replacement["media_thumbnail_sources"]
    )
    avoided = client.patch(
        "/api/v1/me/profile",
        headers=headers,
        json={
            "training_preferences": {
                "avoided_exercises": [{"exercise_id": replacement["exercise_id"]}]
            }
        },
    )
    assert avoided.status_code == 200, avoided.text
    filtered = client.get(
        f"/api/v1/workouts/{workout['id']}/exercises/{workout_exercise_id}/alternatives?{query}",
        headers=headers,
    )
    assert replacement["exercise_id"] not in {item["exercise_id"] for item in filtered.json()}
    assert (
        client.patch(
            "/api/v1/me/profile",
            headers=headers,
            json={"training_preferences": {}},
        ).status_code
        == 200
    )
    payload = {
        "reason": "replace_exercise",
        "target_workout_exercise_id": workout_exercise_id,
        "replacement_exercise_id": replacement["exercise_id"],
        "available_equipment_ids": ["dumbbell", "bench"],
    }
    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["changes"][0]["to_title"] == "Жим гантелей лежа"

    mismatch = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json={**payload, "available_equipment_ids": ["bodyweight"]},
    )
    assert mismatch.status_code == 409
    assert "недоступное оборудование" in mismatch.json()["detail"]

    stale = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/apply",
        headers=headers,
        json={
            **payload,
            "available_equipment_ids": ["dumbbell", "bench", "bodyweight"],
            "preview_token": preview.json()["preview_token"],
        },
    )
    assert stale.status_code == 409
    assert "preview заново" in stale.json()["detail"]


def test_completed_exercise_history_is_private_and_requires_a_logged_set(client) -> None:
    from fitminiapp_api.services.workout_adaptation import _performed_exercises

    owner = _auth(client, 93071)
    other = _auth(client, 93072)
    oid = client.get("/api/v1/me", headers=owner).json()["id"]
    other_id = client.get("/api/v1/me", headers=other).json()["id"]
    workout = _assign_today_workout(
        client, owner, ["dumbbell-bench-press", "squat"], prescribed_sets=1
    )
    path = f"/api/v1/workouts/{workout['id']}"
    active = client.post(path + "/start", headers=owner).json()
    item = active["exercises"][0]
    assert (
        client.patch(
            f"/api/v1/workouts/sets/{item['sets'][0]['id']}",
            headers=owner,
            json={"is_completed": True, "actual_reps": 8, "actual_weight": 20},
        ).status_code
        == 200
    )
    with get_session_context() as db:
        assert not _performed_exercises(db, oid)
    assert (
        client.post(path + "/finish", headers=owner, json={"confirm_incomplete": True}).status_code
        == 200
    )
    with get_session_context() as db:
        assert _performed_exercises(db, oid) == {item["exercise_id"]}
        assert not _performed_exercises(db, other_id)


def test_coach_assignment_blocks_only_partial_replacement_in_active_workout(client) -> None:
    from test_coach_program_rollout import _setup_coach_clients, _template_payload

    coach, (owner,), ((_, telegram_id),) = _setup_coach_clients(client, count=1)
    catalog = client.get("/api/v1/programs/exercises", headers=coach).json()
    bench = next(item["id"] for item in catalog if item["slug"] == "bench-press")
    plan = _template_payload(bench, title="План тренера", sets=3, telegram_user_id=telegram_id)
    created = client.post(
        "/api/v1/programs/templates",
        headers=coach,
        json={**plan, "assign_after_create": True},
    )
    assert created.is_success, created.text
    today = "/api/v1/workouts/today"
    planned = client.get(today, headers=owner).json()
    path = f"/api/v1/workouts/{planned['id']}"
    active = client.post(path + "/start", headers=owner).json()
    replacement = _bench_replacement(client, owner, active)
    payload = _bench_replacement_payload(active, replacement)
    assert client.post(path + "/adaptations/preview", headers=owner, json=payload).is_success
    set_id = active["exercises"][0]["sets"][0]["id"]
    assert client.patch(
        f"/api/v1/workouts/sets/{set_id}",
        headers=owner,
        json={"actual_reps": 8, "actual_weight": 80, "is_completed": True},
    ).is_success
    resumed = client.get(today, headers=owner).json()
    rejected = client.post(
        path + "/adaptations/preview", headers=owner, json={**payload, "remaining_only": True}
    )
    assert rejected.status_code == 409
    assert client.get(today, headers=owner).json()["exercises"] == resumed["exercises"]
    assert active["assigned_by_coach"] is True
    assert resumed["assigned_by_coach"] is True


def test_explicit_partial_replacement_keeps_original_facts_and_rejects_stale_preview(
    client,
) -> None:
    owner = _auth(client, 93671)
    plan = _assign_today_workout(client, owner, ["bench-press", "squat"], prescribed_sets=3)
    path = f"/api/v1/workouts/{plan['id']}"
    active = client.post(path + "/start", headers=owner).json()
    original = active["exercises"][0]

    def log(index):
        assert (
            client.patch(
                f"/api/v1/workouts/sets/{original['sets'][index]['id']}",
                headers=owner,
                json={"actual_reps": 8, "actual_weight": 80, "is_completed": True},
            ).status_code
            == 200
        )

    log(0)
    assert active["assigned_by_coach"] is False
    assert client.get("/api/v1/workouts/today", headers=owner).json()["assigned_by_coach"] is False
    replacement = _bench_replacement(client, owner, active)
    payload = _bench_replacement_payload(active, replacement)

    def preview():
        return client.post(path + "/adaptations/preview", headers=owner, json=payload)

    assert preview().status_code == 409
    payload["remaining_only"] = True
    first = preview().json()
    assert [row["prescribed_sets"] for row in first["adapted_exercises"]] == [1, 2, 3]
    log(1)

    def apply(data):
        return client.post(
            path + "/adaptations/apply",
            headers=owner,
            json={**payload, "preview_token": data["preview_token"]},
        )

    assert apply(first).status_code == 409
    second = preview().json()
    response = apply(second)
    assert response.status_code == 200, response.text
    rows = response.json()["workout"]["exercises"]
    assert [row["exercise_id"] for row in rows] == [
        original["exercise_id"],
        replacement["exercise_id"],
        active["exercises"][1]["exercise_id"],
    ]
    assert [row["actual_weight"] for row in rows[0]["sets"]] == [80, 80]
    assert len(rows[1]["sets"]) == 1
    fresh = rows[1]["sets"][0]
    assert fresh["actual_weight"] is None
    assert fresh["id"] not in {row["id"] for row in original["sets"]}
    assert apply(second).json()["adaptation_id"] == response.json()["adaptation_id"]
    assert (
        client.patch(
            f"/api/v1/workouts/sets/{original['sets'][-1]['id']}",
            headers=owner,
            json={"actual_weight": 99},
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"/api/v1/workouts/sets/{fresh['id']}",
            headers=owner,
            json={"actual_reps": 8, "actual_weight": 20, "is_completed": True},
        ).status_code
        == 200
    )
    assert (
        client.post(path + "/finish", headers=owner, json={"confirm_incomplete": True}).status_code
        == 200
    )
    history = client.get("/api/v1/workouts/history", headers=owner).json()[0]["exercises"]
    assert [item["exercise_id"] for item in history[:2]] == [
        original["exercise_id"],
        replacement["exercise_id"],
    ]
    assert [item["prescribed_sets"] for item in history[:2]] == [2, 1]


def test_replacement_does_not_transfer_load_targets(client) -> None:
    from fitminiapp_api.models.program import UserWorkoutExercise

    headers = _auth(client, 93555)
    original = _assign_today_workout(client, headers, ["bench-press"], prescribed_sets=1)
    target = original["exercises"][0]["id"]
    with get_session_context() as db:
        row = db.get(UserWorkoutExercise, target)
        row.prescription = {
            "metric_type": "strength",
            "segments": [
                {
                    "position": 1,
                    "role": "working",
                    "rep_target": {"kind": "exact", "value": 8},
                    "load_target": {"kind": "absolute", "value": 80},
                }
            ],
        }
        db.commit()
    payload = _bench_replacement_payload(original, _bench_replacement(client, headers, original))
    path = f"/api/v1/workouts/{original['id']}/adaptations"
    data = client.post(path + "/preview", headers=headers, json=payload).json()
    assert (
        data["original_exercises"][0]["prescription"]["segments"][0]["load_target"]["value"] == 80
    )
    assert (
        data["adapted_exercises"][0]["prescription"]["segments"][0]["load_target"]["kind"]
        == "user_selected"
    )
    response = client.post(
        path + "/apply", headers=headers, json={**payload, "preview_token": data["preview_token"]}
    )
    assert response.status_code == 200, response.text
    with get_session_context() as db:
        assert (
            db.get(UserWorkoutExercise, target).prescription["segments"][0]["load_target"]["value"]
            is None
        )
        assert (
            db.query(WorkoutAdaptation)
            .one()
            .original_snapshot["exercises"][0]["prescription"]["segments"][0]["load_target"][
                "value"
            ]
            == 80
        )


def test_in_progress_replacement_preserves_other_results_and_is_exported(client) -> None:
    headers = _auth(client, 93505)
    original = _assign_today_workout(
        client,
        headers,
        ["bench-press", "squat"],
        prescribed_sets=1,
    )
    started = client.post(f"/api/v1/workouts/{original['id']}/start", headers=headers)
    assert started.status_code == 200, started.text
    active = started.json()
    target = active["exercises"][0]
    other = active["exercises"][1]
    other_set = other["sets"][0]
    logged_other = client.patch(
        f"/api/v1/workouts/sets/{other_set['id']}",
        headers=headers,
        json={
            "actual_reps": 8,
            "actual_weight": 40,
            "rir": "2",
            "reached_failure": False,
            "is_completed": True,
        },
    )
    assert logged_other.status_code == 200, logged_other.text
    user_id = client.get("/api/v1/me", headers=headers).json()["id"]
    with get_session_context() as db:
        program = (
            db.query(UserProgram)
            .filter(UserProgram.user_id == user_id, UserProgram.is_active.is_(True))
            .one()
        )
        program_snapshot = {
            "status": program.status,
            "is_active": program.is_active,
            "current_revision_number": program.current_revision_number,
            "template": [
                (item.id, item.exercise_id, item.prescribed_sets, item.prescribed_reps)
                for day in program.template.days
                for item in day.exercises
            ],
            "revisions": [
                (item.revision_number, item.change_kind, item.changed_fields)
                for item in program.revisions
            ],
        }
    replacement = _bench_replacement(client, headers, active)
    payload = _bench_replacement_payload(active, replacement)

    preview = client.post(
        f"/api/v1/workouts/{active['id']}/adaptations/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text
    preview_data = preview.json()
    assert preview_data["status"] == "preview"
    assert preview_data["ruleset_version"] == "workout-adaptation-v2"
    assert preview_data["changes"][0]["from_exercise_id"] == target["exercise_id"]
    assert preview_data["changes"][0]["to_exercise_id"] == replacement["exercise_id"]
    with get_session_context() as db:
        preview_event = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_outcome",
                AuditEvent.resource_id == str(active["id"]),
                AuditEvent.details["outcome"].as_string() == "preview_created",
            )
            .one()
        )
        assert preview_event.details["workout_status"] == "in_progress"

    applied = client.post(
        f"/api/v1/workouts/{active['id']}/adaptations/apply",
        headers=headers,
        json={**payload, "preview_token": preview_data["preview_token"]},
    )
    assert applied.status_code == 200, applied.text
    applied_workout = applied.json()["workout"]
    assert applied_workout["status"] == "in_progress"
    replaced = next(item for item in applied_workout["exercises"] if item["id"] == target["id"])
    preserved = next(item for item in applied_workout["exercises"] if item["id"] == other["id"])
    assert replaced["exercise_id"] == replacement["exercise_id"]
    assert replaced["sets"][0]["actual_reps"] is None
    assert replaced["sets"][0]["actual_weight"] is None
    assert preserved["sets"][0]["actual_reps"] == 8
    assert preserved["sets"][0]["actual_weight"] == 40
    assert preserved["sets"][0]["rir"] == "2"
    assert preserved["sets"][0]["reached_failure"] is False
    assert preserved["sets"][0]["is_completed"] is True

    retried = client.post(
        f"/api/v1/workouts/{active['id']}/adaptations/apply",
        headers=headers,
        json={**payload, "preview_token": preview_data["preview_token"]},
    )
    assert retried.status_code == 200, retried.text
    assert retried.json()["adaptation_id"] == applied.json()["adaptation_id"]
    conflicting = client.post(
        f"/api/v1/workouts/{active['id']}/adaptations/apply",
        headers=headers,
        json={
            **payload,
            "available_equipment_ids": ["dumbbell", "bench", "bodyweight"],
            "preview_token": preview_data["preview_token"],
        },
    )
    assert conflicting.status_code == 409, conflicting.text

    with get_session_context() as db:
        adaptation = db.query(WorkoutAdaptation).one()
        assert adaptation.original_snapshot["status"] == "in_progress"
        assert adaptation.applied_diff == preview_data["changes"]
        audit = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_applied",
                AuditEvent.resource_id == str(active["id"]),
            )
            .one()
        )
        assert audit.details["outcome"] == "applied"
        assert audit.details["workout_status"] == "in_progress"
        program = db.query(UserProgram).filter(UserProgram.user_id == user_id).one()
        assert {
            "status": program.status,
            "is_active": program.is_active,
            "current_revision_number": program.current_revision_number,
            "template": [
                (item.id, item.exercise_id, item.prescribed_sets, item.prescribed_reps)
                for day in program.template.days
                for item in day.exercises
            ],
            "revisions": [
                (item.revision_number, item.change_kind, item.changed_fields)
                for item in program.revisions
            ],
        } == program_snapshot

        stale_event = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_outcome",
                AuditEvent.resource_id == str(active["id"]),
                AuditEvent.details["outcome"].as_string() == "rejected_stale",
            )
            .one()
        )
        assert stale_event.details["reason"] == "replace_exercise"

    finished = client.post(
        f"/api/v1/workouts/{active['id']}/finish",
        headers=headers,
        json={"confirm_incomplete": True},
    )
    assert finished.status_code == 200, finished.text
    history = client.get("/api/v1/workouts/history", headers=headers)
    assert history.status_code == 200, history.text
    assert history.json()[0]["exercises"][0]["exercise_id"] == replacement["exercise_id"]

    exported = client.get("/api/v1/me/export", headers=headers)
    assert exported.status_code == 200, exported.text
    export_workout = exported.json()["programs"][0]["workouts"][0]
    assert export_workout["adaptations"][0]["applied_diff"] == preview_data["changes"]
    assert export_workout["adaptations"][0]["original_snapshot"]["status"] == "in_progress"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("actual_reps", 8),
        ("actual_weight", 40),
        ("rir", "2"),
        ("reached_failure", False),
        ("is_completed", True),
    ],
)
def test_in_progress_replacement_rejects_strength_execution_evidence(
    client,
    field: str,
    value,
) -> None:
    headers = _auth(client, 93510)
    workout = _assign_today_workout(client, headers, ["bench-press"], prescribed_sets=1)
    started = client.post(f"/api/v1/workouts/{workout['id']}/start", headers=headers)
    assert started.status_code == 200, started.text
    replacement = _bench_replacement(client, headers, started.json())
    set_id = started.json()["exercises"][0]["sets"][0]["id"]
    logged = client.patch(
        f"/api/v1/workouts/sets/{set_id}",
        headers=headers,
        json={field: value},
    )
    assert logged.status_code == 200, logged.text
    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json=_bench_replacement_payload(started.json(), replacement),
    )
    assert preview.status_code == 409, preview.text
    assert "фактические данные" in preview.json()["detail"]
    with get_session_context() as db:
        assert db.query(WorkoutAdaptation).count() == 0
        rejected_event = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_outcome",
                AuditEvent.resource_id == str(workout["id"]),
                AuditEvent.details["outcome"].as_string() == "rejected_target_started",
            )
            .one()
        )
        assert rejected_event.details["reason"] == "replace_exercise"


def test_in_progress_replacement_without_compatible_alternative_is_audited(client) -> None:
    headers = _auth(client, 93525)
    workout = _assign_today_workout(client, headers, ["deadlift"], prescribed_sets=1)
    started = client.post(f"/api/v1/workouts/{workout['id']}/start", headers=headers)
    assert started.status_code == 200, started.text
    target_id = started.json()["exercises"][0]["id"]
    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json={
            "reason": "unavailable_equipment",
            "target_workout_exercise_id": target_id,
            "available_equipment_ids": ["bodyweight"],
        },
    )
    assert preview.status_code == 409, preview.text
    assert "нет проверенной замены" in preview.json()["detail"]
    with get_session_context() as db:
        assert db.query(WorkoutAdaptation).count() == 0
        event = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_outcome",
                AuditEvent.resource_id == str(workout["id"]),
                AuditEvent.details["outcome"].as_string() == "no_compatible_alternative",
            )
            .one()
        )
        assert event.details["workout_status"] == "in_progress"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("duration_minutes", 20),
        ("distance_km", 3.5),
        ("average_heart_rate_bpm", 145),
        ("heart_rate_zone", 3),
    ],
)
def test_in_progress_cardio_replacement_rejects_cardio_execution_evidence(
    client,
    field: str,
    value,
) -> None:
    headers = _auth(client, 93520)
    workout = _assign_today_workout(
        client,
        headers,
        ["stationary-bike"],
        prescribed_sets=1,
        prescribed_duration_minutes=30,
    )
    started = client.post(f"/api/v1/workouts/{workout['id']}/start", headers=headers)
    assert started.status_code == 200, started.text
    set_id = started.json()["exercises"][0]["sets"][0]["id"]
    logged = client.patch(
        f"/api/v1/workouts/sets/{set_id}",
        headers=headers,
        json={field: value},
    )
    assert logged.status_code == 200, logged.text
    target_id = started.json()["exercises"][0]["id"]
    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json={
            "reason": "replace_exercise",
            "target_workout_exercise_id": target_id,
            "replacement_exercise_id": 1,
            "available_equipment_ids": ["cardio"],
        },
    )
    assert preview.status_code == 409, preview.text
    assert "фактические данные" in preview.json()["detail"]


def test_in_progress_replacement_rejects_target_started_after_preview(client) -> None:
    headers = _auth(client, 93530)
    workout = _assign_today_workout(client, headers, ["bench-press"], prescribed_sets=1)
    started = client.post(f"/api/v1/workouts/{workout['id']}/start", headers=headers)
    assert started.status_code == 200, started.text
    active = started.json()
    replacement = _bench_replacement(client, headers, active)
    payload = _bench_replacement_payload(active, replacement)
    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text
    target_set_id = active["exercises"][0]["sets"][0]["id"]
    logged = client.patch(
        f"/api/v1/workouts/sets/{target_set_id}",
        headers=headers,
        json={"actual_reps": 8},
    )
    assert logged.status_code == 200, logged.text

    applied = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert applied.status_code == 409, applied.text
    assert "фактические данные" in applied.json()["detail"]
    current = client.get("/api/v1/workouts/today", headers=headers)
    assert current.status_code == 200, current.text
    assert current.json()["exercises"][0]["exercise_id"] == active["exercises"][0]["exercise_id"]
    with get_session_context() as db:
        assert db.query(WorkoutAdaptation).count() == 0
        rejected_event = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_outcome",
                AuditEvent.resource_id == str(workout["id"]),
                AuditEvent.details["outcome"].as_string() == "rejected_target_started",
            )
            .one()
        )
        assert rejected_event.details["reason"] == "replace_exercise"


def test_replacement_does_not_leak_foreign_workout_and_completed_workout_is_blocked(client) -> None:
    owner_headers = _auth(client, 93531)
    foreign_headers = _auth(client, 93532)
    workout = _assign_today_workout(client, owner_headers, ["bench-press"], prescribed_sets=1)
    replacement = _bench_replacement(client, owner_headers, workout)
    payload = _bench_replacement_payload(workout, replacement)

    foreign_preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=foreign_headers,
        json=payload,
    )
    assert foreign_preview.status_code == 404
    foreign_alternatives = client.get(
        f"/api/v1/workouts/{workout['id']}/exercises/{workout['exercises'][0]['id']}/alternatives",
        params={"available_equipment_ids": ["dumbbell", "bench"]},
        headers=foreign_headers,
    )
    assert foreign_alternatives.status_code == 404

    started = client.post(f"/api/v1/workouts/{workout['id']}/start", headers=owner_headers)
    assert started.status_code == 200, started.text
    target_set_id = started.json()["exercises"][0]["sets"][0]["id"]
    logged = client.patch(
        f"/api/v1/workouts/sets/{target_set_id}",
        headers=owner_headers,
        json={"actual_reps": 8, "actual_weight": 40, "is_completed": True},
    )
    assert logged.status_code == 200, logged.text
    finished = client.post(f"/api/v1/workouts/{workout['id']}/finish", headers=owner_headers)
    assert finished.status_code == 200, finished.text
    completed_preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=owner_headers,
        json=payload,
    )
    assert completed_preview.status_code == 409, completed_preview.text
    assert client.get("/api/v1/workouts/today", headers=owner_headers).status_code == 404


def test_unavailable_equipment_without_curated_alternative_is_controlled(client) -> None:
    headers = _auth(client, 93503)
    workout = _assign_today_workout(client, headers, ["deadlift"], prescribed_sets=1)
    target_id = workout["exercises"][0]["id"]

    preview = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json={
            "reason": "unavailable_equipment",
            "target_workout_exercise_id": target_id,
            "available_equipment_ids": ["bodyweight"],
        },
    )
    assert preview.status_code == 409
    assert "нет проверенной замены" in preview.json()["detail"]


def test_pain_boundary_never_changes_workout_or_offers_medical_workaround(client) -> None:
    headers = _auth(client, 93504)
    workout = _assign_today_workout(client, headers, ["squat"], prescribed_sets=1)
    assert (
        client.post(f"/api/v1/workouts/{workout['id']}/start", headers=headers).status_code == 200
    )

    response = client.post(
        f"/api/v1/workouts/{workout['id']}/adaptations/preview",
        headers=headers,
        json={"reason": "pain_or_injury"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "safety_stop"
    assert data["changes"] == []
    assert data["preview_token"] is None
    assert "не подбирает медицинскую замену" in data["message"]
    with get_session_context() as db:
        stored = db.get(UserWorkout, workout["id"])
        assert stored is not None
        assert stored.status == "in_progress"
        assert db.query(WorkoutAdaptation).count() == 0
        safety_event = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "workout.adaptation_outcome",
                AuditEvent.resource_id == str(workout["id"]),
                AuditEvent.details["outcome"].as_string() == "safety_stop",
            )
            .one()
        )
        assert safety_event.details["workout_status"] == "in_progress"


def test_environment_and_time_share_one_preview(client) -> None:
    headers = _auth(client, 93991)
    original = _assign_today_workout(
        client, headers, ["bench-press", "dumbbell-curl", "crunch", "squat", "standing-calf-raise"]
    )
    path = f"/api/v1/workouts/{original['id']}/adaptations"
    request = {
        "reason": "different_environment",
        "time_budget_minutes": 20,
        "available_equipment_ids": ["dumbbell", "bench", "bodyweight"],
    }
    response = client.post(path + "/preview", headers=headers, json=request)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["adapted_estimated_minutes"] <= 20
    assert {change["kind"] for change in data["changes"]} == {"removed", "replaced"}
    ids = [change["workout_exercise_id"] for change in data["changes"]]
    assert len(set(ids)) == len(ids)
    assert (
        client.get("/api/v1/workouts/today", headers=headers).json()["exercises"]
        == original["exercises"]
    )
    applied = client.post(
        path + "/apply", headers=headers, json={**request, "preview_token": data["preview_token"]}
    )
    assert applied.status_code == 200, applied.text
    assert [
        row["exercise_id"]
        for row in client.get("/api/v1/workouts/today", headers=headers).json()["exercises"]
    ] == [row["exercise_id"] for row in data["adapted_exercises"]]


def test_time_budget_counts_segment_rest_and_duration_without_dropping_warmup() -> None:
    from fitminiapp_api.services.workout_adaptation import _contains_warmup, _estimated_seconds

    strength = {
        "prescribed_sets": 1,
        "rest_seconds": 0,
        "prescription": {
            "metric_type": "strength",
            "segments": [
                {
                    "position": 1,
                    "role": "warmup",
                    "rep_target": {"kind": "exact", "value": 12},
                    "rest_after_seconds": 120,
                },
                {"position": 2, "role": "working", "rep_target": {"kind": "exact", "value": 8}},
            ],
        },
    }
    cardio = {
        "prescription": {
            "metric_type": "cardio",
            "segments": [
                {
                    "position": 1,
                    "role": "working",
                    "duration_target": {"kind": "range", "min_minutes": 5, "max_minutes": 8},
                }
            ],
        }
    }
    assert _contains_warmup(strength)
    assert not _contains_warmup(cardio)
    assert _estimated_seconds([strength, cardio]) == 45 + 120 + 45 + 480 + 120
    assert _estimated_seconds([{"prescribed_duration_minutes": 12}]) == 780


def test_explicit_light_session_reduces_only_one_accessory_set(client):
    owner = _auth(client, 93677)
    plan = _assign_today_workout(
        client, owner, ["bench-press", "squat", "dumbbell-curl"], prescribed_sets=3
    )
    path = f"/api/v1/workouts/{plan['id']}/adaptations"
    request = {"reason": "limited_time", "time_budget_minutes": 90}
    assert client.post(path + "/preview", headers=owner, json=request).json()["changes"] == []
    request["reduce_volume"] = True
    preview = client.post(path + "/preview", headers=owner, json=request).json()
    assert [row["prescribed_sets"] for row in preview["original_exercises"]] == [3, 3, 3]
    assert [row["prescribed_sets"] for row in preview["adapted_exercises"]] == [3, 3, 2]
    assert [row["kind"] for row in preview["changes"]] == ["reduced"]
    assert preview["adapted_estimated_minutes"] < preview["original_estimated_minutes"]
    request["time_budget_minutes"] = preview["adapted_estimated_minutes"]
    preview = client.post(path + "/preview", headers=owner, json=request).json()
    assert preview["warnings"] == []
    assert preview["changes"][0]["to_sets"] == 2
    payload = {**request, "preview_token": preview["preview_token"]}
    assert (
        client.post(
            path + "/apply", headers=owner, json={**payload, "reduce_volume": False}
        ).status_code
        == 409
    )
    result = client.post(path + "/apply", headers=owner, json=payload)
    assert result.status_code == 200, result.text
    assert [len(row["sets"]) for row in result.json()["workout"]["exercises"]] == [3, 3, 2]
    assert (
        client.post(path + "/apply", headers=owner, json=payload).json()["adaptation_id"]
        == result.json()["adaptation_id"]
    )


def test_time_estimate_uses_only_complete_matching_utc_history(client):
    from datetime import UTC, datetime, timedelta

    from fitminiapp_api.models.program import UserWorkoutExercise, UserWorkoutSet

    headers = _auth(client, 93681)
    original = _assign_today_workout(client, headers, ["bench-press"], prescribed_sets=2)
    path = f"/api/v1/workouts/{original['id']}/adaptations/preview"

    def minutes():
        return client.post(
            path, headers=headers, json={"reason": "limited_time", "time_budget_minutes": 30}
        ).json()["original_estimated_minutes"]

    assert minutes() == 4
    with get_session_context() as db:
        target = db.get(UserWorkout, original["id"])
        source = target.exercises[0]
        for week in range(1, 5):
            started = datetime.now(UTC).replace(tzinfo=None) - timedelta(weeks=week)
            previous = UserWorkout(
                title=target.title,
                user_program_id=target.user_program_id,
                day_number=target.day_number,
                week_number=week + 10,
                plan_revision_number=target.plan_revision_number,
                status="completed",
                scheduled_date=target.scheduled_date - timedelta(weeks=week),
                started_at_utc=started,
                completed_at_utc=started + timedelta(minutes=8 if week < 3 else 40),
            )
            previous.exercises = [
                UserWorkoutExercise(
                    exercise_id=source.exercise_id,
                    prescribed_sets=2,
                    prescribed_reps=source.prescribed_reps,
                    rest_seconds=90 if week != 4 else 120,
                    sets=[
                        UserWorkoutSet(
                            set_number=n, is_completed=week != 3, actual_reps=8, actual_weight=20
                        )
                        for n in (1, 2)
                    ],
                )
            ]
            db.add(previous)
        db.commit()
    assert minutes() == 8


def test_revert_planned_combination_is_private_idempotent_and_does_not_replay(client):
    owner = _auth(client, 93687)
    other = _auth(client, 93688)
    original = _assign_today_workout(
        client, owner, ["bench-press", "dumbbell-curl", "crunch", "squat", "standing-calf-raise"]
    )
    path = f"/api/v1/workouts/{original['id']}/adaptations"
    payload = {
        "reason": "different_environment",
        "time_budget_minutes": 20,
        "available_equipment_ids": ["dumbbell", "bench", "bodyweight"],
    }
    preview = client.post(path + "/preview", headers=owner, json=payload).json()
    request = {**payload, "preview_token": preview["preview_token"]}
    applied = client.post(path + "/apply", headers=owner, json=request).json()
    undo = path + f"/{applied['adaptation_id']}/revert"
    assert client.post(undo, headers=other).status_code == 404
    for _ in range(2):
        restored = client.post(undo, headers=owner)
        assert restored.status_code == 200, restored.text
        assert [(row["exercise_id"], len(row["sets"])) for row in restored.json()["exercises"]] == [
            (row["exercise_id"], len(row["sets"])) for row in original["exercises"]
        ]
    assert client.post(path + "/apply", headers=owner, json=request).status_code == 409
    assert client.post(f"/api/v1/workouts/{original['id']}/start", headers=owner).status_code == 200
    assert client.post(undo, headers=owner).status_code == 409


def test_revert_rejects_later_set_edit_and_preserves_weight(client):
    owner = _auth(client, 93690)
    original = _assign_today_workout(client, owner, ["bench-press", "squat", "dumbbell-curl"])
    path = f"/api/v1/workouts/{original['id']}/adaptations"
    request = {"reason": "limited_time", "time_budget_minutes": 90, "reduce_volume": True}
    preview = client.post(path + "/preview", headers=owner, json=request).json()
    applied = client.post(
        path + "/apply", headers=owner, json={**request, "preview_token": preview["preview_token"]}
    ).json()
    undo = path + f"/{applied['adaptation_id']}/revert"
    with get_session_context() as db:
        target = db.get(UserWorkout, original["id"]).exercises[-1].sets[0]
        target.actual_weight = 20
        target.version += 1
        db.commit()
    assert client.post(undo, headers=owner).status_code == 409
    with get_session_context() as db:
        exercise = db.get(UserWorkout, original["id"]).exercises[-1]
        assert len(exercise.sets) == 2
        assert exercise.sets[0].actual_weight == 20
