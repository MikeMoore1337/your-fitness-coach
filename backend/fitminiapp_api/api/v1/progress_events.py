from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.user import User
from fitminiapp_api.services.period_bounds import PeriodBoundsError
from fitminiapp_api.services.progress_comparison import build_comparison
from fitminiapp_api.services.progress_insights import Insight, explain
from fitminiapp_api.services.progress_timeline import ProgressEvent, Source, timeline

router = APIRouter()


@router.get("/progress/events")
def progress_events(
    date_from: date,
    date_to: date,
    source: Source | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> list[ProgressEvent]:
    try:
        return timeline(db, current_user, date_from, date_to, source)
    except PeriodBoundsError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/progress/insights")
def progress_insights(
    previous_from: date | None = None,
    previous_to: date | None = None,
    current_from: date | None = None,
    current_to: date | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> list[Insight]:
    try:
        comparison = build_comparison(
            db, current_user, (previous_from, previous_to, current_from, current_to)
        )
        a, b = comparison.previous, comparison.current
        first, second = sorted((a, b), key=lambda period: period.start)
        events = timeline(db, current_user, first.start, first.end)
        if second.end > first.end:
            events.extend(
                timeline(
                    db, current_user, max(first.end + timedelta(days=1), second.start), second.end
                )
            )
        return explain(a, b, comparison.metrics, sorted(events, key=lambda e: e.day, reverse=True))
    except PeriodBoundsError as exc:
        raise HTTPException(422, str(exc)) from exc
