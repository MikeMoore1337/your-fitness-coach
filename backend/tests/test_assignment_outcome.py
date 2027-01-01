"""Persist two reporting cycles. Only the reporting date and transport are simulated."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from test_coach_program_rollout import _auth, _setup_coach_clients, _template_payload

from fitminiapp_api.core.timezone import local_naive_to_utc_naive, today_msk
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback
from fitminiapp_api.models.notification import Notification
from fitminiapp_api.models.program import UserWorkoutSet
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.services import weekly_check_ins, worker
from fitminiapp_api.services.account_export import build_account_export


def test_two_reporting_cycles(client, monkeypatch):
    coach, athletes, clients = _setup_coach_clients(client)
    athlete = athletes[0]
    other = _auth(client, 97510, is_coach=True)
    user_id, telegram_id = clients[0]
    base = "/api/v1/"

    def get(path, headers=coach):
        response = client.get(base + path, headers=headers)
        assert response.is_success, response.text
        return response.json()

    def post(path, headers, body=None):
        response = client.post(base + path, json=body, headers=headers)
        assert response.is_success, response.text
        return response.json() if response.content else None

    exercises = get("programs/exercises")
    exercise = next(x["id"] for x in exercises if x["metric_type"] == "strength")
    plan = _template_payload(exercise, title="Силовая", sets=2, telegram_user_id=telegram_id)
    template = post("programs/templates", coach, plan)["template"]["id"]
    post(
        f"coach/clients/{user_id}/templates/{template}/assign",
        {**coach, "Idempotency-Key": "weekly-outcome-cycle-A"},
        {k: plan[k] for k in ("start_date", "duration_weeks", "schedule_weekdays")},
    )
    weekly = {
        "status": "completed",
        "training_load": 4,
        "recovery": 3,
        "hunger": 2,
        "adherence_difficulty": 1,
    }
    with monkeypatch.context() as first_week:
        first_week.setattr(
            weekly_check_ins, "today_for_user", lambda _: today_msk() - timedelta(days=7)
        )
        post("check-ins/weekly", athlete, weekly)

    pending = "coach/check-ins/review?status=pending"
    item = get(pending)["items"][0]
    first = item["check_in_id"]
    rel = item["relationship_id"]
    path = f"coach/check-ins/{first}/review"
    scope = f"?client_id={user_id}&relationship_id={rel}"
    assert get(f"coach/check-ins/{first}/previous-assignment" + scope) is None
    target_url = f"coach/check-ins/{first}/assignment-targets"
    target = get(target_url + scope)[0]
    assert client.get(base + target_url + scope, headers=other).status_code == 404
    private = "ONLY_COACH_P14_TEST"
    note = post(
        path,
        coach,
        {
            "client_id": user_id,
            "response": private,
            "save_note_only": True,
            "expected_relationship_id": rel,
        },
    )
    assert get(pending)["total"] == 1
    with get_session_context() as db:
        assert not db.query(Notification).filter_by(category="coach_feedback").count()
        snapshot = db.get(WeeklyCheckIn, first).summary
    public = {
        "client_id": user_id,
        "publish_to_relationship_id": rel,
        "expected_relationship_id": rel,
        "expected_reviewed_at": note["reviewed_at"],
        "response": "Уточним нагрузку",
        "follow_up_title": "Указать запас повторений в последнем подходе",
        "follow_up_due_at": "2020-12-20T18:00:00",
        "follow_up_timezone": "Europe/Moscow",
        "target_workout_exercise_id": target["id"],
        "target_exercise_id": target["exercise_id"],
    }
    assert (
        client.post(
            base + path, headers=coach, json={**public, "target_exercise_id": exercise + 1000}
        ).status_code
        == 409
    )
    # A lost acknowledgement and two tabs must yield a single public record.
    with ThreadPoolExecutor(max_workers=2) as pool:
        a, b = pool.map(lambda _: post(path, coach, public), range(2))
    assert a["shared_feedback"] == b["shared_feedback"] and a["reviewed_at"] == b["reviewed_at"]
    assert get(pending)["total"] == 0
    feedback_id = a["shared_feedback"]["id"]
    delivered = []

    async def receive(_http_client, chat_id, text, *, open_app_path=None):
        delivered.append((chat_id, text, open_app_path))

    monkeypatch.setattr(worker, "send_telegram_message", receive)
    asyncio.run(worker.run_once(sync_reminders=False))
    receipts = [entry for entry in delivered if entry[2] and "feedback_id=" in entry[2]]
    assert len(receipts) == 1 and receipts[0][0] == telegram_id
    assert private not in str(delivered) and public["response"] not in str(delivered)
    with get_session_context() as db:
        event = db.query(Notification).filter_by(category="coach_feedback").one()
        assert event.action_url == receipts[0][2]
        assert private not in str(build_account_export(db, db.get(User, user_id)))
        notification_id = event.id
    destination = post(f"notifications/{notification_id}/open", athlete)["destination"]
    assert destination == receipts[0][2] and f"feedback_id={feedback_id}&" in destination
    exact = f"check-ins/trainer-feedback/{feedback_id}"
    assert client.get(base + exact, headers=athletes[1]).status_code == 404
    reply = get(exact, athlete)
    assert a["shared_feedback"] == reply
    assert get("coach/check-ins/review?status=reviewed")["items"][0]["shared_feedback"] == reply
    assert private not in str(reply) and reply["completed_at"] is None
    workout = get("workouts/today", athlete)
    post(f"workouts/{workout['id']}/start", athlete)
    sets = workout["exercises"][0]["sets"]
    for entry, rir in zip(sets, ["3", "2"], strict=True):
        patch = client.patch(
            base + f"workouts/sets/{entry['id']}",
            headers=athlete,
            json={
                "actual_reps": 8,
                "actual_weight": 40,
                "is_completed": True,
                "set_kind": "working",
                "rir": rir,
            },
        )
        assert patch.is_success, patch.text
    post(f"workouts/{workout['id']}/finish", athlete)
    post("check-ins/weekly", athlete, weekly)
    second = get(pending)["items"][0]["check_in_id"]
    outcome = f"coach/check-ins/{second}/previous-assignment"
    # Same submission instant, recorded in UTC while the current profile uses Moscow.
    with get_session_context() as db:
        submission = db.get(WeeklyCheckIn, second)
        submission.created_at = local_naive_to_utc_naive(submission.created_at, submission.timezone)
        submission.timezone = "UTC"
    result = get(outcome + scope)
    assert result is not None and result["id"] == feedback_id and result["origin_id"] == first
    assert (
        result["due_at"] == reply["due_at"]
        and result["verified_at"] is None
        and result["completed_at"] is None
    )
    assert result["source"]["set_id"] == sets[-1]["id"] and result["source"]["rir"] == "2"
    assert client.get(base + outcome + scope, headers=other).status_code == 404
    decision = {
        "client_id": user_id,
        "relationship_id": rel,
        "feedback_id": feedback_id,
        "due_at": result["due_at"],
        "completed_at": None,
        "set_id": sets[-1]["id"],
        "set_version": result["source"]["version"],
    }
    with ThreadPoolExecutor(max_workers=2) as pool:
        one, two = pool.map(lambda _: post(exact + "/complete", athlete), range(2))
    assert one["completed_at"] and one == two
    verify = outcome + "/verify"
    assert client.post(base + verify, headers=coach, json=decision).status_code == 409
    decision["completed_at"] = one["completed_at"]
    with get_session_context() as db:
        db.get(UserWorkoutSet, decision["set_id"]).rir = None
    missing = get(outcome + scope)
    assert missing["source"] is None and missing["completed_at"] and not missing["verified_at"]
    with get_session_context() as db:
        db.get(UserWorkoutSet, decision["set_id"]).rir = "2"
        row = db.get(ClientCheckInFeedback, feedback_id)
        row.target_exercise_id += 1
        row.due_at += timedelta(days=1)
    changed = get(outcome + scope)
    assert not changed["source"] and changed["due_at"] != decision["due_at"]
    with get_session_context() as db:
        db.get(ClientCheckInFeedback, feedback_id).target_exercise_id = exercise
    assert client.post(base + verify, headers=coach, json=decision).status_code == 409
    decision["due_at"] = changed["due_at"]
    with get_session_context() as db:
        db.get(WeeklyCheckIn, second).timezone = "Unavailable/Legacy"
    assert get(outcome + scope) is None
    assert client.post(base + verify, headers=coach, json=decision).status_code == 409
    with get_session_context() as db:
        db.get(WeeklyCheckIn, second).timezone = "UTC"
    confirmed = post(verify, coach, decision)
    assert confirmed["verified_at"] and confirmed == post(verify, coach, decision)
    assert get(pending)["total"] == 1
    post(f"coach/check-ins/{second}/review", coach, {"client_id": user_id})
    assert get(pending)["total"] == 0
    with get_session_context() as db:
        assert db.get(WeeklyCheckIn, first).summary == snapshot
        assert db.query(ClientCheckInFeedback).one().verified_for_check_in_id == second
        db.get(CoachClient, rel).nutrition_access = None
    for url in (target_url + scope, outcome + scope):
        assert client.get(base + url, headers=coach).status_code == 404
    assert client.post(base + verify, headers=coach, json=decision).status_code == 404
    assert client.get(base + exact, headers=athlete).status_code == 404
