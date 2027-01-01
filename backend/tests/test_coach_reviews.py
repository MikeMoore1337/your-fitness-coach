from __future__ import annotations

from datetime import timedelta

from fitminiapp_api.core.timezone import now_msk_naive, today_msk
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_crm import CoachBusinessSession, CoachTask
from fitminiapp_api.models.coach_reviews import CoachCheckInReview
from fitminiapp_api.models.user import CoachClient, User


def _login(client, telegram_user_id: int, *, is_coach: bool) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/dev-login",
        json={
            "telegram_user_id": telegram_user_id,
            "username": f"review_{telegram_user_id}",
            "is_coach": is_coach,
        },
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _user(db, telegram_user_id: int) -> User:
    return db.query(User).filter(User.telegram_user_id == telegram_user_id).one()


def test_weekly_review_requires_matching_recipient_and_current_consent(client) -> None:
    from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback
    from fitminiapp_api.models.notification import Notification

    headers = _login(client, 985_250, is_coach=True)
    a = _login(client, 985_251, is_coach=False)
    b = _login(client, 985_252, is_coach=False)
    with get_session_context() as db:
        coach = _user(db, 985_250)
        targets = []
        for number in (985_251, 985_252):
            user = _user(db, number)
            link = CoachClient(
                coach_user_id=coach.id, client_user_id=user.id, nutrition_access=True
            )
            db.add(link)
            for week in (2, 1):
                start = today_msk() - timedelta(weeks=week)
                end = start + timedelta(days=6)
                row = WeeklyCheckIn(
                    user_id=user.id,
                    week_start=start,
                    week_end=end,
                    submitted_on=end,
                    timezone="Europe/Moscow",
                    status="completed",
                    summary_version="test-v1",
                    summary={},
                    note=f"Итог {week}",
                )
                db.add(row)
                db.flush()
                targets.append((user.id, link.id, row.id))
        db.commit()

    first, _, selected, later = targets
    owner, relation, report = selected
    path = f"/api/v1/coach/check-ins/{report}/review"
    body = {
        "client_id": owner,
        "publish_to_relationship_id": relation,
        "response": "Ответ за вторую неделю",
    }
    for invalid in (
        {"client_id": first[0], "response": "Личная запись"},
        {**body, "client_id": first[0]},
        {**body, "publish_to_relationship_id": first[1]},
    ):
        assert client.post(path, headers=headers, json=invalid).status_code == 404
    assert client.post(path, headers=a, json=body).status_code == 403
    with get_session_context() as db:
        for model in (CoachCheckInReview, ClientCheckInFeedback, CoachTask, Notification):
            assert db.query(model).count() == 0

    for _ in range(2):
        result = client.post(path, headers=headers, json=body)
        assert result.status_code == 200, result.text
        assert (result.json()["client_id"], result.json()["check_in_id"]) == (owner, report)
    feedback = "/api/v1/check-ins/trainer-feedback"
    assert client.get(feedback, headers=a).json() == []
    received = client.get(feedback, headers=b).json()
    assert len(received) == 1 and received[0]["response"] == body["response"]

    with get_session_context() as db:
        link = db.query(CoachClient).filter_by(id=relation).one()
        link.nutrition_access = False
        db.commit()
    assert client.get(feedback, headers=b).json() == []
    assert (
        client.post(
            path, headers=headers, json={"client_id": owner, "response": "Изменено"}
        ).status_code
        == 404
    )
    later_path = f"/api/v1/coach/check-ins/{later[2]}/review"
    assert client.post(later_path, headers=headers, json=body).status_code == 404
    with get_session_context() as db:
        db.query(WeeklyCheckIn).filter_by(id=later[2]).delete()
        db.query(CoachClient).filter_by(id=relation).one().nutrition_access = True
        db.commit()
    assert client.post(later_path, headers=headers, json=body).status_code == 404
    with get_session_context() as db:
        review = db.query(CoachCheckInReview).one()
        assert (review.client_user_id, review.check_in_id, review.response) == (owner, report, None)
        published = db.query(ClientCheckInFeedback).one()
        assert (published.relationship_id, published.check_in_id, published.response) == (
            relation,
            report,
            body["response"],
        )
        assert db.query(Notification).filter_by(category="coach_feedback").one().user_id == owner
        assert db.query(CoachTask).count() == 0


def test_check_in_review_is_scoped_and_creates_a_bounded_follow_up(client) -> None:
    coach_headers = _login(client, 985_001, is_coach=True)
    other_coach_headers = _login(client, 985_002, is_coach=True)
    athlete_headers = _login(client, 985_010, is_coach=False)

    with get_session_context() as db:
        coach = _user(db, 985_001)
        other_coach = _user(db, 985_002)
        managed = _user(db, 985_010)
        db.add_all(
            [
                CoachClient(coach_user_id=coach.id, client_user_id=managed.id),
                WeeklyCheckIn(
                    user_id=managed.id,
                    week_start=today_msk() - timedelta(days=7),
                    week_end=today_msk() - timedelta(days=1),
                    submitted_on=today_msk() - timedelta(days=1),
                    timezone="Europe/Moscow",
                    status="completed",
                    summary_version="test-v1",
                    summary={"training": {"completed_workouts": 2}},
                    note="Клиентская заметка",
                    created_at=now_msk_naive() - timedelta(hours=2),
                ),
            ]
        )
        db.flush()
        coach_id = coach.id
        other_coach_id = other_coach.id
        managed_id = managed.id
        check_in_id = db.query(WeeklyCheckIn.id).filter_by(user_id=managed.id).scalar()
        db.commit()

    pending = client.get("/api/v1/coach/check-ins/review?status=pending", headers=coach_headers)
    assert pending.status_code == 200, pending.text
    assert pending.json()["total"] == 1
    assert pending.json()["items"][0]["review_status"] == "pending"
    assert pending.json()["items"][0]["summary"] == {"training": {"completed_workouts": 2}}

    forbidden = client.post(
        f"/api/v1/coach/check-ins/{check_in_id}/review",
        headers=other_coach_headers,
        json={"response": "Чужой доступ"},
    )
    assert forbidden.status_code == 404

    reviewed = client.post(
        f"/api/v1/coach/check-ins/{check_in_id}/review",
        headers=coach_headers,
        json={
            "response": "Отмечу прогресс и вернусь с уточнением.",
            "follow_up_title": "Написать клиенту после следующей тренировки",
            "follow_up_due_at": "2030-01-10T12:00:00",
            "follow_up_timezone": "Europe/Moscow",
        },
    )
    assert reviewed.status_code == 200, reviewed.text
    payload = reviewed.json()
    assert payload["review_status"] == "reviewed"
    assert payload["review_response"] == "Отмечу прогресс и вернусь с уточнением."
    assert payload["follow_up"]["kind"] == "schedule_follow_up"
    assert payload["follow_up"]["source_kind"] == "weekly_check_in"
    assert payload["follow_up"]["source_id"] == check_in_id

    pending_after = client.get(
        "/api/v1/coach/check-ins/review?status=pending", headers=coach_headers
    )
    assert pending_after.status_code == 200
    assert pending_after.json()["total"] == 0
    reviewed_list = client.get(
        "/api/v1/coach/check-ins/review?status=reviewed",
        headers=coach_headers,
    )
    assert reviewed_list.status_code == 200
    assert reviewed_list.json()["total"] == 1

    with get_session_context() as db:
        review = db.query(CoachCheckInReview).one()
        task = db.query(CoachTask).one()
        assert review.coach_user_id == coach_id
        assert review.client_user_id == managed_id
        assert review.follow_up_task_id == task.id
        assert task.coach_user_id == coach_id
        assert task.source_id == check_in_id
        assert db.query(CoachCheckInReview).filter_by(coach_user_id=other_coach_id).count() == 0

    from fitminiapp_api.models.notification import Notification
    from fitminiapp_api.services.account_export import build_account_export
    from fitminiapp_api.services.notifications import feedback_delivery_allowed

    path = "/api/v1/check-ins/trainer-feedback"
    assert client.get(path, headers=athlete_headers).json() == []
    relation_id = pending.json()["items"][0]["relationship_id"]
    share = {
        "publish_to_relationship_id": relation_id,
        "response": "Обсудим темп",
        "follow_up_title": "Записать темп",
        "follow_up_due_at": "2030-12-20T18:00:00",
        "follow_up_timezone": "Europe/Moscow",
    }
    url = f"/api/v1/coach/check-ins/{check_in_id}/review"
    for _ in range(2):
        result = client.post(url, headers=coach_headers, json=share)
        assert result.status_code == 200, result.text
    assert (
        client.post(url, headers=coach_headers, json={**share, "response": "Другое"}).status_code
        == 409
    )
    reviewed = client.get("/api/v1/coach/check-ins/review?status=reviewed", headers=coach_headers)
    assert reviewed.json()["items"][0]["shared_feedback"]["response"] == "Обсудим темп"
    items = client.get(path, headers=athlete_headers).json()
    assert len(items) == 1 and items[0]["response"] == "Обсудим темп"
    assert (
        items[0]["task_title"] == "Записать темп" and items[0]["due_at"] == "2030-12-20T15:00:00Z"
    )
    assert "Отмечу прогресс" not in str(items)
    exact = f"{path}/{items[0]['id']}"
    assert client.get(exact, headers=athlete_headers).json() == items[0]
    assert client.get(exact, headers=other_coach_headers).status_code == 404
    assert client.get(path + "?outstanding=true", headers=athlete_headers).json() == items
    complete = f"{path}/{items[0]['id']}/complete"
    assert client.post(complete, headers=other_coach_headers).status_code == 404
    done = client.post(complete, headers=athlete_headers).json()
    assert done["completed_at"]
    assert client.get(path + "?outstanding=true", headers=athlete_headers).json() == []
    assert client.get(exact, headers=athlete_headers).json() == done
    assert client.post(complete, headers=athlete_headers).json() == done
    with get_session_context() as db:
        event = db.query(Notification).filter_by(category="coach_feedback").one()
        from fitminiapp_api.services.notifications import resolve_notification_destination

        assert feedback_delivery_allowed(db, event)
        destination = event.action_url
        assert f"feedback_id={items[0]['id']}&" in destination
        event.action_url = "/app?section=profile"
        assert resolve_notification_destination(db, _user(db, 985_010), event) == (
            destination,
            False,
        )
        assert "Записать темп" in str(
            build_account_export(db, _user(db, 985_010))["client_check_in_feedback"]
        )
        assert "темп" not in event.body
        db.get(CoachClient, relation_id).nutrition_access = False
    assert client.get(exact, headers=athlete_headers).status_code == 404
    assert client.get(path, headers=athlete_headers).json() == []
    with get_session_context() as db:
        assert build_account_export(db, _user(db, 985_010))["client_check_in_feedback"] == []
        assert not feedback_delivery_allowed(
            db, db.query(Notification).filter_by(category="coach_feedback").one()
        )
        db.get(CoachClient, relation_id).status = "ended"
        db.flush()
        db.add(CoachClient(coach_user_id=coach_id, client_user_id=managed_id))
    assert client.get(path, headers=athlete_headers).json() == []
    with get_session_context() as db:
        assert build_account_export(db, _user(db, 985_010))["client_check_in_feedback"] == []
    assert client.post(complete, headers=athlete_headers).status_code == 404
    assert client.post(url, headers=coach_headers, json=share).status_code == 404
    history = client.get("/api/v1/coach/check-ins/review?status=reviewed", headers=coach_headers)
    assert history.status_code == 200 and history.json()["items"] == []
    assert (
        client.post(url, headers=coach_headers, json={"response": "Другая запись"}).status_code
        == 404
    )
    with get_session_context() as db:
        exported = build_account_export(db, _user(db, 985_001))
        assert exported["coach_check_in_reviews"] == []
        assert exported["coach_tasks"] == []


def test_check_in_review_does_not_expose_unmanaged_check_in(client) -> None:
    coach_headers = _login(client, 985_101, is_coach=True)
    _login(client, 985_110, is_coach=False)
    with get_session_context() as db:
        managed = _user(db, 985_110)
        row = WeeklyCheckIn(
            user_id=managed.id,
            week_start=today_msk() - timedelta(days=7),
            week_end=today_msk() - timedelta(days=1),
            submitted_on=today_msk() - timedelta(days=1),
            timezone="Europe/Moscow",
            status="completed",
            summary_version="test-v1",
            summary={},
            created_at=now_msk_naive(),
        )
        db.add(row)
        db.commit()
        check_in_id = row.id

    response = client.post(
        f"/api/v1/coach/check-ins/{check_in_id}/review",
        headers=coach_headers,
        json={"response": "Не должен пройти"},
    )
    assert response.status_code == 404
    assert client.get("/api/v1/coach/check-ins/review", headers=coach_headers).json()["total"] == 0


def test_review_workspace_composes_bounded_facts_and_trainer_private_notes(client) -> None:
    coach_headers = _login(client, 985_201, is_coach=True)
    other_coach_headers = _login(client, 985_202, is_coach=True)
    _login(client, 985_210, is_coach=False)

    with get_session_context() as db:
        coach = _user(db, 985_201)
        managed = _user(db, 985_210)
        db.add(CoachClient(coach_user_id=coach.id, client_user_id=managed.id))
        db.flush()  # Accept the relationship before creating any trainer-owned records.
        current_week = today_msk() - timedelta(days=7)
        previous_week = current_week - timedelta(days=7)
        db.add_all(
            [
                WeeklyCheckIn(
                    user_id=managed.id,
                    week_start=previous_week,
                    week_end=previous_week + timedelta(days=6),
                    submitted_on=previous_week + timedelta(days=6),
                    timezone="Europe/Moscow",
                    status="completed",
                    summary_version="test-v1",
                    summary={
                        "training": {
                            "planned_workouts": 3,
                            "completed_workouts": 2,
                            "adherence": {"percent": 66.7},
                        },
                        "nutrition": {
                            "logged_days": 4,
                            "complete_days": 3,
                            "average_calories": 2_000,
                            "target_calories": 2_100,
                            "average_protein_g": 120,
                            "target_protein_g": 130,
                        },
                        "progression": {
                            "training_volume_kg": 1_000,
                            "new_personal_records": 1,
                        },
                        "weight_trend": {
                            "latest_value": 80,
                            "change": 0,
                            "latest_measured_on": previous_week.isoformat(),
                        },
                        "anthropometry_trends": [],
                    },
                    created_at=now_msk_naive() - timedelta(days=8),
                ),
                WeeklyCheckIn(
                    user_id=managed.id,
                    week_start=current_week,
                    week_end=current_week + timedelta(days=6),
                    submitted_on=current_week + timedelta(days=6),
                    timezone="Europe/Moscow",
                    status="completed",
                    summary_version="test-v1",
                    summary={
                        "training": {
                            "planned_workouts": 4,
                            "completed_workouts": 3,
                            "adherence": {"percent": 75},
                        },
                        "nutrition": {
                            "logged_days": 6,
                            "observed_days": 6,
                            "unlogged_days": 1,
                            "missing_weekdays": [2],
                            "complete_days": 5,
                            "average_calories": 2_100,
                            "target_calories": 2_100,
                            "average_protein_g": 135,
                            "target_protein_g": 130,
                        },
                        "progression": {
                            "training_volume_kg": 1_250,
                            "new_personal_records": 2,
                        },
                        "weight_trend": {
                            "latest_value": 79.2,
                            "change": -0.8,
                            "latest_measured_on": current_week.isoformat(),
                        },
                        "anthropometry_trends": [
                            {"metric": "waist_cm", "latest_value": 84},
                        ],
                    },
                    created_at=now_msk_naive() - timedelta(days=1),
                ),
                CoachBusinessSession(
                    coach_user_id=coach.id,
                    client_user_id=managed.id,
                    starts_at_utc=now_msk_naive() - timedelta(days=1),
                    timezone="Europe/Moscow",
                    duration_minutes=60,
                    format="online",
                    status="completed",
                    private_note="Только для тренера: обсудить технику приседа.",
                ),
            ]
        )
        db.commit()
        managed_id = managed.id

    response = client.get(
        f"/api/v1/coach/clients/{managed_id}/review-workspace",
        headers=coach_headers,
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["state"] == "available"
    assert payload["previous_check_in"]["id"] != payload["current_check_in"]["id"]
    assert payload["training_actuals"]["completed_workouts"] == 3
    assert payload["progression_facts"]["training_volume_kg"] == 1_250
    assert payload["nutrition"]["logged_days"] == 6
    assert payload["nutrition"]["missing_weekdays"] == [2]
    assert payload["measurements"]["weight_kg"] == 79.2
    assert {item["key"] for item in payload["meaningful_changes"]} >= {
        "training.completed_workouts",
        "progression.training_volume_kg",
        "nutrition.logged_days",
        "measurements.weight_kg",
    }
    change = next(
        item
        for item in payload["meaningful_changes"]
        if item["key"] == "training.completed_workouts"
    )
    assert change["source"] == "weekly_check_in"
    assert change["source_id"] == payload["current_check_in"]["id"]
    assert change["occurred_at"] == payload["current_check_in"]["submitted_on"]
    assert "Завершённые тренировки" in change["reason"]
    assert payload["private_notes"][0]["text"] == "Только для тренера: обсудить технику приседа."

    assert (
        client.get(
            f"/api/v1/coach/clients/{managed_id}/review-workspace",
            headers=other_coach_headers,
        ).status_code
        == 404
    )
    with get_session_context() as db:
        link = db.query(CoachClient).filter_by(client_user_id=managed_id).one()
        link.nutrition_access = False
    hidden = client.get(
        f"/api/v1/coach/clients/{managed_id}/review-workspace", headers=coach_headers
    )
    assert hidden.status_code == 200, hidden.text
    assert hidden.json()["training_actuals"]["completed_workouts"] == 3
    assert all(value is None for value in hidden.json()["nutrition"].values())
    assert all(change["domain"] != "nutrition" for change in hidden.json()["meaningful_changes"])
    assert (
        client.get(
            f"/api/v1/coach/clients/{managed_id}/weekly-check-ins", headers=coach_headers
        ).status_code
        == 404
    )
    assert client.get("/api/v1/coach/check-ins/review", headers=coach_headers).json()["total"] == 0


def test_private_review_uses_the_version_seen_by_the_author(client) -> None:
    from fitminiapp_api.models.notification import Notification
    from fitminiapp_api.services.account_export import build_account_export

    headers = _login(client, 985_260, is_coach=True)
    athlete = _login(client, 985_261, is_coach=False)
    with get_session_context() as db:
        coach, user = _user(db, 985_260), _user(db, 985_261)
        link = CoachClient(coach_user_id=coach.id, client_user_id=user.id, nutrition_access=True)
        end = today_msk() - timedelta(days=1)
        report = WeeklyCheckIn(
            user_id=user.id,
            week_start=end - timedelta(days=6),
            week_end=end,
            submitted_on=end,
            timezone="Europe/Moscow",
            status="completed",
            summary_version="test-v1",
            summary={},
        )
        db.add_all([link, report])
        db.flush()
        user_id, check_in_id, relation = user.id, report.id, link.id

    path = f"/api/v1/coach/check-ins/{check_in_id}/review"
    workspace = f"/api/v1/coach/clients/{user_id}/review-workspace?check_in_id={check_in_id}"

    def save(**fields):
        return client.post(path, headers=headers, json={"client_id": user_id, **fields})

    note = "Проверить технику"
    private = {
        "save_note_only": True,
        "expected_relationship_id": relation,
        "response": "ONLY_COACH_14",
    }
    assert save(**private, publish_to_relationship_id=relation).status_code == 422
    assert save(**{**private, "expected_relationship_id": relation + 1}).status_code == 404
    saved = save(**private).json()
    assert saved["review_status"] == "pending"
    assert (
        client.get("/api/v1/coach/check-ins/review?status=pending", headers=headers).json()["total"]
        == 1
    )
    assert (
        client.get("/api/v1/coach/check-ins/review?status=reviewed", headers=headers).json()[
            "total"
        ]
        == 0
    )
    actions = client.get(workspace, headers=headers).json()["actions"]
    assert actions["review_status"] == "pending" and actions["relationship_id"] == relation
    assert (
        save(
            response="Устаревший ответ",
            publish_to_relationship_id=relation,
            expected_reviewed_at=None,
        ).status_code
        == 409
    )
    assert client.get("/api/v1/check-ins/trainer-feedback", headers=athlete).json() == []
    with get_session_context() as db:
        assert db.query(Notification).filter_by(category="coach_feedback").count() == 0
        assert "ONLY_COACH_14" not in str(build_account_export(db, _user(db, 985_261)))
    first = save(response=note, expected_reviewed_at=saved["reviewed_at"])
    assert first.status_code == 200
    version = first.json()["reviewed_at"]
    assert save().json()["review_response"] == note
    assert save(response=None).status_code == 409
    assert save(response="Устаревшая вкладка", expected_reviewed_at=version).status_code == 409
    actions = client.get(workspace, headers=headers).json()["actions"]
    assert actions["review_response"] == note
    changed = save(response="Личная правка", expected_reviewed_at=actions["reviewed_at"])
    assert changed.status_code == 200
    assert save(response=None, expected_reviewed_at=actions["reviewed_at"]).status_code == 409
    assert (
        save(response="Для клиента", publish_to_relationship_id=relation).json()["review_response"]
        == "Личная правка"
    )
    feedback = client.get("/api/v1/check-ins/trainer-feedback", headers=athlete).json()
    assert [row["response"] for row in feedback] == ["Для клиента"]
    with get_session_context() as db:
        assert db.query(CoachCheckInReview).one().response == "Личная правка"
        assert "Личная правка" not in str(build_account_export(db, _user(db, 985_261)))
        assert (
            "Личная правка"
            not in db.query(Notification).filter_by(category="coach_feedback").one().body
        )
    current = client.get(workspace, headers=headers).json()["actions"]
    assert current["shared_feedback"]["response"] == "Для клиента"
    retry = save(
        response="Для клиента", publish_to_relationship_id=relation, expected_reviewed_at=None
    ).json()
    assert (
        retry["reviewed_at"] == current["reviewed_at"]
        and retry["shared_feedback"] == current["shared_feedback"]
    )
    assert (
        save(response=None, expected_reviewed_at=current["reviewed_at"]).json()["review_response"]
        is None
    )
    with get_session_context() as db:
        assert db.query(CoachCheckInReview).one().response is None
        db.query(CoachClient).filter_by(id=relation).one().status = "ended"
    assert client.get(workspace, headers=headers).status_code == 404
    assert save(response=note).status_code == 404


def test_optional_review_task_is_atomic_and_retries_return_the_same_task(client) -> None:
    headers = _login(client, 985_271, is_coach=True)
    _login(client, 985_272, is_coach=False)
    with get_session_context() as db:
        coach, user = _user(db, 985_271), _user(db, 985_272)
        end = today_msk() - timedelta(days=1)
        report = WeeklyCheckIn(
            user_id=user.id,
            week_start=end - timedelta(days=6),
            week_end=end,
            submitted_on=end,
            timezone="Europe/Moscow",
            status="completed",
            summary_version="test-v1",
            summary={},
        )
        db.add_all(
            [
                CoachClient(coach_user_id=coach.id, client_user_id=user.id, nutrition_access=True),
                report,
            ]
        )
        db.flush()
        user_id, check_in_id = user.id, report.id

    def save(**fields):
        return client.post(
            f"/api/v1/coach/check-ins/{check_in_id}/review",
            headers=headers,
            json={"client_id": user_id, **fields},
        )

    fields = {
        "follow_up_title": " Проверить технику ",
        "follow_up_due_at": "2030-01-10T12:00",
        "follow_up_timezone": "Europe/Moscow",
    }
    for bad in (
        {"follow_up_title": "Задача"},
        {"follow_up_due_at": "2030-01-10T12:00"},
        {**fields, "follow_up_title": "  "},
        {**fields, "follow_up_timezone": "No/Such"},
        {**fields, "follow_up_due_at": "2030-03-31T02:30", "follow_up_timezone": "Europe/Berlin"},
        {**fields, "follow_up_due_at": "2030-01-10"},
        {**fields, "follow_up_due_at": "2030-01-10T12:00Z"},
        {**fields, "follow_up_due_at": 1234},
    ):
        assert save(response="Не сохранять", **bad).status_code == 422
    with get_session_context() as db:
        assert db.query(CoachCheckInReview).count() == db.query(CoachTask).count() == 0

    first = save(response="Личное", **fields)
    assert first.status_code == 200
    linked = first.json()["follow_up"]
    retry = save(response="Личное", **fields)
    assert retry.status_code == 200
    assert retry.json()["follow_up"] == linked
    version = retry.json()["reviewed_at"]
    for change, status in (
        ({"follow_up_timezone": "No/Such"}, 422),
        ({"follow_up_title": "Другая задача"}, 409),
        ({"follow_up_due_at": "2030-01-11T12:00"}, 409),
    ):
        assert (
            save(
                response="Не сохранять", expected_reviewed_at=version, **{**fields, **change}
            ).status_code
            == status
        )
    with get_session_context() as db:
        review = db.query(CoachCheckInReview).one()
        task = db.query(CoachTask).one()
        assert review.reviewed_at.isoformat() == version
        assert review.response == "Личное"
        assert review.follow_up_task_id == task.id == linked["id"]
        assert (task.client_user_id, task.source_kind, task.source_id) == (
            user_id,
            "weekly_check_in",
            check_in_id,
        )
        assert task.title == "Проверить технику"
        assert task.timezone == "Europe/Moscow"
        assert task.due_at_utc.isoformat() == "2030-01-10T09:00:00"
    assert save().json()["review_response"] == "Личное"
