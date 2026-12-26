from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.user import User
from fitminiapp_api.services.assistance_counts import record_count

router = APIRouter()


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    feature: Literal["sets", "food", "report", "explain", "program"]
    event: Literal["preview", "confirmed", "corrected", "cancelled", "error"]


@router.post("/assistance/events", status_code=204)
def observe(
    payload: Observation, _: User = Depends(require_user), db: Session = Depends(get_db)
) -> None:
    # Release the authentication read transaction before opening the counter transaction.
    db.close()
    record_count(f"local.{payload.feature}.{payload.event}")
