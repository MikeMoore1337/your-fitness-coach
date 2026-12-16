from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import text
from test_program_import import _csv_payload, _valid_row
from test_training_analytics import _auth, _user_id

from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.user import User
from fitminiapp_api.services.audit import (
    import_attempt_id,
    record_import_attempt,
    record_import_confirmation,
)
from fitminiapp_api.services.lifecycle_reporting import _observed_import_metrics
from fitminiapp_api.services.program_imports import build_program_import_template


@pytest.mark.parametrize(
    "url,field,filename",
    [
        ("/api/v1/programs/imports", "X-Import-Attempt", "private-name.exe"),
        ("/api/v1/workout-history-imports", "X-Import-Attempt", "private-name.exe"),
    ],
)
def test_rejected_uploads_keep_only_random_attempt_identity(client, url, field, filename):
    headers = _auth(client, 990_111)
    attempt = str(uuid4())
    for _ in range(2):
        response = client.post(
            url,
            headers={**headers, field: attempt},
            files={"file": (filename, b"sensitive-import-content", "application/octet-stream")},
        )
        assert response.status_code in {400, 415}
    with get_session_context() as db:
        events = (
            db.query(AuditEvent)
            .filter_by(
                action="import_measurement.attempt",
                actor_user_id=_user_id(990_111),
                resource_id=attempt,
            )
            .all()
        )
        assert len(events) == 2
        assert {event.details["outcome"] for event in events} == {"rejected"}
        assert all(event.details["keyed"] is True for event in events)
        assert all("private-name" not in str(event.details) for event in events)
        assert all("sensitive-import-content" not in str(event.details) for event in events)
        assert len({event.resource_id for event in events}) == 1


@pytest.mark.parametrize(
    "url,field,kind",
    [
        ("/api/v1/programs/imports", "X-Import-Attempt", "program"),
        ("/api/v1/workout-history-imports", "X-Import-Attempt", "workout_history"),
        ("/api/v1/nutrition/imports", "Idempotency-Key", "nutrition"),
        ("/api/v1/shares/invalid-share/import", "X-Import-Attempt", "shared_program"),
    ],
)
def test_authenticated_pre_handler_validation_rejections_are_counted(client, url, field, kind):
    headers = _auth(client, 990_115)
    attempt = str(uuid4())
    response = client.post(url, headers={**headers, field: attempt})
    assert response.status_code == 422
    unauthorized = client.post(url, headers={field: str(uuid4())})
    assert unauthorized.status_code == 401
    with get_session_context() as db:
        events = (
            db.query(AuditEvent)
            .filter_by(
                action="import_measurement.attempt",
                actor_user_id=_user_id(990_115),
                resource_id=attempt,
            )
            .all()
        )
        assert len(events) == 1
        assert events[0].details == {"kind": kind, "keyed": True, "outcome": "rejected"}


def test_validation_response_survives_telemetry_failure(client, monkeypatch):
    import fitminiapp_api.main as main

    headers = _auth(client, 990_116)

    def fail(*args, **kwargs):
        raise RuntimeError("synthetic telemetry failure")

    monkeypatch.setattr(main, "record_rejected_import", fail)
    response = client.post(
        "/api/v1/programs/imports",
        headers={**headers, "X-Import-Attempt": str(uuid4())},
    )
    assert response.status_code == 422
    assert response.json()["detail"][0]["type"] == "missing"


def test_invalid_attempt_key_is_never_retained():
    generated, keyed = import_attempt_id("personal-data-in-header")
    assert keyed is False
    assert generated != "personal-data-in-header"


def test_observed_import_report_deduplicates_and_censors(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "prod")
    monkeypatch.setattr(settings, "admin_telegram_user_ids", "990224")
    as_of = datetime(2026, 12, 16, 12, 0)
    with get_session_context() as db:
        user = User(
            telegram_user_id=990_222,
            is_coach=False,
            is_admin=False,
            measurement_eligibility="real_client",
        )
        admin = User(
            telegram_user_id=990_223,
            is_coach=False,
            is_admin=True,
            measurement_eligibility="real_client",
        )
        root = User(
            telegram_user_id=990_224,
            is_coach=False,
            is_admin=False,
            measurement_eligibility="real_client",
        )
        db.add_all([user, admin, root])
        db.flush()

        def event(actor, action, resource_type, resource_id, at, details):
            db.add(
                AuditEvent(
                    actor_user_id=actor.id,
                    action=action,
                    resource_type=resource_type,
                    resource_id=resource_id,
                    created_at=at,
                    details=details,
                )
            )

        old = as_of - timedelta(hours=25)
        draft = str(uuid4())
        attempt = str(uuid4())
        preview = {
            "kind": "workout_history",
            "keyed": True,
            "outcome": "preview",
            "draft_id": draft,
        }
        event(user, "import_measurement.attempt", "import_attempt", attempt, old, preview)
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            attempt,
            old + timedelta(minutes=1),
            preview,
        )
        event(
            user,
            "import_measurement.confirmed",
            "workout_history",
            draft,
            old + timedelta(hours=1),
            {},
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "program", "keyed": True, "outcome": "rejected"},
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            as_of - timedelta(hours=1),
            {"kind": "nutrition", "keyed": True, "outcome": "rejected"},
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "program", "keyed": False, "outcome": "rejected"},
        )
        event(
            admin,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "program", "keyed": True, "outcome": "rejected"},
        )
        event(
            root,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "program", "keyed": True, "outcome": "rejected"},
        )
        program_draft = str(uuid4())
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "program", "keyed": True, "outcome": "preview", "draft_id": program_draft},
        )
        event(
            user,
            "import_measurement.confirmed",
            "program",
            program_draft,
            old + timedelta(hours=2),
            {},
        )
        nutrition_draft = str(uuid4())
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "nutrition", "keyed": True, "outcome": "preview", "draft_id": nutrition_draft},
        )
        event(
            user,
            "import_measurement.confirmed",
            "nutrition_history",
            nutrition_draft,
            old + timedelta(hours=3),
            {},
        )
        shared_attempt = str(uuid4())
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            shared_attempt,
            old,
            {"kind": "shared_program", "keyed": True, "outcome": "completed"},
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            shared_attempt,
            old + timedelta(minutes=1),
            {"kind": "shared_program", "keyed": True, "outcome": "duplicate"},
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {"kind": "shared_program", "keyed": True, "outcome": "duplicate"},
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            str(uuid4()),
            old,
            {
                "kind": "nutrition",
                "keyed": True,
                "outcome": "rejected",
                "source": "client_validation",
            },
        )
        previous_attempt = str(uuid4())
        previous_details = {"kind": "program", "keyed": True, "outcome": "rejected"}
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            previous_attempt,
            as_of - timedelta(days=7, minutes=1),
            previous_details,
        )
        event(
            user,
            "import_measurement.attempt",
            "import_attempt",
            previous_attempt,
            as_of - timedelta(days=7) + timedelta(minutes=1),
            previous_details,
        )
        db.flush()
        report = _observed_import_metrics(db, period_start=as_of - timedelta(days=7), as_of=as_of)
    assert report["mature_attempts"] == 6
    assert report["completed_attempts"] == 4
    assert report["duplicate_attempts"] == 1
    assert report["client_rejected_attempts"] == 1
    assert report["censored_attempts"] == 1
    assert report["unkeyed_attempts"] == 1
    assert report["observed_completion_percent"] == 66.7
    assert report["sample_status"] == "NOT_ENOUGH_DATA"
    assert report["coverage_complete"] is False
    assert attempt not in str(report) and draft not in str(report)


def test_program_preview_and_retry_share_attempt_without_file_content(client):
    headers = _auth(client, 990_333)
    attempt = str(uuid4())
    source = _csv_payload([_valid_row()])

    def upload():
        return client.post(
            "/api/v1/programs/imports",
            headers={**headers, "X-Import-Attempt": attempt},
            files={"file": ("private-program.csv", source, "text/csv")},
        )

    first = upload()
    assert first.status_code == 201, first.text
    assert upload().status_code == 409
    with get_session_context() as db:
        events = (
            db.query(AuditEvent)
            .filter_by(
                action="import_measurement.attempt",
                actor_user_id=_user_id(990_333),
                resource_id=attempt,
            )
            .all()
        )
        assert {event.details["outcome"] for event in events} == {"preview", "rejected"}
        assert all(event.details["keyed"] for event in events)
        assert (
            next(
                event.details["draft_id"]
                for event in events
                if event.details["outcome"] == "preview"
            )
            == first.json()["id"]
        )
        assert all("private-program" not in str(event.details) for event in events)


def test_import_window_requires_full_24_hours_and_excludes_deadline_confirmation(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "prod")
    as_of = datetime(2026, 3, 29, 1, 0)  # UTC, across a European DST transition.
    with get_session_context() as db:
        user = User(
            telegram_user_id=990_444,
            is_coach=False,
            is_admin=False,
            measurement_eligibility="real_client",
        )
        db.add(user)
        db.flush()
        draft = str(uuid4())
        attempt = str(uuid4())
        start = as_of - timedelta(hours=24)
        db.add(
            AuditEvent(
                actor_user_id=user.id,
                action="import_measurement.attempt",
                resource_type="import_attempt",
                resource_id=attempt,
                created_at=start,
                details={
                    "kind": "workout_history",
                    "keyed": True,
                    "outcome": "preview",
                    "draft_id": draft,
                },
            )
        )
        db.add(
            AuditEvent(
                actor_user_id=user.id,
                action="import_measurement.confirmed",
                resource_type="workout_history",
                resource_id=draft,
                created_at=as_of,
                details={},
            )
        )
        db.add(
            AuditEvent(
                actor_user_id=user.id,
                action="import_measurement.attempt",
                resource_type="import_attempt",
                resource_id=str(uuid4()),
                created_at=start + timedelta(microseconds=1),
                details={"kind": "program", "keyed": True, "outcome": "rejected"},
            )
        )
        db.flush()
        report = _observed_import_metrics(db, period_start=as_of - timedelta(days=7), as_of=as_of)
    assert report["mature_attempts"] == 1
    assert report["completed_attempts"] == 0
    assert report["censored_attempts"] == 1


def test_program_confirmation_records_one_content_free_fact(client):
    headers = _auth(client, 990_555)
    source, _, filename = build_program_import_template("csv")
    preview = client.post(
        "/api/v1/programs/imports", headers=headers, files={"file": (filename, source, "text/csv")}
    )
    assert preview.status_code == 201, preview.text
    draft_id = preview.json()["id"]
    for _ in range(2):
        assert (
            client.post(f"/api/v1/programs/imports/{draft_id}/confirm", headers=headers).status_code
            == 200
        )
    with get_session_context() as db:
        events = (
            db.query(AuditEvent)
            .filter_by(
                action="import_measurement.confirmed",
                resource_type="program",
                resource_id=draft_id,
                actor_user_id=_user_id(990_555),
            )
            .all()
        )
        assert len(events) == 1
        assert events[0].details == {}


def test_import_event_timestamps_ignore_postgresql_session_timezone():
    with get_session_context() as db:
        if db.get_bind().dialect.name != "postgresql":
            pytest.skip("requires PostgreSQL session timezone")
        db.execute(text("SET LOCAL TIME ZONE 'America/Los_Angeles'"))
        user = User(telegram_user_id=990_666, is_coach=False, is_admin=False)
        db.add(user)
        db.flush()
        before = datetime.now(UTC).replace(tzinfo=None)
        upload = record_import_attempt(
            db,
            actor_user_id=user.id,
            kind="program",
            attempt_id=str(uuid4()),
            keyed=True,
            outcome="rejected",
        )
        confirmation = record_import_confirmation(
            db, actor_user_id=user.id, kind="program", draft_id=str(uuid4())
        )
        db.flush()
        db.refresh(upload)
        db.refresh(confirmation)
        after = datetime.now(UTC).replace(tzinfo=None)
        assert before <= upload.created_at <= after
        assert before <= confirmation.created_at <= after


def test_client_validation_report_is_authenticated_content_free_and_deduplicable(client):
    path = "/api/v1/nutrition/imports/validation-rejection"
    attempt = str(uuid4())
    assert client.post(path, headers={"Idempotency-Key": attempt}).status_code in {401, 403}
    headers = _auth(client, 990_777)
    for _ in range(2):
        response = client.post(path, headers={**headers, "Idempotency-Key": attempt})
        assert response.status_code == 204
    with get_session_context() as db:
        events = (
            db.query(AuditEvent)
            .filter_by(
                action="import_measurement.attempt",
                actor_user_id=_user_id(990_777),
                resource_id=attempt,
            )
            .all()
        )
        assert len(events) == 2
        assert all(
            event.details
            == {
                "kind": "nutrition",
                "keyed": True,
                "outcome": "rejected",
                "source": "client_validation",
            }
            for event in events
        )
        assert len({event.resource_id for event in events}) == 1


def test_import_sample_status_uses_accounts_and_complete_weeks(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "prod")
    as_of = datetime(2026, 12, 16, 12, 0)
    with get_session_context() as db:
        for index in range(100):
            user = User(
                telegram_user_id=991_000 + index,
                is_coach=False,
                is_admin=False,
                measurement_eligibility="real_client",
            )
            db.add(user)
            db.flush()
            start = as_of - timedelta(days=8 + 7 * (index % 4))
            db.add(
                AuditEvent(
                    actor_user_id=user.id,
                    action="import_measurement.attempt",
                    resource_type="import_attempt",
                    resource_id=str(uuid4()),
                    created_at=start,
                    details={"kind": "program", "keyed": True, "outcome": "rejected"},
                )
            )
        db.flush()
        enough = _observed_import_metrics(db, period_start=as_of - timedelta(days=60), as_of=as_of)
        partial = _observed_import_metrics(db, period_start=as_of - timedelta(days=22), as_of=as_of)
    assert enough["mature_accounts"] == 100
    assert enough["completed_weekly_cohorts"] == 4
    assert enough["sample_status"] == "ENOUGH_OBSERVED_DATA"
    assert enough["coverage_complete"] is False
    assert partial["completed_weekly_cohorts"] < 4
    assert partial["sample_status"] == "NOT_ENOUGH_DATA"
