"""I3 article handoff through the actual FastAPI route, isolated test DB only.

No network request to production, no promotion of human-review status.
"""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from threading import Barrier, Event, Lock
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pydantic import HttpUrl, SecretStr
from sqlalchemy.exc import IntegrityError

from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import SessionLocal, engine
from fitminiapp_api.main import app
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.news import (
    HermesWebArticleSubmission,
    WebArticle,
    WebArticleCandidate,
    WebArticleRevision,
)
from fitminiapp_api.schemas.articles import HermesWebArticleIntakeRequest
from fitminiapp_api.services import web_articles
from fitminiapp_api.services.news_hermes import hermes_signature
from fitminiapp_api.services.web_articles import (
    ArticleCandidateSignals,
    WebArticleError,
    _i4_candidate_receipt,
    create_article_candidate,
    publish_web_article,
)

ARTICLE_FIXTURE = Path(__file__).parent / "fixtures" / "i3_plant_recovery_editorial_draft.json"
TEST_KEY_ID = "hermes-i3-tests"
TEST_SECRET = "synthetic-hermes-intake-secret-for-local-tests-only"


def _candidate_id() -> str:
    with SessionLocal() as db:
        candidate = create_article_candidate(
            db,
            source_kind="manual",
            working_title="Болезненность после тренировки: научный обзор",
            primary_topic="sports_nutrition",
            topics=["sports_nutrition", "mobility_recovery_sleep"],
            article_kind="evidence_review",
            search_intent="evidence",
            primary_query="растительные продукты и мышечная болезненность",
            secondary_queries=[],
            audience="general",
            risk_level="moderate",
            evidence_level="limited",
            signals=ArticleCandidateSignals(),
        )
        db.commit()
        return candidate.id


def _request(candidate_id: str) -> HermesWebArticleIntakeRequest:
    proposal = json.loads(ARTICLE_FIXTURE.read_text(encoding="utf-8"))
    return HermesWebArticleIntakeRequest.model_validate(
        {
            "idempotency_key": "i3-plant-editorial-test-key-001",
            "request_nonce": "i3-plant-editorial-test-nonce-001",
            "candidate_id": candidate_id,
            "research_version": "i3-reviewed-20261025",
            "article": proposal,
            "provenance": {
                "provider": "local",
                "model": "hermes-offline-test",
                "prompt_version": "i3-editorial-review-v1",
                "skill_version": "yfc-hermes-editorial-v1",
            },
        }
    )


def _headers(body: bytes, *, nonce: str) -> dict[str, str]:
    timestamp = str(int(time.time()))
    return {
        "X-Hermes-Key-Id": TEST_KEY_ID,
        "X-Hermes-Timestamp": timestamp,
        "X-Hermes-Nonce": nonce,
        "X-Hermes-Signature": hermes_signature(
            TEST_SECRET, timestamp=timestamp, nonce=nonce, body=body
        ),
    }


def test_real_route_accepts_i3_draft_but_never_publishes(client, monkeypatch) -> None:
    """Exercise HMAC -> Pydantic -> DB -> review blockers -> replay -> public route."""
    monkeypatch.setattr(settings, "hermes_intake_enabled", True)
    monkeypatch.setattr(settings, "hermes_intake_key_id", TEST_KEY_ID)
    monkeypatch.setattr(settings, "hermes_intake_shared_secret", SecretStr(TEST_SECRET))

    payload = _request(_candidate_id())
    body = payload.model_dump_json().encode("utf-8")
    headers = _headers(body, nonce=payload.request_nonce)

    rejected = client.post(
        "/api/v1/hermes/articles/intake",
        content=body,
        headers={**headers, "X-Hermes-Signature": "0" * 64},
    )
    assert rejected.status_code == 403

    first = client.post("/api/v1/hermes/articles/intake", content=body, headers=headers)
    assert first.status_code == 200, first.text
    result = first.json()
    assert result["status"] == "accepted"
    assert result["article_status"] == "draft"
    assert "claim_source_matrix_not_fully_verified" in result["review_blockers"]
    assert "domain_reviewer_required" in result["review_blockers"]

    second = client.post("/api/v1/hermes/articles/intake", content=body, headers=headers)
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "duplicate"
    assert second.json()["article_id"] == result["article_id"]

    with SessionLocal() as db:
        article = db.get(WebArticle, result["article_id"])
        assert article is not None
        assert article.status == "draft"
        with pytest.raises(WebArticleError, match="article_not_approved"):
            publish_web_article(db, article, actor_ref="synthetic-test")
        article.status = "approved"
        with pytest.raises(WebArticleError, match="claim_source_review_incomplete"):
            publish_web_article(db, article, actor_ref="synthetic-test")

    slug = payload.article.slug
    public = client.get(f"/api/v1/public/articles/{slug}")
    assert public.status_code == 404


def _i4_signed_request():
    req = _request("0" * 32)
    cid, ref = _i4_candidate_receipt(req.article)
    return req.model_copy(
        update={
            "candidate_id": cid,
            "research_version": "i4-reviewed-v1",
            "idempotency_key": "i4-auto-test-unique-idempotency-20261026",
            "request_nonce": "i4-auto-test-unique-nonce-20261026",
        }
    ), ref


def _i4_auth(monkeypatch):
    monkeypatch.setattr(settings, "hermes_intake_enabled", True)
    monkeypatch.setattr(settings, "hermes_intake_key_id", TEST_KEY_ID)
    monkeypatch.setattr(settings, "hermes_intake_shared_secret", SecretStr(TEST_SECRET))


def _i4_post(client, req):
    body = req.model_dump_json().encode("utf-8")
    return client.post(
        "/api/v1/hermes/articles/intake",
        content=body,
        headers=_headers(body, nonce=req.request_nonce),
    )


def test_i4_signed_new_candidate_provisioning_and_no_publication(client, monkeypatch):
    _i4_auth(monkeypatch)
    req, ref = _i4_signed_request()
    body = req.model_dump_json().encode("utf-8")
    headers = _headers(body, nonce=req.request_nonce)
    invalid = client.post(
        "/api/v1/hermes/articles/intake",
        content=body,
        headers={**headers, "X-Hermes-Signature": "0" * 64},
    )
    assert invalid.status_code == 403
    with SessionLocal() as db:
        assert db.get(WebArticleCandidate, req.candidate_id) is None
    first = _i4_post(client, req)
    assert first.status_code == 200, first.text
    answer = first.json()
    assert answer["status"] == "accepted"
    assert answer["article_status"] == "draft"
    with SessionLocal() as db:
        candidate = db.get(WebArticleCandidate, req.candidate_id)
        article = db.get(WebArticle, answer["article_id"])
        assert candidate is not None and article is not None
        assert candidate.source_ref == ref
        assert candidate.source_kind == "news_handoff"
        assert candidate.status == article.status == "draft"
        assert all(row["review_status"] == "pending" for row in article.claim_source_matrix)
    second = _i4_post(client, req)
    assert second.status_code == 200 and second.json()["status"] == "duplicate"
    assert second.json()["article_id"] == answer["article_id"]
    assert client.get(f"/api/v1/public/articles/{req.article.slug}").status_code == 404


def test_i4_reject_unknown_candidate_forged_claim_and_unsafe_source(client, monkeypatch):
    _i4_auth(monkeypatch)
    req, _ = _i4_signed_request()
    bad = req.model_copy(update={"candidate_id": "f" * 32})
    res = _i4_post(client, bad)
    assert res.status_code == 422 and res.json()["detail"] == "candidate_missing"
    proposal = req.article.model_copy(deep=True)
    proposal.claim_source_matrix[0].review_status = "verified"
    forged = req.model_copy(update={"candidate_id": _candidate_id(), "article": proposal})
    res = _i4_post(client, forged)
    assert res.status_code == 422
    assert res.json()["detail"] == "hermes_review_attestation_forbidden"
    untrusted = req.article.model_copy(deep=True)
    untrusted.sources[0].url = HttpUrl("https://untrusted.invalid/article")
    bad = req.model_copy(update={"candidate_id": "e" * 32, "article": untrusted})
    res = _i4_post(client, bad)
    assert res.status_code == 422
    assert res.json()["detail"] == "hermes_source_untrusted"
    with SessionLocal() as db:
        assert db.get(WebArticleCandidate, req.candidate_id) is None


def test_i4_signed_replay_with_new_nonce_cannot_overwrite_slug(client, monkeypatch):
    _i4_auth(monkeypatch)
    req, _ = _i4_signed_request()
    original = _i4_post(client, req)
    assert original.status_code == 200, original.text
    second = req.model_copy(
        update={
            "idempotency_key": "i4-second-idempotency-key-20261026",
            "request_nonce": "i4-second-nonce-for-same-slug-20261026",
        }
    )
    denied = _i4_post(client, second)
    assert denied.status_code == 409 and denied.json()["detail"] == "slug_conflict"
    with SessionLocal() as db:
        original_article = db.get(WebArticle, original.json()["article_id"])
        assert original_article is not None
        assert original_article.status == "draft"
        assert original_article.content_version == 1


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="requires PostgreSQL concurrency")
@pytest.mark.parametrize("preexisting_candidate", [False, True])
@pytest.mark.parametrize(
    ("case", "conflict"),
    [
        ("identical", None),
        ("different_payload", "idempotency_conflict"),
        ("same_nonce", "replay_detected"),
        ("same_slug", "slug_conflict"),
        ("same_key_different_article", "idempotency_conflict"),
        ("same_nonce_different_article", "replay_detected"),
    ],
)
def test_i4_concurrent_signed_intake_preserves_idempotency(
    client, monkeypatch, preexisting_candidate, case, conflict
):
    _i4_auth(monkeypatch)
    first, _ = _i4_signed_request()
    if preexisting_candidate:
        first = first.model_copy(update={"candidate_id": _candidate_id()})
    updates = {
        "identical": {},
        "different_payload": {"research_version": "concurrent-other-version"},
        "same_nonce": {"idempotency_key": "concurrent-other-idempotency-key"},
        "same_slug": {
            "idempotency_key": "concurrent-other-idempotency-key",
            "request_nonce": "concurrent-other-request-nonce",
        },
        "same_key_different_article": {},
        "same_nonce_different_article": {
            "idempotency_key": "concurrent-other-idempotency-key",
        },
    }
    if case.endswith("different_article"):
        proposal = first.article.model_copy(update={"slug": first.article.slug + "-other"})
        candidate_id, _ = _i4_candidate_receipt(proposal)
        if preexisting_candidate:
            candidate_id = _candidate_id()
        updates[case].update({"article": proposal, "candidate_id": candidate_id})
    second = first.model_copy(update=updates[case])
    barrier = Barrier(2, timeout=15)
    lock = Lock()
    calls = 0
    original = web_articles._find_existing_submission

    def synchronized_lookup(*args, **kwargs):
        nonlocal calls
        result = original(*args, **kwargs)
        with lock:
            calls += 1
            synchronize = calls <= 2
        if synchronize:
            barrier.wait()
        return result

    monkeypatch.setattr(web_articles, "_find_existing_submission", synchronized_lookup)
    http = TestClient(app, raise_server_exceptions=False)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda request: _i4_post(http, request), [first, second]))
    finally:
        http.close()

    accepted = [response for response in responses if response.status_code == 200]
    if conflict is None:
        assert len(accepted) == 2, [(r.status_code, r.text) for r in responses]
        assert {response.json()["status"] for response in accepted} == {"accepted", "duplicate"}
        assert len({response.json()["article_id"] for response in accepted}) == 1
        assert len({response.json()["submission_id"] for response in accepted}) == 1
    else:
        assert len(accepted) == 1, [(r.status_code, r.text) for r in responses]
        rejected = next(response for response in responses if response.status_code != 200)
        assert rejected.status_code == 409, rejected.text
        assert rejected.json()["detail"] == conflict
    with SessionLocal() as db:
        articles = db.query(WebArticle).all()
        assert len(articles) == 1
        article = articles[0]
        assert article.status == "draft" and article.content_version == 1
        assert all(row["review_status"] == "pending" for row in article.claim_source_matrix)
        if not preexisting_candidate or not case.endswith("different_article"):
            assert db.query(WebArticleCandidate).count() == 1
        assert db.query(WebArticleRevision).filter_by(article_id=article.id).count() == 1
        assert db.query(HermesWebArticleSubmission).filter_by(article_id=article.id).count() == 1
        assert (
            db.query(AuditEvent)
            .filter_by(resource_id=article.id, action="web_article.hermes_intake_accepted")
            .count()
            == 1
        )
    assert client.get(f"/api/v1/public/articles/{article.slug}").status_code == 404


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="requires PostgreSQL concurrency")
@pytest.mark.parametrize("case", ["new_candidate", "existing_candidate", "article_update"])
def test_i4_delayed_duplicate_rechecks_committed_receipt(client, monkeypatch, case):
    _i4_auth(monkeypatch)
    request, _ = _i4_signed_request()
    if case == "existing_candidate":
        request = request.model_copy(update={"candidate_id": _candidate_id()})
    if case == "article_update":
        initial = _i4_post(client, request)
        assert initial.status_code == 200, initial.text
        with SessionLocal() as db:
            article = db.get(WebArticle, initial.json()["article_id"])
            article.status = "update_required"
            db.commit()
        request = request.model_copy(
            update={
                "idempotency_key": "delayed-update-idempotency-key",
                "request_nonce": "delayed-update-request-nonce",
            }
        )

    lookup_done = Event()
    release_loser = Event()
    lookup_lock = Lock()
    delayed = False
    original = web_articles._find_existing_submission

    def delay_after_lookup(*args, **kwargs):
        nonlocal delayed
        result = original(*args, **kwargs)
        with lookup_lock:
            wait_here = not delayed
            delayed = True
        if wait_here:
            assert result is None
            lookup_done.set()
            if not release_loser.wait(15):
                raise TimeoutError("winning request did not complete")
        return result

    monkeypatch.setattr(web_articles, "_find_existing_submission", delay_after_lookup)
    http = TestClient(app, raise_server_exceptions=False)

    def delayed_request():
        return _i4_post(http, request)

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(delayed_request)
            try:
                assert lookup_done.wait(15), "delayed request did not reach receipt lookup"
                winner = _i4_post(http, request)
            finally:
                release_loser.set()
            loser = pending.result(timeout=15)
    finally:
        http.close()
    assert winner.status_code == 200 and winner.json()["status"] == "accepted", winner.text
    assert loser.status_code == 200 and loser.json()["status"] == "duplicate", loser.text
    assert loser.json()["submission_id"] == winner.json()["submission_id"]
    assert loser.json()["article_id"] == winner.json()["article_id"]
    with SessionLocal() as db:
        article = db.get(WebArticle, winner.json()["article_id"])
        expected_version = 2 if case == "article_update" else 1
        assert article.status == "draft" and article.content_version == expected_version
        assert (
            db.query(WebArticleRevision).filter_by(article_id=article.id).count()
            == expected_version
        )
        assert (
            db.query(HermesWebArticleSubmission).filter_by(article_id=article.id).count()
            == expected_version
        )
    assert client.get(f"/api/v1/public/articles/{request.article.slug}").status_code == 404


@pytest.mark.parametrize(
    ("sqlstate", "constraint", "expected_attempts"),
    [
        ("23503", "web_article_candidates_pkey", 1),
        ("23505", "unrelated_unique_constraint", 1),
        ("23505", "web_article_candidates_pkey", 2),
    ],
)
@pytest.mark.parametrize("failure_at_commit", [False, True])
def test_i4_retry_is_limited_to_expected_unique_conflicts(
    monkeypatch, sqlstate, constraint, expected_attempts, failure_at_commit
):
    request, _ = _i4_signed_request()
    attempts = []

    @contextmanager
    def transaction():
        attempts.append("started")
        yield object()
        if failure_at_commit:
            raise IntegrityError(None, None, original)

    class SyntheticDatabaseError(Exception):
        pass

    original = SyntheticDatabaseError("synthetic database error")
    original.sqlstate = sqlstate
    original.diag = SimpleNamespace(constraint_name=constraint)

    def fail(*args, **kwargs):
        if not failure_at_commit:
            raise IntegrityError(None, None, original)
        return object()

    monkeypatch.setattr(web_articles, "get_session_context", transaction)
    monkeypatch.setattr(web_articles, "accept_hermes_article_submission", fail)
    with pytest.raises(IntegrityError):
        web_articles.accept_hermes_article_submission_transactionally(request, payload_hash="x")
    assert len(attempts) == expected_attempts
