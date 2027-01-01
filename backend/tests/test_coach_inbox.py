from __future__ import annotations

import json
from datetime import timedelta

from fitminiapp_api.core.timezone import now_msk_naive, today_msk
from fitminiapp_api.db.performance import begin_sql_metrics, current_sql_metrics, reset_sql_metrics
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.services.coach_inbox import build_coach_inbox


def _login(client, telegram_user_id: int, *, is_coach: bool) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/dev-login",
        json={
            "telegram_user_id": telegram_user_id,
            "username": f"inbox_{telegram_user_id}",
            "is_coach": is_coach,
        },
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _user(db, telegram_user_id: int) -> User:
    return db.query(User).filter(User.telegram_user_id == telegram_user_id).one()


def test_inbox_addresses_each_report_and_limits_workspace_to_its_owner(client) -> None:
    headers = _login(client, 986_701, is_coach=True)
    outsider = _login(client, 986_702, is_coach=True)
    now = now_msk_naive()
    ids = []
    with get_session_context() as db:
        coach = _user(db, 986_701)
        for index in range(2):
            user = User(telegram_user_id=986_710 + index)
            db.add(user)
            db.flush()
            ids.append(user.id)
            db.add(CoachClient(coach_user_id=coach.id, client_user_id=user.id))
            for weeks in (3, 2, 1):
                start = today_msk() - timedelta(weeks=weeks)
                db.add(
                    WeeklyCheckIn(
                        user_id=user.id,
                        week_start=start,
                        week_end=start + timedelta(days=6),
                        submitted_on=start + timedelta(days=6),
                        timezone="Europe/Moscow",
                        status="completed",
                        summary_version="test-v1",
                        summary={"training": {"completed_workouts": weeks}},
                        note=f"Анкета {user.id} {weeks}",
                        created_at=now - timedelta(hours=weeks),
                    )
                )

    items = client.get("/api/v1/coach/inbox", headers=headers).json()["items"]
    reviews = [row for row in items if row["action"] == "review_check_in"]
    assert {row["kind"] for row in reviews} == {"attention", "check_in"}
    assert len({row["destination"] for row in reviews}) == len(reviews) == 6
    for row in reviews:
        client_id = row["client"]["id"]
        report_id = row["source_id"]
        assert row["destination"] == (
            f"/coach?client_id={client_id}&focus=weekly_check_in&check_in_id={report_id}"
        )
        target = f"/api/v1/coach/clients/{client_id}/review-workspace?check_in_id={report_id}"
        result = client.get(target, headers=headers)
        assert result.status_code == 200, result.text
        data = result.json()
        assert data["client_id"] == client_id
        assert data["current_check_in"]["id"] == report_id
        weeks = data["training_actuals"]["completed_workouts"]
        assert data["selected_check_in_note"] == f"Анкета {client_id} {weeks}"
        if weeks == 3:
            assert data["previous_check_in"] is None
        else:
            assert data["previous_check_in"]["training"]["completed_workouts"] == weeks + 1
        other = next(uid for uid in ids if uid != client_id)
        assert (
            client.get(target.replace(f"/{client_id}/", f"/{other}/"), headers=headers).status_code
            == 404
        )
        assert client.get(target, headers=outsider).status_code == 404

    probe = f"/api/v1/coach/clients/{client_id}/access"
    details = {**headers, "X-Coach-Access-Details": "true"}
    assert client.get(probe, headers=headers).status_code == 204
    assert client.get(probe, headers=outsider).status_code == 404
    access = client.get(probe, headers=details)
    assert access.json()["nutrition"] is True
    assert "no-store" in access.headers["cache-control"].split(", ")
    events = f"/api/v1/coach/clients/{client_id}/weekly-check-ins/events"
    timeline = client.get(events, headers=headers)
    assert len(timeline.json()["items"]) == 3
    assert set(timeline.json()["items"][0]) == {
        "id",
        "user_id",
        "week_start",
        "week_end",
        "submitted_on",
        "status",
        "reviewed",
    }
    assert client.get(events, headers=outsider).status_code == 404
    with get_session_context() as db:
        db.query(CoachClient).filter_by(client_user_id=client_id).one().nutrition_access = None
    # Pre-consent-model relationships retain their existing rights, as in _nutrition_client.
    assert client.get(probe, headers=details).json()["nutrition"] is True
    assert client.get(events, headers=headers).status_code == 200
    with get_session_context() as db:
        db.query(CoachClient).filter_by(client_user_id=client_id).one().nutrition_access = False
    assert client.get(probe, headers=details).json()["nutrition"] is False
    assert client.get(events, headers=headers).status_code == 404
    assert (
        client.get(f"/api/v1/coach/clients/{client_id}/measurements", headers=headers).status_code
        == 200
    )
    assert client.get(target, headers=headers).status_code == 404
    latest = client.get(target.split("?")[0], headers=headers).json()
    assert latest["selected_check_in_note"] is None
    assert all(value is None for value in latest["nutrition"].values())
    with get_session_context() as db:
        db.query(CoachClient).filter_by(client_user_id=client_id).one().status = "ended"
    for endpoint in [
        events,
        probe,
        target,
        f"/api/v1/coach/clients/{client_id}/measurements",
        f"/api/v1/coach/clients/{client_id}/workouts",
    ]:
        assert client.get(endpoint, headers=details).status_code == 404


def test_coach_inbox_composes_sources_without_duplicate_or_private_notes(client) -> None:
    coach_headers = _login(client, 986_001, is_coach=True)
    _login(client, 986_010, is_coach=False)
    today = today_msk()
    now = now_msk_naive()

    with get_session_context() as db:
        coach = _user(db, 986_001)
        managed = _user(db, 986_010)
        db.add(CoachClient(coach_user_id=coach.id, client_user_id=managed.id))
        db.add(
            WeeklyCheckIn(
                user_id=managed.id,
                week_start=today - timedelta(days=7),
                week_end=today - timedelta(days=1),
                submitted_on=today - timedelta(days=1),
                timezone="Europe/Moscow",
                status="completed",
                summary_version="test-v1",
                summary={"private": "Секретный итог"},
                note="Секретная заметка клиента",
                created_at=now,
            )
        )
        db.commit()

    task = client.post(
        "/api/v1/coach/tasks",
        headers={**coach_headers, "Idempotency-Key": "inbox-task-0001"},
        json={
            "client_id": _user_id(client, 986_010),
            "title": "Проверить следующий шаг",
            "due_at": f"{today}T12:00:00",
            "timezone": "Europe/Moscow",
            "kind": "other",
        },
    )
    assert task.status_code == 201, task.text

    package = client.post(
        "/api/v1/coach/packages",
        headers={**coach_headers, "Idempotency-Key": "inbox-package-0001"},
        json={
            "client_id": _user_id(client, 986_010),
            "name": "Сопровождение",
            "counts_sessions": True,
            "included_sessions": 2,
        },
    )
    assert package.status_code == 201, package.text
    package_id = package.json()["id"]

    session = client.post(
        "/api/v1/coach/sessions",
        headers={**coach_headers, "Idempotency-Key": "inbox-session-0001"},
        json={
            "client_id": _user_id(client, 986_010),
            "starts_at": f"{today}T23:00:00",
            "timezone": "Europe/Moscow",
            "duration_minutes": 60,
            "format": "online",
            "private_note": "Секретная заметка тренера",
            "package_id": package_id,
        },
    )
    assert session.status_code == 201, session.text

    payment = client.post(
        "/api/v1/coach/payments",
        headers={**coach_headers, "Idempotency-Key": "inbox-payment-0001"},
        json={
            "client_id": _user_id(client, 986_010),
            "expected_amount_minor": 100000,
            "paid_amount_minor": 0,
            "currency": "RUB",
            "note": "Секретная финансовая заметка",
        },
    )
    assert payment.status_code == 201, payment.text

    response = client.get("/api/v1/coach/inbox?limit=100", headers=coach_headers)

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["counts"] == {
        "attention": 2,
        "pending_reviews": 1,
        "tasks": 1,
        "sessions": 1,
        "packages": 1,
        "payments": 1,
    }
    assert {item["kind"] for item in payload["items"]} == {
        "attention",
        "task",
        "session",
        "package",
        "payment",
    }
    assert len({item["key"] for item in payload["items"]}) == len(payload["items"])
    other = _login(client, 986_099, is_coach=True)
    for kind, tool, result in [
        ("task", "tasks", task),
        ("session", "schedule", session),
        ("package", "finance", package),
        ("payment", "finance", payment),
    ]:
        record = result.json()[0] if kind == "session" else result.json()
        row = next(item for item in payload["items"] if item["kind"] == kind)
        uid, rid = record["client_id"], record["id"]
        assert row["destination"] == (
            f"/coach?tab=tools&tool={tool}&operation={kind}&operation_id={rid}&client_id={uid}"
        )
        path = f"/api/v1/coach/clients/{uid}/operations/{kind}/{rid}"
        for _ in range(2):
            read = client.get(path, headers=coach_headers)
            assert read.status_code == 200
            assert read.json() == record
        assert client.get(path, headers=other).status_code == 404
        assert (
            client.get(path.replace(f"/{uid}/", "/99999/"), headers=coach_headers).status_code
            == 404
        )
        assert client.get(path + "99", headers=coach_headers).status_code == 404
    assert (
        client.get("/api/v1/coach/inbox?limit=100", headers=coach_headers).json()["counts"]
        == payload["counts"]
    )
    with get_session_context() as db:
        db.query(CoachClient).filter_by(client_user_id=uid).one().status = "ended"
    for item in payload["items"]:
        if item["kind"] != "attention":
            path = f"/api/v1/coach/clients/{uid}/operations/{item['kind']}/{item['source_id']}"
            assert client.get(path, headers=coach_headers).status_code == 404
    encoded = json.dumps(payload, ensure_ascii=False)
    assert "Секретный" not in encoded
    assert "private_note" not in encoded
    assert "summary" not in encoded


def _user_id(client, telegram_user_id: int) -> int:
    del client
    with get_session_context() as db:
        return int(_user(db, telegram_user_id).id)


def test_coach_inbox_query_count_is_bounded_for_10_30_and_100_clients(client) -> None:
    query_counts: list[int] = []
    for index, client_count in enumerate((10, 30, 100), start=1):
        coach_telegram_id = 986_100 + index
        _login(client, coach_telegram_id, is_coach=True)
        with get_session_context() as db:
            coach = _user(db, coach_telegram_id)
            managed_clients = [
                User(
                    telegram_user_id=986_200 + index * 1_000 + client_index,
                    username=f"inbox_scale_{index}_{client_index}",
                )
                for client_index in range(client_count)
            ]
            db.add_all(managed_clients)
            db.flush()
            db.add_all(
                [
                    CoachClient(coach_user_id=coach.id, client_user_id=managed.id)
                    for managed in managed_clients
                ]
            )
            db.commit()
            db.refresh(coach)

            token = begin_sql_metrics()
            try:
                result = build_coach_inbox(db, coach, limit=100)
                metrics = current_sql_metrics()
            finally:
                reset_sql_metrics(token)

        query_counts.append(metrics.query_count)
        assert result["counts"]["attention"] == client_count

    assert max(query_counts) <= 24
    assert max(query_counts) - min(query_counts) <= 2


def test_complete_counts_over_mixed_queue_pages_and_repeated_review(client) -> None:
    from fitminiapp_api.models.coach_crm import CoachTask
    from fitminiapp_api.models.coach_reviews import CoachCheckInReview

    owner = _login(client, 981_301, is_coach=True)
    other = _login(client, 981_302, is_coach=True)
    now = now_msk_naive()

    def compare(expected: int, headers=owner):
        inbox = client.get("/api/v1/coach/inbox?limit=50", headers=headers).json()
        signals = client.get("/api/v1/coach/attention?limit=1", headers=headers).json()
        page = client.get(
            "/api/v1/coach/check-ins/review?status=pending&limit=1", headers=headers
        ).json()
        assert inbox["counts"]["pending_reviews"] == page["total"] == expected
        assert signals["pending_by_client"] == inbox["pending_by_client"]
        assert sum(entry["count"] for entry in signals["pending_by_client"]) == expected
        assert len(signals["pending_by_client"]) == int(expected > 0)
        if expected:
            assert signals["pending_by_client"][0]["check_in_id"] == page["items"][0]["check_in_id"]
        return inbox

    compare(0)
    with get_session_context() as db:
        coach_id = _user(db, 981_301).id
        user = User(telegram_user_id=981_303)
        db.add(user)
        db.flush()
        uid = user.id
        db.add(CoachClient(coach_user_id=coach_id, client_user_id=uid))
    for n in (1, 2):
        with get_session_context() as db:
            start = today_msk() - timedelta(weeks=n)
            db.add(
                WeeklyCheckIn(
                    user_id=uid,
                    week_start=start,
                    week_end=start + timedelta(days=6),
                    submitted_on=start + timedelta(days=6),
                    timezone="Europe/Moscow",
                    status="completed",
                    summary_version="legacy",
                    summary={},
                    created_at=now - timedelta(hours=n),
                )
            )
        inbox = compare(n)
    before = inbox["total"]
    for size in (49, 50, 51, 107):
        with get_session_context() as db:
            for index in range(before, size):
                db.add(
                    CoachTask(
                        coach_user_id=coach_id,
                        client_user_id=uid,
                        title=f"Шаг {index}",
                        due_at_utc=now - timedelta(days=1),
                        timezone="Europe/Moscow",
                    )
                )
        inbox = compare(2)
        assert inbox["total"] == size
        assert len(inbox["items"]) == min(size, 50)
        before = size
    compare(0, other)
    first = inbox["pending_by_client"][0]["check_in_id"]
    second = client.get(
        "/api/v1/coach/check-ins/review?status=pending&limit=1&offset=1", headers=owner
    ).json()["items"][0]["check_in_id"]
    assert second != first
    for _ in range(2):
        assert (
            client.post(
                f"/api/v1/coach/check-ins/{first}/review", json={"client_id": uid}, headers=owner
            ).status_code
            == 200
        )
        assert compare(1)["pending_by_client"][0]["check_in_id"] == second
    with get_session_context() as db:
        assert (
            db.query(CoachCheckInReview).filter_by(coach_user_id=coach_id).one().check_in_id
            == first
        )
    for visible in (False, True):
        with get_session_context() as db:
            db.query(CoachClient).filter_by(client_user_id=uid).one().nutrition_access = visible
        compare(int(visible))
