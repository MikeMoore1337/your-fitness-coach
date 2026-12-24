from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.user import User
from fitminiapp_api.services.period_bounds import PeriodBoundsError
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
