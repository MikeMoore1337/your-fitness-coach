"""Day-one observed scenarios. Never infer a declared goal from later outcomes."""

from collections import defaultdict
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session, aliased

from fitminiapp_api.core.config import settings
from fitminiapp_api.core.timezone import DEFAULT_TIMEZONE, local_naive_to_utc_naive
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback
from fitminiapp_api.models.food_diary import FoodDiaryEntry
from fitminiapp_api.models.lifecycle_milestone import LifecycleMilestone
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.schemas.admin import ScenarioRepeat


def summarize(
    accounts: dict[int, tuple[datetime, ZoneInfo]],
    signals: dict[int, list[tuple[str, datetime]]],
    outcomes: dict[int, list[tuple[str, datetime]]],
    now: datetime,
    cutoff: datetime,
) -> dict[str, ScenarioRepeat]:
    result = {key: ScenarioRepeat() for key in ("training", "nutrition", "coach", "unknown")}
    for uid, (start, zone) in accounts.items():

        def day(at: datetime, zone: ZoneInfo = zone) -> int:
            return at.replace(tzinfo=UTC).astimezone(zone).date().toordinal()

        first = day(start)
        if start < cutoff:
            result["unknown"].history_missing += 1
            continue
        choices = {k for k, t in signals.get(uid, []) if start <= t <= now and day(t) == first}
        key = next(iter(choices)) if len(choices) == 1 else "unknown"
        row = result[key]
        row.accounts += 1
        if day(now) - first < 14:
            row.immature += 1
            continue
        weeks: tuple[set[str], set[str]] = (set(), set())
        for kind, at in outcomes.get(uid, []):
            offset = day(at) - first
            if start <= at <= now and 0 <= offset < 14 and key in ("unknown", kind):
                weeks[offset // 7].add(kind)
        row.denominator += int(bool(weeks[0]))
        row.numerator += int(bool(weeks[0] & weeks[1]))
    for row in result.values():
        if row.denominator:
            row.rate_percent = 100 * row.numerator / row.denominator
    return result


def observed_repeat(
    db: Session,
    accounts: dict[int, tuple[datetime, ZoneInfo]],
    rows: list[LifecycleMilestone],
    since_msk: datetime,
    until_msk: datetime,
    now: datetime,
    cutoff: datetime,
) -> dict[str, ScenarioRepeat]:
    signals: dict[int, list[tuple[str, datetime]]] = defaultdict(list)
    outcomes: dict[int, list[tuple[str, datetime]]] = defaultdict(list)
    if settings.app_env != "prod":
        return {}
    completed: dict[tuple[int, int], datetime] = {}
    for row in rows:
        if row.milestone_type == "program_activated" and row.program_id is not None:
            signals[row.user_id].append(("training", row.occurred_at))
        if row.milestone_type == "workout_completed" and row.workout_id is not None:
            key = row.user_id, row.workout_id
            completed[key] = min(row.occurred_at, completed.get(key, row.occurred_at))
    for (uid, _), at in completed.items():
        outcomes[uid].append(("training", at))

    if accounts:
        for uid, created in db.query(FoodDiaryEntry.user_id, FoodDiaryEntry.created_at).filter(
            FoodDiaryEntry.user_id.in_(accounts.keys()),
            FoodDiaryEntry.created_at.between(since_msk, until_msk),
        ):
            action = ("nutrition", local_naive_to_utc_naive(created, DEFAULT_TIMEZONE))
            signals[uid].append(action)
            outcomes[uid].append(action)

    coach = aliased(User)
    client = aliased(User)
    links = (
        db.query(CoachClient)
        .join(coach, coach.id == CoachClient.coach_user_id)
        .join(client, client.id == CoachClient.client_user_id)
        .filter(
            coach.created_at.between(since_msk, until_msk),
            coach.is_coach.is_(True),
            client.is_coach.is_(False),
            CoachClient.status == "active",
            CoachClient.ended_at.is_(None),
            CoachClient.operational_status == "active",
            CoachClient.accepted_at.isnot(None),
            CoachClient.accepted_at <= until_msk,
        )
    )
    for person in (coach, client):
        links = links.filter(
            person.measurement_eligibility == "real_client",
            person.is_active.is_(True),
            person.is_admin.is_(False),
            person.telegram_user_id.is_(None)
            | person.telegram_user_id.notin_(settings.admin_telegram_id_set),
        )
    for uid, accepted, sent, check_id in (
        links.outerjoin(
            ClientCheckInFeedback,
            (ClientCheckInFeedback.relationship_id == CoachClient.id)
            & (
                ClientCheckInFeedback.response.isnot(None)
                | ClientCheckInFeedback.task_title.isnot(None)
            ),
        )
        .outerjoin(
            WeeklyCheckIn,
            (WeeklyCheckIn.id == ClientCheckInFeedback.check_in_id)
            & (WeeklyCheckIn.user_id == client.id)
            & (WeeklyCheckIn.status == "completed"),
        )
        .with_entities(
            coach.id, CoachClient.accepted_at, ClientCheckInFeedback.created_at, WeeklyCheckIn.id
        )
    ):
        since = local_naive_to_utc_naive(accepted, DEFAULT_TIMEZONE)
        signals[uid].append(("coach", since))
        if check_id is not None and sent is not None and sent >= since:
            outcomes[uid].append(("coach", sent))
    return summarize(accounts, signals, outcomes, now, cutoff)
