"""Admission for contextual assistance. No network adapter or application route is enabled."""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from enum import StrEnum
from typing import TypeVar
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError

from fitminiapp_api.ai_coach.contracts import NormalizedProviderError
from fitminiapp_api.ai_coach.quota import (
    CONSUMED_STATUS,
    SERVICE_QUOTA_KIND,
    SERVICE_SUBJECT_KEY,
    USER_QUOTA_KIND,
    PersistentAiCoachQuota,
)
from fitminiapp_api.core.config import settings
from fitminiapp_api.db.session import SessionLocal
from fitminiapp_api.models.ai_coach import AiCoachQuotaReservation as Attempt
from fitminiapp_api.models.user import User
from fitminiapp_api.services.assistance_counts import record_count


class Feature(StrEnum):
    SETS = "sets"
    FOOD = "food"
    REPORT = "report"
    EXPLAIN = "explain"
    PROGRAM = "program"


class Manual(StrEnum):
    OFF = "off"
    INVALID = "invalid"
    DENIED = "denied"
    LIMIT = "limit"
    BUSY = "busy"
    DUPLICATE = "duplicate"
    UNAVAILABLE = "unavailable"


@dataclass(frozen=True)
class Budget:
    max_output_tokens: int = 500
    timeout_seconds: float = 10


T = TypeVar("T")


class Assistance(PersistentAiCoachQuota):
    """Server-only boundary. Caller supplies an authorized operation, never user callbacks.

    Use a fresh transaction per admission. Never hold a connection during inference.
    A consumed row charges the attempt even on failure. Its expiry bounds the active
    slot if a process disappears before finalization. No prompt or result is persisted.
    """

    @staticmethod
    def _enabled(feature: Feature) -> bool:
        return (
            settings.ai_coach_enabled
            and not settings.ai_coach_kill_switch
            and settings.ai_coach_provider == "groq"
            and settings.ai_coach_cost_class == "free"
            and settings.ai_coach_cost_policy == "free_only"
            and settings.ai_coach_data_policy == "verified_generic_only"
            and settings.ai_coach_structured_output
            and isinstance(feature, Feature)
            and feature.value in settings.assistance_features.split(",")
        )

    def _admit(self, actor_id: int, feature: Feature, key: str) -> Manual | None:
        with SessionLocal.begin() as db:
            if db.get_bind().dialect.name != "postgresql":
                return Manual.UNAVAILABLE
            db.execute(text("SET LOCAL lock_timeout = '750ms'"))
            now = self._clock()
            service = self._ensure_window(
                db,
                quota_kind=SERVICE_QUOTA_KIND,
                subject_key=SERVICE_SUBJECT_KEY,
                user_id=None,
                now=now,
                limit_value=settings.ai_coach_global_request_limit,
            )
            # Serialize attempts across workers. Refresh the identity map after waiting.
            service = self._lock_windows(db, service.id)[service.id]
            service.limit_value = settings.ai_coach_global_request_limit
            now = self._clock()
            actor = db.execute(
                select(User.is_coach).where(User.id == actor_id, User.is_active.is_(True))
            ).scalar_one_or_none()
            if actor is None or actor_id not in settings.ai_coach_internal_user_id_set:
                return Manual.DENIED
            if not self._enabled(feature):
                return Manual.OFF
            self._refresh_window(db, service, now=now)
            if not self._snapshot(db, service, now=now).can_send:
                return Manual.LIMIT
            cooldown = self._ensure_window(
                db,
                quota_kind=SERVICE_QUOTA_KIND,
                subject_key="v24:cooldown",
                user_id=None,
                now=now,
                limit_value=1,
            )
            if cooldown.used_count and cooldown.reset_at > now:
                return Manual.LIMIT
            if db.scalar(select(Attempt.id).where(Attempt.request_key == key)) is not None:
                return Manual.DUPLICATE
            rows = db.execute(
                select(
                    Attempt.user_id,
                    Attempt.request_key,
                    Attempt.created_at,
                    Attempt.expires_at,
                    Attempt.finalized_at,
                )
                .where(
                    Attempt.service_window_id == service.id,
                    Attempt.status == CONSUMED_STATUS,
                    Attempt.request_key.startswith("v24:"),
                    Attempt.created_at > now - timedelta(days=1),
                )
                .limit(80)
            ).all()
            active = [r for r in rows if r.finalized_at is None and r.expires_at > now]
            if len(active) >= 2 or any(r.user_id == actor_id for r in active):
                return Manual.BUSY
            mine = [r for r in rows if r.user_id == actor_id]
            if (
                len(rows) >= 80
                or sum(r.created_at > now - timedelta(minutes=1) for r in rows) >= 4
                or len(mine) >= min(6 if actor else 3, settings.ai_coach_per_user_request_limit)
                or sum(r.request_key.startswith(f"v24:{feature.value}:") for r in mine) >= 2
            ):
                return Manual.LIMIT
            window = self._ensure_window(
                db,
                quota_kind=USER_QUOTA_KIND,
                subject_key=f"v24:{actor_id}",
                user_id=actor_id,
                now=now,
                limit_value=6 if actor else 3,
            )
            window.limit_value = 6 if actor else 3
            self._refresh_window(db, window, now=now)
            for item in (service, window):
                item.used_count += 1
                item.updated_at = now
            db.add(
                Attempt(
                    request_key=key,
                    user_id=actor_id,
                    user_window_id=window.id,
                    service_window_id=service.id,
                    status=CONSUMED_STATUS,
                    created_at=now,
                    expires_at=now + timedelta(seconds=30),
                )
            )
        return None

    def _finish(self, key: str, backoff: int) -> None:
        with SessionLocal.begin() as db:
            db.execute(text("SET LOCAL lock_timeout = '750ms'"))
            now = self._clock()
            if backoff:
                cooldown = self._ensure_window(
                    db,
                    quota_kind=SERVICE_QUOTA_KIND,
                    subject_key="v24:cooldown",
                    user_id=None,
                    now=now,
                    limit_value=1,
                )
                db.refresh(cooldown, with_for_update=True)
                until = now + timedelta(seconds=backoff)
                cooldown.reset_at = max(cooldown.reset_at, until) if cooldown.used_count else until
                cooldown.used_count = 1
            row = db.scalar(select(Attempt).where(Attempt.request_key == key))
            if row is not None:
                row.finalized_at = now

    async def run(
        self,
        *,
        actor_id: int,
        feature: Feature,
        request_id: UUID,
        input_chars: int,
        input_tokens: int,
        operation: Callable[[Budget], Awaitable[T]],
    ) -> T | Manual:
        """Counts are computed by trusted server code over the full serialized input."""
        if not self._enabled(feature):
            return Manual.OFF
        if (
            type(actor_id) is not int
            or actor_id <= 0
            or type(input_chars) is not int
            or type(input_tokens) is not int
            or not isinstance(request_id, UUID)
            or not 1 <= input_chars <= 600
            or not 1 <= input_tokens <= 1000
        ):
            return Manual.INVALID
        key = f"v24:{feature.value}:{actor_id}:{request_id.hex}"
        budget = Budget(
            min(500, settings.ai_coach_max_output_tokens),
            min(10, settings.ai_coach_timeout_seconds),
        )
        try:
            denied = await asyncio.to_thread(self._admit, actor_id, feature, key)
            if denied is not None:
                if denied == Manual.LIMIT:
                    await asyncio.to_thread(record_count, "quota")
                return denied
            backoff = 0
            try:
                if not self._enabled(feature):
                    return Manual.OFF
                async with asyncio.timeout(budget.timeout_seconds):
                    result = await operation(budget)
                await asyncio.to_thread(record_count, "success")
                tokens = getattr(getattr(result, "usage", None), "total_tokens", None)
                if type(tokens) is int and 0 <= tokens <= 1500:
                    await asyncio.to_thread(record_count, "tokens", tokens)
                return result
            except NormalizedProviderError as exc:
                await asyncio.to_thread(record_count, "error")
                if exc.http_status == 429:
                    await asyncio.to_thread(record_count, "provider_limit")
                    backoff = max(1, min(86400, exc.retry_after_seconds or 60))
                return Manual.UNAVAILABLE
            except TimeoutError, ValueError, OSError:
                await asyncio.to_thread(record_count, "error")
                return Manual.UNAVAILABLE
            finally:
                await asyncio.to_thread(self._finish, key, backoff)
        except SQLAlchemyError, ValueError:
            return Manual.UNAVAILABLE
