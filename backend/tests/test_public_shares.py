from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy.exc import SQLAlchemyError

from fitminiapp_api.db.session import engine, get_session_context
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.exercise import Exercise
from fitminiapp_api.models.program import ProgramTemplate
from fitminiapp_api.models.public_share import PublicShare, PublicShareImport
from fitminiapp_api.models.user import CoachClient, User

OPAQUE_SHARE_PATTERN = re.compile(r"^[A-Za-z0-9_-]{43}$")


def _auth(client, telegram_user_id: int, *, is_coach: bool = False) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/dev-login",
        json={"telegram_user_id": telegram_user_id, "is_coach": is_coach},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _user_id(telegram_user_id: int) -> int:
    with get_session_context() as db:
        return db.query(User.id).filter(User.telegram_user_id == telegram_user_id).one()[0]


def _create_template(client, headers: dict[str, str], title: str) -> int:
    with get_session_context() as db:
        exercise_id = (
            db.query(Exercise.id)
            .filter(Exercise.created_by_user_id.is_(None), Exercise.is_deleted.is_(False))
            .order_by(Exercise.id)
            .first()
        )[0]
    response = client.post(
        "/api/v1/programs/templates",
        headers=headers,
        json={
            "title": title,
            "goal": "muscle_gain",
            "level": "beginner",
            "mode": "self",
            "assign_after_create": False,
            "duration_weeks": 2,
            "days": [
                {
                    "title": "Силовой день",
                    "exercises": [
                        {
                            "exercise_id": exercise_id,
                            "prescribed_sets": 3,
                            "prescribed_reps": "8",
                            "rest_seconds": 90,
                        }
                    ],
                }
            ],
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["template"]["id"]


def _assert_public_snapshot_has_no_private_keys(value: object) -> None:
    private_keys = {
        "id",
        "user_id",
        "owner_user_id",
        "created_by_user_id",
        "template_id",
        "user_program_id",
        "trainer_id",
    }
    if isinstance(value, dict):
        assert not private_keys.intersection(value)
        for child in value.values():
            _assert_public_snapshot_has_no_private_keys(child)
    elif isinstance(value, list):
        for child in value:
            _assert_public_snapshot_has_no_private_keys(child)


def test_progress_share_is_explicit_immutable_and_revocable(client) -> None:
    headers = _auth(client, 524_001)
    preview_response = client.post(
        "/api/v1/shares/progress/preview",
        headers=headers,
        json={"period": "days_30"},
    )
    assert preview_response.status_code == 200, preview_response.text
    preview = preview_response.json()

    created_response = client.post(
        "/api/v1/shares/progress",
        headers=headers,
        json={"period": "days_30", "preview_hash": preview["preview_hash"]},
    )
    assert created_response.status_code == 201, created_response.text
    created = created_response.json()
    assert OPAQUE_SHARE_PATTERN.fullmatch(created["share_id"])
    assert created["public_url"].endswith(f"/share/{created['share_id']}")
    _assert_public_snapshot_has_no_private_keys(created["snapshot"])
    assert "nutrition" not in created["snapshot"]
    assert "body" not in created["snapshot"]

    public_response = client.get(f"/api/v1/public/shares/{created['share_id']}")
    assert public_response.status_code == 200, public_response.text
    assert public_response.headers["cache-control"] == "no-store"
    assert public_response.headers["x-robots-tag"] == "noindex, nofollow"
    assert public_response.json()["snapshot"] == created["snapshot"]

    page = client.get(f"/share/{created['share_id']}")
    assert page.status_code == 200
    assert 'name="robots" content="noindex, nofollow"' in page.text
    assert "Прогресс тренировок" in page.text

    revoked = client.delete(f"/api/v1/shares/{created['share_id']}", headers=headers)
    assert revoked.status_code == 204, revoked.text
    unavailable = client.get(f"/api/v1/public/shares/{created['share_id']}")
    nonexistent = client.get("/api/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
    assert unavailable.status_code == nonexistent.status_code == 404
    assert unavailable.json() == nonexistent.json()


def test_program_share_is_preview_first_snapshot_based_and_bounded(client, monkeypatch) -> None:
    owner_headers = _auth(client, 524_002)
    template_id = _create_template(client, owner_headers, "Программа для общей ссылки")
    preview_response = client.post(
        "/api/v1/shares/program/preview",
        headers=owner_headers,
        json={"template_id": template_id},
    )
    assert preview_response.status_code == 200, preview_response.text
    preview = preview_response.json()
    _assert_public_snapshot_has_no_private_keys(preview["snapshot"])

    created_response = client.post(
        "/api/v1/shares/program",
        headers=owner_headers,
        json={"template_id": template_id, "preview_hash": preview["preview_hash"]},
    )
    assert created_response.status_code == 201, created_response.text
    created = created_response.json()

    with get_session_context() as db:
        source = db.get(ProgramTemplate, template_id)
        assert source is not None
        source.title = "Изменённый исходник"
        db.flush()

    public_response = client.get(f"/api/v1/public/shares/{created['share_id']}")
    assert public_response.status_code == 200, public_response.text
    assert public_response.json()["snapshot"]["title"] == "Программа для общей ссылки"

    recipient_headers = _auth(client, 524_003)
    recipient_id = _user_id(524_003)
    partial_template_id = _create_template(client, recipient_headers, "Программа для общей ссылки")
    with get_session_context() as db:
        assert (
            db.query(PublicShareImport)
            .filter(PublicShareImport.recipient_user_id == recipient_id)
            .count()
            == 0
        )
        recipient_template_count = (
            db.query(ProgramTemplate).filter(ProgramTemplate.owner_user_id == recipient_id).count()
        )
        share_row = db.query(PublicShare).filter(PublicShare.share_id == created["share_id"]).one()
        share_row_id = share_row.id
        partial_template = db.get(ProgramTemplate, partial_template_id)
        assert partial_template is not None
        partial_template.provenance_type = "CUSTOM"
        partial_template.provenance = {"source": "public_share_snapshot"}
        db.add(
            PublicShareImport(
                public_share_id=share_row_id,
                recipient_user_id=recipient_id,
                template_id=partial_template_id,
            )
        )
        db.commit()

    rejected_attempt = str(uuid4())
    successful_attempt = str(uuid4())
    stale_preview = client.post(
        f"/api/v1/shares/{created['share_id']}/import",
        headers={**recipient_headers, "X-Import-Attempt": rejected_attempt},
        json={"preview_hash": "b" * 64},
    )
    assert stale_preview.status_code == 409, stale_preview.text
    assert "Ссылка" not in stale_preview.text
    with get_session_context() as db:
        partial = (
            db.query(PublicShareImport)
            .filter(
                PublicShareImport.public_share_id == share_row_id,
                PublicShareImport.recipient_user_id == recipient_id,
            )
            .one()
        )
        assert partial.template_id == partial_template_id
        assert partial.user_program_id is None

    imported = client.post(
        f"/api/v1/shares/{created['share_id']}/import",
        headers={**recipient_headers, "X-Import-Attempt": successful_attempt},
        json={"preview_hash": created["preview_hash"]},
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["status"] == "imported"
    assert imported.json()["template_id"] == partial_template_id
    assert imported.json()["user_program_id"] > 0

    with get_session_context() as db:
        recovered = (
            db.query(PublicShareImport)
            .filter(
                PublicShareImport.public_share_id == share_row_id,
                PublicShareImport.recipient_user_id == recipient_id,
            )
            .one()
        )
        assert recovered.template_id == imported.json()["template_id"]
        assert recovered.user_program_id == imported.json()["user_program_id"]
        assert (
            db.query(ProgramTemplate).filter(ProgramTemplate.owner_user_id == recipient_id).count()
            == recipient_template_count
        )

    duplicate = client.post(
        f"/api/v1/shares/{created['share_id']}/import",
        headers={**recipient_headers, "X-Import-Attempt": successful_attempt},
        json={"preview_hash": created["preview_hash"]},
    )
    assert duplicate.status_code == 200, duplicate.text
    assert duplicate.json()["status"] == "already_imported"
    assert duplicate.json()["template_id"] == imported.json()["template_id"]

    with get_session_context() as db:
        measured = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "import_measurement.attempt",
                AuditEvent.actor_user_id == recipient_id,
                AuditEvent.resource_id.in_([rejected_attempt, successful_attempt]),
            )
            .all()
        )
        assert {event.details["outcome"] for event in measured} == {
            "rejected",
            "completed",
            "duplicate",
        }
        assert all(
            event.details["kind"] == "shared_program" and event.details["keyed"]
            for event in measured
        )
        assert all(created["share_id"] not in str(event.details) for event in measured)

    with get_session_context() as db:
        imports = (
            db.query(PublicShareImport)
            .filter(PublicShareImport.recipient_user_id == recipient_id)
            .all()
        )
        assert len(imports) == 1
        imported_template = db.get(ProgramTemplate, imported.json()["template_id"])
        assert imported_template is not None
        assert imported_template.owner_user_id == recipient_id
        assert imported_template.provenance == {"source": "public_share_snapshot"}

    from fitminiapp_api.services import audit as audit_service

    def unavailable(*_args, **_kwargs):
        raise SQLAlchemyError("synthetic telemetry failure")

    with monkeypatch.context() as patch:
        patch.setattr(audit_service, "record_import_attempt", unavailable)
        replay = client.post(
            f"/api/v1/shares/{created['share_id']}/import",
            headers={**recipient_headers, "X-Import-Attempt": str(uuid4())},
            json={"preview_hash": created["preview_hash"]},
        )
    assert replay.status_code == 200
    assert replay.json()["status"] == "already_imported"

    outsider = _auth(client, 524_004)
    assert (
        client.delete(f"/api/v1/shares/{created['share_id']}", headers=outsider).status_code == 404
    )

    revoked = client.delete(f"/api/v1/shares/{created['share_id']}", headers=owner_headers)
    assert revoked.status_code == 204, revoked.text
    revoked_recipient = _auth(client, 524_007)
    rejected = client.post(
        f"/api/v1/shares/{created['share_id']}/import",
        headers=revoked_recipient,
        json={"preview_hash": created["preview_hash"]},
    )
    assert rejected.status_code == 404, rejected.text
    with get_session_context() as db:
        assert (
            db.query(PublicShareImport)
            .filter(PublicShareImport.recipient_user_id == _user_id(524_007))
            .count()
            == 0
        )


def test_program_share_rejects_coach_access_to_client_template(client) -> None:
    owner_headers = _auth(client, 524_005)
    template_id = _create_template(client, owner_headers, "Программа клиента")
    coach_headers = _auth(client, 524_006, is_coach=True)
    owner_id = _user_id(524_005)
    coach_id = _user_id(524_006)
    with get_session_context() as db:
        db.add(CoachClient(coach_user_id=coach_id, client_user_id=owner_id))
        db.commit()

    response = client.post(
        "/api/v1/shares/program/preview",
        headers=coach_headers,
        json={"template_id": template_id},
    )
    assert response.status_code == 404


def test_concurrent_shared_import_records_one_success_and_one_duplicate(client):
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    owner = _auth(client, 524_101)
    template_id = _create_template(client, owner, "Тестовая программа")
    preview = client.post(
        "/api/v1/shares/program/preview", headers=owner, json={"template_id": template_id}
    ).json()
    shared = client.post(
        "/api/v1/shares/program",
        headers=owner,
        json={"template_id": template_id, "preview_hash": preview["preview_hash"]},
    )
    assert shared.status_code == 201, shared.text
    share = shared.json()
    recipient = _auth(client, 524_102)
    barrier = Barrier(2)
    attempts = [str(uuid4()), str(uuid4())]

    def run(attempt):
        barrier.wait(timeout=10)
        return client.post(
            f"/api/v1/shares/{share['share_id']}/import",
            headers={**recipient, "X-Import-Attempt": attempt},
            json={"preview_hash": share["preview_hash"]},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(run, attempts))
    assert all(response.status_code == 200 for response in responses)
    assert sorted(response.json()["status"] for response in responses) == [
        "already_imported",
        "imported",
    ]
    with get_session_context() as db:
        rows = (
            db.query(AuditEvent)
            .filter(
                AuditEvent.action == "import_measurement.attempt",
                AuditEvent.actor_user_id == _user_id(524_102),
                AuditEvent.resource_id.in_(attempts),
            )
            .all()
        )
        assert {row.details["outcome"] for row in rows} == {"completed", "duplicate"}
        assert all(share["share_id"] not in str(row.details) for row in rows)
