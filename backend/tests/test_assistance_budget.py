"""No provider traffic. Concurrency checks require the project's isolated PostgreSQL."""

import asyncio
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from fitminiapp_api.ai_coach.assistance import Assistance, Feature, Manual
from fitminiapp_api.ai_coach.contracts import NormalizedProviderError, ProviderErrorCode
from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import SessionLocal, engine
from fitminiapp_api.models.ai_coach import AiCoachQuotaReservation as Attempt
from fitminiapp_api.models.user import User


@pytest.fixture
def pilot(monkeypatch):
    for name, value in {
        "ai_coach_enabled": True,
        "ai_coach_provider": "groq",
        "ai_coach_cost_class": "free",
        "ai_coach_data_policy": "verified_generic_only",
        "ai_coach_kill_switch": False,
        "ai_coach_structured_output": True,
        "assistance_features": ",".join(Feature),
        "ai_coach_global_request_limit": 100,
        "ai_coach_per_user_request_limit": 20,
    }.items():
        monkeypatch.setattr(settings, name, value)
    with SessionLocal.begin() as db:
        users = [User(is_coach=i == 1, is_active=i != 5) for i in range(7)]
        db.add_all(users)
        db.flush()
        ids = [u.id for u in users]
    monkeypatch.setattr(settings, "ai_coach_internal_user_ids", ",".join(map(str, ids[:-1])))
    return ids


async def ok(budget):
    assert budget.timeout_seconds <= 10
    assert budget.max_output_tokens <= 500
    return "preview"


async def invoke(actor, feature=Feature.SETS, operation=ok, gate=None, **changes):
    args = {
        "actor_id": actor,
        "feature": feature,
        "operation": operation,
        "input_tokens": 650,
        "input_chars": 120,
        "request_id": uuid4(),
    }
    args.update(changes)
    return await (gate or Assistance()).run(**args)


def call(*args, **kwargs):
    return asyncio.run(invoke(*args, **kwargs))


pg = pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Requires PostgreSQL row locks")


def test_disabled_and_invalid_do_not_charge(pilot, monkeypatch):
    actor = pilot[0]
    for args in (
        {"input_chars": 601},
        {"input_tokens": 1001},
        {"input_chars": 0},
        {"request_id": "unsafe"},
    ):
        assert call(actor, **args) == Manual.INVALID
    for name, value in (
        ("assistance_features", "food"),
        ("ai_coach_enabled", False),
        ("ai_coach_kill_switch", True),
        ("ai_coach_cost_class", "paid"),
        ("ai_coach_data_policy", "unknown"),
        ("ai_coach_structured_output", False),
    ):
        with monkeypatch.context() as patch:
            patch.setattr(settings, name, value)
            assert call(actor) == Manual.OFF
    with SessionLocal() as db:
        assert db.scalar(select(Attempt)) is None


@pg
def test_replay_actor_and_role_limits(pilot):
    athlete, coach = pilot[:2]
    for actor in pilot[-2:]:
        assert call(actor) == Manual.DENIED
    now = datetime(2026, 1, 1)
    gate = Assistance(clock=lambda: now)
    key = uuid4()
    assert call(athlete, gate=gate, request_id=key) == "preview"
    assert call(athlete, gate=Assistance(clock=lambda: now), request_id=key) == Manual.DUPLICATE
    assert call(athlete, gate=gate) == "preview"
    assert call(athlete, gate=gate) == Manual.LIMIT
    assert call(athlete, Feature.FOOD, gate=gate) == "preview"
    assert call(athlete, Feature.EXPLAIN, gate=gate) == Manual.LIMIT
    for f in [Feature.SETS, Feature.FOOD, Feature.EXPLAIN] * 2:
        now += timedelta(minutes=2)
        assert call(coach, f, gate=gate) == "preview"
    assert call(coach, Feature.REPORT, gate=gate) == Manual.LIMIT
    now += timedelta(days=1)
    assert call(athlete, gate=gate) == "preview"


@pg
def test_simultaneous_workers_and_cancellation(pilot):
    async def scenario():
        started = asyncio.Event()

        async def hold(budget):
            started.set()
            await asyncio.sleep(30)

        task = asyncio.create_task(invoke(pilot[0], operation=hold))
        await asyncio.wait_for(started.wait(), 5)
        assert await invoke(pilot[0]) == Manual.BUSY
        started.clear()
        second = asyncio.create_task(invoke(pilot[1], operation=hold))
        await asyncio.wait_for(started.wait(), 5)
        assert await invoke(pilot[2]) == Manual.BUSY
        for t in (task, second):
            t.cancel()
            with pytest.raises(asyncio.CancelledError):
                await t
        assert await invoke(pilot[0]) == "preview"

    asyncio.run(scenario())
    with SessionLocal() as db:
        assert len(db.scalars(select(Attempt).where(Attempt.finalized_at.is_not(None))).all()) == 3


@pg
def test_global_budget_race(pilot, monkeypatch):
    monkeypatch.setattr(settings, "ai_coach_global_request_limit", 1)

    async def scenario():
        return await asyncio.gather(*(invoke(actor) for actor in pilot[:5]))

    results = asyncio.run(scenario())
    assert results.count("preview") == 1
    assert results.count(Manual.LIMIT) == 4


@pg
def test_errors_spend_attempt_and_cooldown_survives_restart(pilot, caplog):
    now = datetime(2026, 1, 1)

    async def bad(budget):
        raise ValueError("private synthetic input")

    async def throttled(budget):
        raise NormalizedProviderError(
            code=ProviderErrorCode.RATE_LIMITED, http_status=429, retry_after_seconds=90
        )

    def attempt(actor, operation):
        return call(actor, operation=operation, gate=Assistance(clock=lambda: now))

    assert attempt(pilot[0], bad) == Manual.UNAVAILABLE
    assert attempt(pilot[0], throttled) == Manual.UNAVAILABLE
    now += timedelta(seconds=61)
    assert attempt(pilot[1], ok) == Manual.LIMIT
    now += timedelta(seconds=30)
    assert attempt(pilot[1], ok) == "preview"
    assert attempt(pilot[0], ok) == Manual.LIMIT
    assert "private synthetic input" not in caplog.text
    from fitminiapp_api.services.assistance_counts import observations

    with SessionLocal() as db:
        assert observations(db) == {"error": 2, "quota": 2, "provider_limit": 1, "success": 1}


@pg
def test_minute_and_timeout(pilot, monkeypatch):
    monkeypatch.setattr(settings, "ai_coach_timeout_seconds", 0.02)

    async def slow(budget):
        await asyncio.sleep(1)

    assert call(pilot[0], operation=slow) == Manual.UNAVAILABLE
    for actor in pilot[1:4]:
        assert call(actor) == "preview"
    assert call(pilot[4]) == Manual.LIMIT


@pg
def test_existing_quota_reloads_shared_window_after_another_worker_charges(pilot):
    from fitminiapp_api.models.ai_coach import AiCoachQuotaWindow

    assert call(pilot[0]) == "preview"
    with SessionLocal() as db:
        cached = db.scalars(
            select(AiCoachQuotaWindow).where(AiCoachQuotaWindow.subject_key == "ai_coach")
        ).one()
        assert cached.used_count == 1
        assert call(pilot[1]) == "preview"
        locked = Assistance._lock_windows(db, cached.id)[cached.id]
        assert locked.used_count == 2


@pg
def test_crash_and_daily_limit(pilot):
    from fitminiapp_api.models.ai_coach import AiCoachQuotaWindow

    now = datetime(2026, 1, 1)
    gate = Assistance(clock=lambda: now)
    assert gate._admit(pilot[0], Feature.SETS, "v24:sets:crashed") is None
    assert call(pilot[0], gate=gate) == Manual.BUSY
    now += timedelta(seconds=31)
    assert call(pilot[0], gate=gate) == "preview"
    assert call(pilot[0], gate=gate) == Manual.LIMIT
    with SessionLocal.begin() as db:
        service = db.scalars(
            select(AiCoachQuotaWindow).where(AiCoachQuotaWindow.subject_key == "ai_coach")
        ).one()
        window = db.scalars(
            select(AiCoachQuotaWindow).where(AiCoachQuotaWindow.subject_key == f"v24:{pilot[0]}")
        ).one()
        for i in range(78):
            db.add(
                Attempt(
                    request_key=f"v24:food:seed:{i}",
                    user_id=pilot[0],
                    user_window_id=window.id,
                    service_window_id=service.id,
                    status="consumed",
                    created_at=now - timedelta(hours=2),
                    expires_at=now,
                    finalized_at=now,
                )
            )
    assert call(pilot[1], gate=gate) == Manual.LIMIT


@pg
def test_busy_quota_window_does_not_dispatch(pilot):
    from fitminiapp_api.models.ai_coach import AiCoachQuotaWindow

    assert call(pilot[0]) == "preview"
    with SessionLocal.begin() as db:
        db.scalars(
            select(AiCoachQuotaWindow)
            .where(AiCoachQuotaWindow.subject_key == "ai_coach")
            .with_for_update()
        ).one()
        assert call(pilot[1]) == Manual.UNAVAILABLE
    assert call(pilot[1]) == "preview"


@pg
def test_single_dispatch_for_simultaneous_replays(pilot):
    key = uuid4()

    async def scenario():
        return await asyncio.gather(*(invoke(pilot[0], request_id=key) for _ in range(4)))

    results = asyncio.run(scenario())
    assert results.count("preview") == 1
    assert results.count(Manual.DUPLICATE) == 3
    assert call(pilot[1], request_id=key) == "preview"


def test_activity_uses_only_recent_admissions_and_no_identifiers(pilot, monkeypatch):
    from fitminiapp_api.services import admin_operations

    now = datetime(2026, 12, 26, 12)
    monkeypatch.setattr(admin_operations, "now_msk_naive", lambda: now)
    assert call(pilot[0], gate=Assistance(clock=lambda: now - timedelta(seconds=2))) == "preview"
    with SessionLocal.begin() as db:
        attempt = db.scalars(select(Attempt).where(Attempt.user_id == pilot[0])).one()
        attempt.finalized_at = now - timedelta(milliseconds=700)
        db.flush()
        assert admin_operations.assistance_activity(db) == {
            "attempts": 1,
            "finalized": 1,
            "mean_ms": 1300,
            "p95_ms": 1300,
        }
        attempt.request_key = "unrelated"
        db.flush()
        assert admin_operations.assistance_activity(db)["attempts"] == 0
        attempt.request_key = "v24:old"
        attempt.created_at = now - timedelta(days=1)
        db.flush()
        assert admin_operations.assistance_activity(db)["attempts"] == 0
