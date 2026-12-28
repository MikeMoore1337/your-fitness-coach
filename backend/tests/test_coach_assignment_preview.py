import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import event
from test_app import accept_coach_invite
from test_coach_program_rollout import _auth, _setup_coach_clients, _template_payload

from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.coach_groups import CoachGroup
from fitminiapp_api.models.exercise import Exercise
from fitminiapp_api.models.program import (
    ProgramRevision,
    ProgramTemplate,
    ProgramTemplateExerciseWeekPrescription,
    UserProgram,
    UserWorkout,
)
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.services.coach_program_rollout import visible_exercises_by_client

API = "/api/v1/coach"
TEMPLATES = "/api/v1/programs/templates"


@pytest.fixture
def assignment(client):
    coach, athletes, clients = _setup_coach_clients(client, count=3)
    with get_session_context() as db:
        exercise = db.query(Exercise).filter_by(slug="bench-press").one().id
    payload = _template_payload(
        exercise, title="Проверка назначения", sets=3, telegram_user_id=97501
    )
    payload["mode"] = "self"
    del payload["target_telegram_user_id"]
    created = client.post(TEMPLATES, headers=coach, json=payload)
    assert created.is_success, created.text
    template_id = created.json()["template"]["id"]
    ids = [cid for cid, _ in clients]
    group = client.post(
        API + "/groups", headers=coach, json={"name": "Группа", "client_ids": ids[:2]}
    ).json()
    groups = {str(group["id"]): group["version"]}
    selection = {"action": "program", "template_id": template_id, "groups": groups}
    return coach, athletes, ids, selection


def _preview(client, coach, selection):
    response = client.post(API + "/bulk/preview", headers=coach, json=selection)
    assert response.status_code == 200, response.text
    return response.json()


def _send(client, coach, selection, row, key="assignment-1862", **changes):
    return client.post(
        f"{API}/clients/{row['client_id']}/templates/{selection['template_id']}/assign",
        headers={**coach, "Idempotency-Key": key},
        json={"link_id": row["link_id"], "groups": selection["groups"], **changes},
    )


def test_program_preview_scopes_reasons_to_the_relationship_and_template(client, assignment):
    coach, athletes, ids, selection = assignment
    other = _auth(client, 97510, is_coach=True)
    with get_session_context() as db:
        previous = db.query(User).filter_by(telegram_user_id=97510).one()
        db.add(
            UserProgram(user_id=ids[0], assigned_by_user_id=ids[0], is_active=True, status="active")
        )
        db.add(
            UserProgram(
                user_id=ids[1], assigned_by_user_id=previous.id, is_active=True, status="scheduled"
            )
        )
        db.query(CoachClient).filter_by(client_user_id=ids[0]).one().nutrition_access = False
        db.commit()
    body = {**selection, "client_ids": [*ids, ids[0], 999999]}
    without_template = {key: value for key, value in body.items() if key != "template_id"}
    legacy = _preview(client, coach, without_template)
    assert _send(client, coach, selection, legacy[0]).status_code == 409
    assert legacy[0]["reason"] == "Есть личная программа"
    rows = _preview(client, coach, body)
    assert [r["client_id"] for r in rows] == [*ids, 999999]
    assert [r["reason"] for r in rows] == [
        "Есть личная программа",
        "Назначение недоступно",
        None,
        "Нет действующей связи",
    ]
    assert [r["eligible"] for r in rows] == [False, False, True, False]
    assert all(set(r) == {"client_id", "link_id", "reason", "eligible"} for r in rows)
    assert rows[-1]["link_id"] is None
    assert client.post(API + "/bulk/preview", headers=athletes[0], json=body).status_code == 403
    assert client.post(API + "/bulk/preview", headers=other, json=body).status_code == 409
    forbidden = client.post(API + "/bulk/preview", headers=other, json={**body, "groups": {}})
    assert forbidden.status_code == 404
    assert forbidden.json()["detail"] == "Назначение недоступно"
    assert rows == legacy
    assert _send(client, coach, selection, rows[1]).status_code == 409
    assert not any(row["eligible"] for row in _preview(client, coach, selection))
    with get_session_context() as db:
        for uid, state in zip(ids[:2], ("completed", "archived"), strict=True):
            program = db.query(UserProgram).filter_by(user_id=uid).one()
            program.status = state
            program.is_active = False
        db.commit()
    assert all(row["eligible"] for row in _preview(client, coach, selection))


def test_program_preview_checks_exercises_in_a_bounded_number_of_queries(client, assignment):
    coach, _, ids, selection = assignment
    with get_session_context() as db:
        template = db.get(ProgramTemplate, selection["template_id"])
        slot = template.days[0].exercises[0]
        weekly_id = db.query(Exercise).filter_by(slug="squat").one().id
        slot.weekly_prescriptions.append(
            ProgramTemplateExerciseWeekPrescription(
                exercise_id=weekly_id,
                week_number=1,
                prescribed_sets=3,
                prescribed_reps="8-10",
            )
        )
        for uid, hidden_id in ((ids[1], slot.exercise_id), (ids[2], weekly_id)):
            db.add(
                Exercise(
                    slug=f"hidden-1862-{uid}",
                    title="Скрытое упражнение",
                    source_exercise_id=hidden_id,
                    created_by_user_id=uid,
                    is_deleted=True,
                )
            )
        db.commit()
        engine = db.get_bind()
    statements = []

    def count_selects(_conn, _cursor, statement, *_args):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", count_selects)
    try:
        _preview(client, coach, {**selection, "groups": {}, "client_ids": ids[:1]})
        size = len(statements)
        statements.clear()
        rows = _preview(client, coach, {**selection, "groups": {}, "client_ids": ids})
        assert 0 < len(statements) == size
    finally:
        event.remove(engine, "before_cursor_execute", count_selects)
    assert [r["reason"] for r in rows] == [None, "Назначение недоступно", "Назначение недоступно"]
    assert _send(client, coach, selection, rows[1]).status_code == 403
    assert _send(client, coach, selection, rows[2], groups={}).status_code == 403


def test_program_draft_preview_checks_both_catalogs_for_one_recipient(client, assignment):
    coach, athletes, ids, selection = assignment
    with get_session_context() as db:
        trainer = db.query(User).filter_by(telegram_user_id=97501).one().id
        bench = db.query(Exercise).filter_by(slug="bench-press").one().id
        squat = db.query(Exercise).filter_by(slug="squat").one().id
        custom = Exercise(slug="own-1862", title="Моё упражнение", created_by_user_id=ids[0])
        other = Exercise(slug="other-1862", title="Чужое упражнение", created_by_user_id=ids[1])
        db.add_all([custom, other])
        db.flush()
        own, foreign = custom.id, other.id
        db.add(
            Exercise(
                slug="hidden-1862-coach",
                title="Скрыто тренером",
                created_by_user_id=trainer,
                source_exercise_id=squat,
                is_deleted=True,
            )
        )
        db.commit()
    body = {"action": "program", "client_ids": ids[:1], "draft_exercise_ids": [bench, own]}
    (row,) = _preview(client, coach, body)
    assert row["eligible"] and row["reason"] is None
    refused = {**row, "eligible": False, "reason": "Назначение недоступно"}
    for unavailable in (squat, foreign, 2_147_483_647):
        assert _preview(client, coach, {**body, "draft_exercise_ids": [bench, unavailable]}) == [
            refused
        ]
    with get_session_context() as db:
        db.add(
            Exercise(
                slug="hidden-1862-client",
                title="Скрыто клиентом",
                created_by_user_id=ids[0],
                source_exercise_id=bench,
                is_deleted=True,
            )
        )
        db.commit()
    assert _preview(client, coach, body) == [refused]
    for invalid in (
        {"action": "task"},
        {"groups": selection["groups"]},
        {"client_ids": []},
        {"client_ids": ids[:2]},
        {"template_id": selection["template_id"]},
        {"draft_exercise_ids": []},
        {"draft_exercise_ids": [False]},
        {"draft_exercise_ids": list(range(1, 20_162))},
    ):
        response = client.post(API + "/bulk/preview", headers=coach, json={**body, **invalid})
        assert response.status_code == 422
    assert client.delete("/api/v1/me/trainer", headers=athletes[0]).is_success
    assert _preview(client, coach, body) == [
        {**refused, "link_id": None, "reason": "Нет действующей связи"}
    ]


def test_program_preview_keeps_client_override_of_a_deleted_exercise(client, assignment):
    coach, _, ids, selection = assignment
    with get_session_context() as db:
        bench = db.query(Exercise).filter_by(slug="bench-press").one()
        bench.is_deleted = True
        exercise_id = bench.id
        db.add(
            Exercise(
                slug="override-1862",
                title="Моя версия жима",
                created_by_user_id=ids[0],
                source_exercise_id=exercise_id,
            )
        )
        db.commit()
        # Existing multi-client program rollout still excludes deleted base exercises.
        assert exercise_id not in visible_exercises_by_client(db, ids)[ids[0]]
    first, second = _preview(client, coach, selection)
    assert first["eligible"] and second["reason"] == "Назначение недоступно"
    draft = {"action": "program", "client_ids": ids[:1], "draft_exercise_ids": [exercise_id]}
    assert _preview(client, coach, draft) == [first]
    assert _send(client, coach, selection, first).is_success


def test_group_retry_after_partial_success_preserves_personal_program_and_history(
    client, assignment
):
    coach, athletes, ids, selection = assignment
    first, second = _preview(client, coach, selection)
    assert first["eligible"] and second["eligible"]
    success = _send(client, coach, selection, first)
    assert success.is_success, success.text
    personal = client.get(TEMPLATES + "/mine", headers=athletes[1]).json()
    template = next(t for t in personal if t["is_public"] and t["title"].startswith("BWF"))
    assigned = client.post(
        f"{TEMPLATES}/{template['id']}/assign-to-me",
        headers=athletes[1],
        json={"duration_weeks": 4},
    )
    assert assigned.is_success, assigned.text
    today = client.get("/api/v1/workouts/today", headers=athletes[1]).json()
    path = f"/api/v1/workouts/{today['id']}"
    assert client.post(path + "/start", headers=athletes[1]).is_success
    assert client.patch(
        f"/api/v1/workouts/sets/{today['exercises'][0]['sets'][0]['id']}",
        headers=athletes[1],
        json={"actual_reps": 8, "actual_weight": 42, "is_completed": True},
    ).is_success
    assert client.post(
        path + "/finish", headers=athletes[1], json={"confirm_incomplete": True}
    ).is_success
    history = client.get("/api/v1/workouts/history", headers=athletes[1]).json()
    assert history
    assert _send(client, coach, selection, second).status_code == 409
    assert _send(client, coach, selection, first).json() == success.json()
    assert _send(client, coach, selection, first, duration_weeks=2).status_code == 409
    rows = _preview(client, coach, selection)
    assert [r["reason"] for r in rows] == ["Есть программа тренера", "Есть личная программа"]
    assert client.get("/api/v1/workouts/history", headers=athletes[1]).json() == history
    with get_session_context() as db:
        assert db.query(UserProgram).filter_by(user_id=ids[0]).count() == 1
        assert (
            db.query(AuditEvent)
            .filter_by(action="coach.program_assigned", target_user_id=ids[0])
            .count()
            == 1
        )
        program = db.query(UserProgram).filter_by(user_id=ids[1]).one()
        assert program.is_active and program.id == assigned.json()["user_program_id"]
        assert db.query(ProgramRevision).filter_by(user_program_id=program.id).count() == 1
        assert (
            db.query(UserWorkout).filter_by(user_program_id=program.id, status="completed").count()
            == 1
        )
        assert not db.query(UserProgram).filter_by(user_id=ids[2]).first()


def test_assignment_rechecks_group_link_and_disallows_implicit_replacement(client, assignment):
    coach, athletes, ids, selection = assignment
    first, second, outside = _preview(client, coach, {**selection, "client_ids": [ids[2]]})
    assert _send(client, coach, selection, outside).status_code == 409
    assert _send(client, coach, selection, first, replace_active=True).status_code == 422
    assert _send(client, coach, selection, first, link_id=None).status_code == 422
    assert _send(client, coach, selection, first, link_id=second["link_id"]).status_code == 404
    success = _send(client, coach, selection, first)
    assert success.is_success, success.text
    group_id = next(iter(selection["groups"]))
    update = client.put(
        API + "/groups/" + group_id,
        headers=coach,
        json={"name": "Новая группа", "version": 1, "client_ids": ids[:2]},
    )
    assert update.is_success
    assert _send(client, coach, selection, second).status_code == 409
    assert _send(client, coach, selection, first).json() == success.json()
    assert client.delete("/api/v1/me/trainer", headers=athletes[0]).is_success
    assert _send(client, coach, selection, first).status_code == 404
    accept_coach_invite(client, coach, athletes[0])
    assert _send(client, coach, selection, first).status_code == 404
    assert client.delete("/api/v1/me/trainer", headers=athletes[1]).is_success
    accept_coach_invite(client, coach, athletes[1])
    assert _send(client, coach, selection, second, groups={}).status_code == 404
    with get_session_context() as db:
        assert not db.query(UserProgram).filter(UserProgram.user_id.in_(ids[1:])).first()


def test_assignment_preserves_nowait_and_retries_concurrent_submissions(client, assignment):
    coach, _, ids, selection = assignment
    first, _ = _preview(client, coach, {"action": "program", "groups": selection["groups"]})
    with get_session_context() as db:
        if db.get_bind().dialect.name != "postgresql":
            pytest.skip("Concurrent writes need PostgreSQL")
        db.query(CoachGroup).filter_by(
            id=int(next(iter(selection["groups"])))
        ).with_for_update().one()
        assert _send(client, coach, selection, first).status_code == 409
    with get_session_context() as db:
        db.query(CoachClient).filter_by(id=first["link_id"]).with_for_update().one()
        assert _send(client, coach, selection, first).status_code == 409
        exercise = db.query(Exercise).filter_by(slug="bench-press").one().id
        payload = _template_payload(exercise, title="Конструктор", sets=2, telegram_user_id=97502)
        created = client.post(
            TEMPLATES, headers=coach, json={**payload, "assign_after_create": True}
        )
        assert created.status_code == 409
    barrier = Barrier(2, timeout=10)

    def submit(_):
        barrier.wait()
        return _send(client, coach, selection, first)

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(submit, range(2)))
    assert sorted(r.status_code for r in results) in ([200, 409], [200, 200])
    replay = _send(client, coach, selection, first)
    assert replay.status_code == 200
    assert all(r.json() == replay.json() for r in results if r.status_code == 200)
    with get_session_context() as db:
        assert db.query(UserProgram).filter_by(user_id=ids[0]).count() == 1
        assert (
            db.query(AuditEvent)
            .filter_by(action="coach.program_assigned", target_user_id=ids[0])
            .count()
            == 1
        )


def test_different_recipients_can_share_the_same_group_revision(client, assignment):
    coach, _, ids, selection = assignment
    recipients = _preview(client, coach, selection)
    ready = Barrier(2, timeout=10)

    def submit(row):
        ready.wait()
        return _send(client, coach, selection, row)

    with get_session_context() as db:
        if db.get_bind().dialect.name != "postgresql":
            pytest.skip("Concurrent writes need PostgreSQL")
        # A concurrent reader must not make an otherwise valid recipient fail.
        db.query(CoachGroup).filter_by(id=int(next(iter(selection["groups"])))).with_for_update(
            read=True
        ).one()
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(submit, recipients))
    assert [r.status_code for r in results] == [200, 200]
    assert len({r.json()["user_program_id"] for r in results}) == 2
    with get_session_context() as db:
        assert (
            sorted(
                uid for (uid,) in db.query(UserProgram.user_id).filter(UserProgram.user_id.in_(ids))
            )
            == ids[:2]
        )


@pytest.mark.parametrize("recipient", [{}, {"link_id": None}])
def test_coach_builder_requires_a_link_for_new_receipts_only(client, assignment, recipient):
    coach, _, ids, _ = assignment
    with get_session_context() as db:
        exercise = db.query(Exercise).filter_by(slug="bench-press").one().id
    payload = _template_payload(exercise, title="Проверка связи", sets=3, telegram_user_id=97502)
    payload["assign_after_create"] = True
    response = client.post(
        TEMPLATES,
        headers={**coach, "Idempotency-Key": "missing-link-1862"},
        json={**payload, **recipient},
    )
    assert response.status_code == 422
    with get_session_context() as db:
        assert not db.query(UserProgram).filter_by(user_id=ids[0]).first()
        assert not db.query(ProgramTemplate).filter_by(owner_user_id=ids[0]).first()
    assert client.post(TEMPLATES, headers=coach, json=payload).status_code == 200


def test_coach_builder_replay_is_bound_to_the_original_link_and_assignment(client, assignment):
    coach, athletes, ids, selection = assignment
    first, second = _preview(client, coach, selection)
    with get_session_context() as db:
        exercise = db.query(Exercise).filter_by(slug="bench-press").one().id
    payload = _template_payload(exercise, title="Проверка повтора", sets=3, telegram_user_id=97502)
    payload.update(assign_after_create=True, link_id=first["link_id"])
    key = "coach-builder-retry-1862"

    def send(**changes):
        return client.post(
            TEMPLATES, headers={**coach, "Idempotency-Key": key}, json={**payload, **changes}
        )

    assert send(link_id=second["link_id"]).status_code == 404
    assert send(replace_active=True).status_code == 422
    original = send()
    assert original.status_code == 200, original.text
    result = original.json()
    assert send().json() == result
    assert send(title="Другая тренировка").status_code == 409
    conflict = client.post(
        TEMPLATES, headers={**coach, "Idempotency-Key": "changed-1862"}, json=payload
    )
    assert conflict.status_code == 409
    active = client.get("/api/v1/workouts/today", headers=athletes[0]).json()
    path = f"/api/v1/workouts/{active['id']}"
    assert client.post(path + "/start", headers=athletes[0]).is_success
    assert client.patch(
        f"/api/v1/workouts/sets/{active['exercises'][0]['sets'][0]['id']}",
        headers=athletes[0],
        json={"actual_reps": 8, "actual_weight": 30, "is_completed": True},
    ).is_success
    assert client.post(
        path + "/finish", headers=athletes[0], json={"confirm_incomplete": True}
    ).is_success
    assert send().json() == result
    with get_session_context() as db:
        program = db.query(UserProgram).filter_by(user_id=ids[0]).one()
        assert program.id == result["assigned_program_id"]
        assert program.status == "completed" and not program.is_active
        assert db.query(ProgramTemplate).filter_by(owner_user_id=ids[0]).count() == 1
        entry = (
            db.query(AuditEvent)
            .filter_by(action="coach.program_template_created", target_user_id=ids[0])
            .one()
        )
        assert key not in str(entry.details) and payload["title"] not in str(entry.details)
    assert client.delete("/api/v1/me/trainer", headers=athletes[0]).is_success
    assert send().status_code == 403
    accept_coach_invite(client, coach, athletes[0])
    assert send().status_code == 404
    assert send(link_id=None).status_code == 422
    new_link = _preview(client, coach, {"action": "program", "client_ids": [ids[0]]})[0]["link_id"]
    assert new_link != first["link_id"]
    assert send(link_id=new_link).status_code == 409
    assert client.delete("/api/v1/me/trainer", headers=athletes[1]).is_success
    accept_coach_invite(client, coach, athletes[1])
    assert send(target_telegram_user_id=97503, link_id=second["link_id"]).status_code == 404
    with get_session_context() as db:
        assert not db.query(UserProgram).filter_by(user_id=ids[1]).first()
        assert not db.query(ProgramTemplate).filter_by(owner_user_id=ids[1]).first()


def test_legacy_assignment_fingerprint_stays_compatible(client, assignment):
    coach, _, ids, selection = assignment
    template_id = selection["template_id"]
    path = f"{API}/clients/{ids[0]}/templates/{template_id}/assign"
    headers = {**coach, "Idempotency-Key": "legacy-retry-1862"}
    body = {
        "duration_weeks": 1,
        "replace_active": False,
        "start_date": None,
        "schedule_weekdays": None,
    }
    result = client.post(path, headers=headers, json=body)
    assert result.status_code == 200, result.text
    with get_session_context() as db:
        event_row = (
            db.query(AuditEvent)
            .filter_by(action="coach.program_assigned", target_user_id=ids[0])
            .one()
        )
        original = json.dumps([template_id, body], sort_keys=True, separators=(",", ":"))
        assert (
            event_row.details["assignment_fingerprint"]
            == hashlib.sha256(original.encode()).hexdigest()
        )
    assert client.post(path, headers=headers).json() == result.json()
