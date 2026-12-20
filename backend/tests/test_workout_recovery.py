from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, time, timedelta
from threading import Barrier

import pytest

from fitminiapp_api.core.timezone import today_in_timezone, today_msk
from fitminiapp_api.db.session import engine, get_session_context
from fitminiapp_api.models.lifecycle_milestone import LifecycleMilestone
from fitminiapp_api.models.program import ProgramRevision, TrainingBlock, UserProgram, UserWorkout
from fitminiapp_api.models.user import User, UserProfile
from fitminiapp_api.services.workout_recovery import (
    WorkoutRecoveryError,
    recovery_today_for_user,
    validate_recovery_schedule_time,
)


def _auth(client, telegram_user_id: int) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/dev-login",
        json={"telegram_user_id": telegram_user_id, "is_coach": False},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _create_one_day_program(client, headers: dict[str, str], day_count: int = 1) -> int:
    exercises = client.get("/api/v1/programs/exercises", headers=headers)
    assert exercises.status_code == 200, exercises.text
    exercise = next(item for item in exercises.json() if item["metric_type"] == "strength")
    created = client.post(
        "/api/v1/programs/templates",
        headers=headers,
        json={
            "title": "Recovery contract",
            "goal": "maintenance",
            "level": "beginner",
            "mode": "self",
            "assign_after_create": True,
            "start_date": today_msk().isoformat(),
            "days": [
                {
                    "title": f"День {day_number}",
                    "exercises": [
                        {
                            "exercise_id": exercise["id"],
                            "prescribed_sets": 2,
                            "prescribed_reps": "8-10",
                            "rest_seconds": 90,
                        }
                    ],
                }
                for day_number in range(1, day_count + 1)
            ],
        },
    )
    assert created.status_code == 200, created.text
    return created.json()["assigned_program_id"]


@pytest.mark.parametrize("concurrent", [False, True])
def test_future_schedule_swap_preview_apply_retry_and_history(client, concurrent: bool) -> None:
    if concurrent and engine.dialect.name != "postgresql":
        pytest.skip("requires real PostgreSQL program row locks")
    headers = _auth(client, 519_099)
    program_id = _create_one_day_program(client, headers, day_count=3)
    with get_session_context() as db:
        workout, other, completed = (
            db.query(UserWorkout)
            .filter_by(user_program_id=program_id)
            .order_by(UserWorkout.day_number)
            .all()
        )
        workout.scheduled_date, other.scheduled_date = (
            today_msk() + timedelta(days=2),
            today_msk() + timedelta(days=4),
        )
        workout.scheduled_time, other.scheduled_time = time(10), time(18)
        completed.scheduled_date = today_msk() - timedelta(days=1)
        completed.status = "completed"
        completed.exercises[0].sets[0].is_completed = True
        completed.exercises[0].sets[0].actual_weight = 42.5
        completed_id = completed.id
        first_id, second_id = workout.id, other.id
        initial_dates = [workout.scheduled_date.isoformat(), other.scheduled_date.isoformat()]
        initial_revision = db.get(UserProgram, program_id).current_revision_number
        exercise_ids = [[exercise.id for exercise in item.exercises] for item in (workout, other)]

    payload = {"other_workout_id": second_id}
    preview_url = f"/api/v1/workouts/{first_id}/schedule/swap/preview"
    apply_url = f"/api/v1/workouts/{first_id}/schedule/swap/apply"
    candidates_url = f"/api/v1/workouts/{first_id}/schedule/swap/candidates"
    candidates = client.get(candidates_url, headers=headers)
    assert candidates.status_code == 200
    assert [item["id"] for item in candidates.json()] == [second_id]
    preview = client.post(preview_url, json=payload, headers=headers)
    assert preview.status_code == 200, preview.text
    result = preview.json()
    assert [item["scheduled_date"] for item in result["before"]] == initial_dates
    assert [item["scheduled_date"] for item in result["after"]] == list(reversed(initial_dates))
    assert [item["scheduled_time"] for item in result["after"]] == ["18:00:00", "10:00:00"]
    assert result == client.post(preview_url, json=payload, headers=headers).json()
    with get_session_context() as db:
        assert db.get(UserProgram, program_id).current_revision_number == initial_revision
        assert db.get(UserWorkout, first_id).scheduled_date.isoformat() == initial_dates[0]
    stranger = _auth(client, 519_098)
    assert client.post(preview_url, json=payload, headers=stranger).status_code == 404
    assert client.get(candidates_url, headers=stranger).status_code == 404

    apply_payload = {**payload, "preview_token": result["preview_token"]}
    with get_session_context() as db:
        db.get(UserWorkout, second_id).scheduled_time = time(19)
    stale = client.post(apply_url, json=apply_payload, headers=headers)
    assert stale.status_code == 409
    with get_session_context() as db:
        assert db.get(UserWorkout, first_id).scheduled_date.isoformat() == initial_dates[0]
        assert db.get(UserProgram, program_id).current_revision_number == initial_revision
        db.get(UserWorkout, second_id).scheduled_time = time(18)
    if concurrent:
        barrier = Barrier(2)

        def confirm(_index):
            barrier.wait(timeout=10)
            return client.post(apply_url, json=apply_payload, headers=headers)

        with ThreadPoolExecutor(max_workers=2) as executor:
            applied, duplicate = list(executor.map(confirm, (0, 1)))
        assert duplicate.status_code == 200, duplicate.text
        assert applied.json() == duplicate.json()
    else:
        applied = client.post(apply_url, json=apply_payload, headers=headers)
    assert applied.status_code == 200, applied.text
    assert applied.json()["workouts"] == result["after"]
    assert applied.json()["revision_number"] == initial_revision + 1
    replayed = client.post(apply_url, json=apply_payload, headers=headers)
    assert replayed.status_code == 200
    assert replayed.json() == applied.json()
    schedule = client.get("/api/v1/workouts/schedule", headers=headers)
    assert schedule.status_code == 200
    scheduled = {item["id"]: item for item in schedule.json()}
    assert scheduled[first_id]["scheduled_date"] == initial_dates[1]
    assert scheduled[second_id]["scheduled_date"] == initial_dates[0]
    with get_session_context() as db:
        workouts = [db.get(UserWorkout, item_id) for item_id in (first_id, second_id)]
        assert [[exercise.id for exercise in item.exercises] for item in workouts] == exercise_ids
        assert [item.scheduled_date.isoformat() for item in workouts] == list(
            reversed(initial_dates)
        )
        assert db.get(UserProgram, program_id).current_revision_number == initial_revision + 1
        completed = db.get(UserWorkout, completed_id)
        assert completed.status == "completed"
        assert completed.scheduled_date == today_msk() - timedelta(days=1)
        assert completed.exercises[0].sets[0].is_completed is True
        assert float(completed.exercises[0].sets[0].actual_weight) == 42.5
        revision = (
            db.query(ProgramRevision)
            .filter_by(user_program_id=program_id, revision_number=initial_revision + 1)
            .one()
        )
        assert revision.changed_fields["operation"] == "workout_schedule_swap"
        assert revision.changed_fields["workout_ids"] == [first_id, second_id]


@pytest.mark.parametrize("scheduled_date", [date(2027, 3, 14), date(2027, 11, 7)])
def test_schedule_rejects_nonexistent_and_ambiguous_wall_time(scheduled_date: date) -> None:
    user = User(profile=UserProfile(timezone="America/New_York"))
    invalid_time = time(2, 30) if scheduled_date.month == 3 else time(1, 30)
    with pytest.raises(WorkoutRecoveryError) as error:
        validate_recovery_schedule_time(user, scheduled_date, invalid_time)
    assert error.value.status_code == 422
    validate_recovery_schedule_time(user, scheduled_date, time(12))


@pytest.mark.parametrize("blocked_by", ["week", "block", "history", "equipment_revision"])
def test_future_swap_rejects_changed_or_incompatible_context(client, blocked_by: str) -> None:
    headers = _auth(client, 519_097)
    program_id = _create_one_day_program(client, headers, day_count=2)
    with get_session_context() as db:
        workout, other = (
            db.query(UserWorkout)
            .filter_by(user_program_id=program_id)
            .order_by(UserWorkout.day_number)
            .all()
        )
        workout.scheduled_date, other.scheduled_date = (
            today_msk() + timedelta(days=2),
            today_msk() + timedelta(days=4),
        )
        first_id, second_id = workout.id, other.id
        initial_revision = db.get(UserProgram, program_id).current_revision_number
        first_date, second_date = workout.scheduled_date, other.scheduled_date
    preview_url = f"/api/v1/workouts/{first_id}/schedule/swap/preview"
    payload = {"other_workout_id": second_id}
    initial = client.post(preview_url, json=payload, headers=headers)
    assert initial.status_code == 200, initial.text
    with get_session_context() as db:
        other = db.get(UserWorkout, second_id)
        if blocked_by == "week":
            other.week_number += 1
        elif blocked_by == "block":
            db.add(
                TrainingBlock(
                    user_program_id=program_id,
                    title="Другой блок",
                    purpose="Силовой",
                    start_date=second_date,
                    end_date=second_date,
                    status="planned",
                )
            )
        elif blocked_by == "history":
            other.exercises[0].sets[0].is_completed = True
        else:
            user_id = db.get(UserProgram, program_id).user_id
            profile = db.query(UserProfile).filter_by(user_id=user_id).one_or_none()
            if profile is None:
                profile = UserProfile(user_id=user_id, equipment_profiles_revision=1)
                db.add(profile)
            else:
                profile.equipment_profiles_revision = (profile.equipment_profiles_revision or 0) + 1
    response = client.post(
        f"/api/v1/workouts/{first_id}/schedule/swap/apply",
        json={**payload, "preview_token": initial.json()["preview_token"]},
        headers=headers,
    )
    assert response.status_code == 409, response.text
    if blocked_by != "equipment_revision":
        candidates = client.get(
            f"/api/v1/workouts/{first_id}/schedule/swap/candidates", headers=headers
        )
        assert candidates.status_code == 200
        assert candidates.json() == []
    with get_session_context() as db:
        assert db.get(UserWorkout, first_id).scheduled_date == first_date
        assert db.get(UserWorkout, second_id).scheduled_date == second_date
        assert db.get(UserProgram, program_id).current_revision_number == initial_revision


def test_recovery_preview_is_non_mutating_and_apply_records_lineage(client) -> None:
    headers = _auth(client, 519_001)
    program_id = _create_one_day_program(client, headers)
    before_day_end = client.get("/api/v1/workouts/recovery", headers=headers)
    assert before_day_end.status_code == 200, before_day_end.text
    assert before_day_end.json()["status"] == "clear"
    missed_date = today_msk() - timedelta(days=1)

    with get_session_context() as db:
        workout = db.query(UserWorkout).filter(UserWorkout.user_program_id == program_id).one()
        workout.scheduled_date = missed_date
        db.commit()
        workout_id = workout.id
        expected_time = workout.scheduled_time

    state = client.get("/api/v1/workouts/recovery", headers=headers)
    assert state.status_code == 200, state.text
    assert state.json()["status"] == "missed"
    assert state.json()["missed_workouts"] == [
        {
            "id": workout_id,
            "scheduled_date": missed_date.isoformat(),
            "scheduled_time": expected_time.isoformat() if expected_time else None,
            "title": "День 1",
            "status": "missed",
            "day_number": 1,
            "week_number": 1,
        }
    ]

    schedule = client.get(
        "/api/v1/workouts/schedule",
        params={"date_from": missed_date.isoformat(), "date_to": missed_date.isoformat()},
        headers=headers,
    )
    assert schedule.status_code == 200, schedule.text
    assert schedule.json()[0]["id"] == workout_id
    assert schedule.json()[0]["status"] == "missed"

    payload = {
        "action": "move",
        "expected_scheduled_date": missed_date.isoformat(),
        "expected_scheduled_time": expected_time.isoformat() if expected_time else None,
        "scheduled_date": (today_msk() + timedelta(days=1)).isoformat(),
        "scheduled_time": "18:30",
    }
    preview = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["status"] == "preview"
    assert preview.json()["changes"][0]["kind"] == "moved"
    assert preview.json()["preview_token"]

    with get_session_context() as db:
        unchanged = db.get(UserWorkout, workout_id)
        assert unchanged is not None
        assert unchanged.scheduled_date == missed_date
        assert unchanged.scheduled_time == expected_time

    applied = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert applied.status_code == 200, applied.text
    assert (
        applied.json()["workout"]["scheduled_date"] == (today_msk() + timedelta(days=1)).isoformat()
    )
    assert applied.json()["workout"]["scheduled_time"] == "18:30:00"

    with get_session_context() as db:
        updated = db.get(UserWorkout, workout_id)
        assert updated is not None
        assert updated.scheduled_date == today_msk() + timedelta(days=1)
        assert updated.scheduled_time is not None
        assert updated.scheduled_time.isoformat() == "18:30:00"
        assert (
            db.query(LifecycleMilestone)
            .filter(
                LifecycleMilestone.workout_id == workout_id,
                LifecycleMilestone.milestone_type == "recovery_action_confirmed",
            )
            .count()
            == 1
        )
        missed_event = (
            db.query(LifecycleMilestone)
            .filter(
                LifecycleMilestone.workout_id == workout_id,
                LifecycleMilestone.milestone_type == "workout_missed",
            )
            .one()
        )
        recovery_event = (
            db.query(LifecycleMilestone)
            .filter(
                LifecycleMilestone.workout_id == workout_id,
                LifecycleMilestone.milestone_type == "recovery_action_confirmed",
            )
            .one()
        )
        assert missed_event.missed_at == missed_event.occurred_at
        assert missed_event.program_revision_number < recovery_event.program_revision_number

    replayed = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert replayed.status_code == 200, replayed.text
    assert (
        replayed.json()["workout"]["scheduled_date"]
        == (today_msk() + timedelta(days=1)).isoformat()
    )
    with get_session_context() as db:
        assert (
            db.query(LifecycleMilestone)
            .filter(
                LifecycleMilestone.workout_id == workout_id,
                LifecycleMilestone.milestone_type == "recovery_action_confirmed",
            )
            .count()
            == 1
        )

    revisions = client.get(f"/api/v1/programs/assigned/{program_id}/revisions", headers=headers)
    assert revisions.status_code == 200, revisions.text
    assert revisions.json()[0]["change_kind"] == "plan_updated"
    assert revisions.json()[0]["changed_fields"]["operation"] == "workout_recovery_move"


def test_recovery_apply_fails_closed_when_schedule_is_stale(client) -> None:
    headers = _auth(client, 519_002)
    program_id = _create_one_day_program(client, headers)
    missed_date = today_msk() - timedelta(days=1)
    with get_session_context() as db:
        workout = db.query(UserWorkout).filter(UserWorkout.user_program_id == program_id).one()
        workout.scheduled_date = missed_date
        db.commit()
        workout_id = workout.id

    payload = {
        "action": "move",
        "expected_scheduled_date": missed_date.isoformat(),
        "expected_scheduled_time": None,
        "scheduled_date": (today_msk() + timedelta(days=1)).isoformat(),
        "scheduled_time": None,
    }
    preview = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text

    with get_session_context() as db:
        db.get(UserWorkout, workout_id).scheduled_date = today_msk()
        db.commit()

    applied = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert applied.status_code == 409, applied.text
    assert "изменилось" in applied.json()["detail"].lower()


def test_recovery_skip_requires_confirmation_and_closes_finished_program(client) -> None:
    headers = _auth(client, 519_005)
    program_id = _create_one_day_program(client, headers)
    missed_date = today_msk() - timedelta(days=1)
    with get_session_context() as db:
        workout = db.query(UserWorkout).filter(UserWorkout.user_program_id == program_id).one()
        workout.scheduled_date = missed_date
        db.commit()
        workout_id = workout.id

    payload = {
        "action": "skip",
        "expected_scheduled_date": missed_date.isoformat(),
        "expected_scheduled_time": None,
    }
    preview = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/preview",
        headers=headers,
        json=payload,
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["preview_token"]
    with get_session_context() as db:
        assert db.get(UserWorkout, workout_id).status == "planned"

    applied = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["workout"]["status"] == "skipped"
    with get_session_context() as db:
        stored = db.get(UserWorkout, workout_id)
        assert stored is not None
        assert stored.status == "skipped"
        assert (
            db.query(LifecycleMilestone)
            .filter(
                LifecycleMilestone.workout_id == workout_id,
                LifecycleMilestone.milestone_type == "workout_missed",
            )
            .count()
            == 1
        )

    replayed = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/apply",
        headers=headers,
        json={**payload, "preview_token": preview.json()["preview_token"]},
    )
    assert replayed.status_code == 200, replayed.text
    assert replayed.json()["workout"]["status"] == "skipped"

    state = client.get("/api/v1/workouts/recovery", headers=headers)
    assert state.status_code == 200, state.text
    assert state.json()["status"] == "no_active_program"


def test_recovery_surfaces_paused_program_for_existing_resume_flow(client) -> None:
    headers = _auth(client, 519_006)
    program_id = _create_one_day_program(client, headers)

    with get_session_context() as db:
        program = db.get(UserProgram, program_id)
        assert program is not None
        program.status = "paused"
        program.is_active = False
        db.commit()

    state = client.get("/api/v1/workouts/recovery", headers=headers)
    assert state.status_code == 200, state.text
    assert state.json()["status"] == "paused"
    assert state.json()["paused_program_id"] == program_id


def test_interrupted_workout_remains_active_after_its_scheduled_day(client) -> None:
    headers = _auth(client, 519_007)
    program_id = _create_one_day_program(client, headers)
    with get_session_context() as db:
        workout = db.query(UserWorkout).filter(UserWorkout.user_program_id == program_id).one()
        workout_id = workout.id

    started = client.post(f"/api/v1/workouts/{workout_id}/start", headers=headers)
    assert started.status_code == 200, started.text

    with get_session_context() as db:
        workout = db.get(UserWorkout, workout_id)
        assert workout is not None
        workout.scheduled_date = today_msk() - timedelta(days=1)
        db.commit()

    state = client.get("/api/v1/workouts/recovery", headers=headers)
    assert state.status_code == 200, state.text
    assert state.json()["status"] == "clear"
    assert state.json()["missed_workouts"] == []

    today = client.get("/api/v1/workouts/today", headers=headers)
    assert today.status_code == 200, today.text
    assert today.json()["id"] == workout_id
    assert today.json()["status"] == "in_progress"

    resumed = client.post(f"/api/v1/workouts/{workout_id}/start", headers=headers)
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "in_progress"


def test_recovery_fails_closed_for_workout_removed_from_current_revision(client) -> None:
    headers = _auth(client, 519_008)
    program_id = _create_one_day_program(client, headers)
    missed_date = today_msk() - timedelta(days=1)
    with get_session_context() as db:
        workout = db.query(UserWorkout).filter(UserWorkout.user_program_id == program_id).one()
        workout.scheduled_date = missed_date
        program = db.get(UserProgram, program_id)
        assert program is not None
        program.current_revision_number += 1
        db.add(
            ProgramRevision(
                user_program_id=program_id,
                revision_number=program.current_revision_number,
                actor_role="system",
                change_kind="plan_updated",
                changed_fields={"operation": "test_stale_revision"},
                snapshot={"workouts": []},
            )
        )
        db.commit()
        workout_id = workout.id

    state = client.get("/api/v1/workouts/recovery", headers=headers)
    assert state.status_code == 200, state.text
    assert state.json()["status"] == "clear"
    preview = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/preview",
        headers=headers,
        json={
            "action": "skip",
            "expected_scheduled_date": missed_date.isoformat(),
            "expected_scheduled_time": None,
        },
    )
    assert preview.status_code == 409, preview.text


def test_recovery_is_owner_scoped(client) -> None:
    owner_headers = _auth(client, 519_003)
    other_headers = _auth(client, 519_004)
    program_id = _create_one_day_program(client, owner_headers)
    with get_session_context() as db:
        workout = db.query(UserWorkout).filter(UserWorkout.user_program_id == program_id).one()
        workout.scheduled_date = today_msk() - timedelta(days=1)
        db.commit()
        workout_id = workout.id

    response = client.post(
        f"/api/v1/workouts/{workout_id}/recovery/preview",
        headers=other_headers,
        json={
            "action": "skip",
            "expected_scheduled_date": (today_msk() - timedelta(days=1)).isoformat(),
            "expected_scheduled_time": None,
        },
    )
    assert response.status_code == 404, response.text


def test_recovery_timezone_falls_back_explicitly_to_utc() -> None:
    user_without_profile = User(telegram_user_id=519_009)
    assert recovery_today_for_user(user_without_profile) == today_in_timezone("UTC")

    user_with_invalid_profile = User(telegram_user_id=519_010)
    user_with_invalid_profile.profile = UserProfile(timezone="Not/A-Timezone")
    assert recovery_today_for_user(user_with_invalid_profile) == today_in_timezone("UTC")
