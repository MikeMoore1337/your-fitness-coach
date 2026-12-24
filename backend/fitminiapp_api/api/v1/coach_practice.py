from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_coach
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.user import User
from fitminiapp_api.schemas.coach_practice import (
    BulkRecipient,
    BulkSelection,
    BulkTarget,
    MovementView,
    NewMovement,
    NewPeriod,
    PackageRecord,
    PeriodView,
    PracticeOverview,
)
from fitminiapp_api.services import coach_practice
from fitminiapp_api.services.coach_crm import CoachCrmError
from fitminiapp_api.services.coach_workflow_templates import CoachWorkflowTemplateError

router = APIRouter()
Coach = Annotated[User, Depends(require_coach)]
Database = Annotated[Session, Depends(get_db)]


@router.get("/practice")
def practice(
    db: Database, coach: Coach, start: date | None = None, end: date | None = None
) -> PracticeOverview:
    try:
        return coach_practice.overview(db, coach, start, end)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.post("/periods", status_code=201)
def create_period(data: NewPeriod, db: Database, coach: Coach) -> PeriodView:
    try:
        return coach_practice.create_period(db, coach, data)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.post("/periods/{period_id}/movements", status_code=201)
def post_movement(period_id: int, data: NewMovement, db: Database, coach: Coach) -> PeriodView:
    try:
        return coach_practice.add_movement(db, coach, period_id, data)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.get("/periods/{period_id}/movements")
def period_history(period_id: int, db: Database, coach: Coach) -> list[MovementView]:
    try:
        return coach_practice.history(db, coach, period_id)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.put("/periods/{period_id}/acknowledge", status_code=204)
def acknowledge(period_id: int, db: Database, coach: Coach) -> Response:
    try:
        coach_practice.acknowledge(db, coach, period_id)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    return Response(status_code=204)


@router.post("/bulk/preview")
def preview_bulk(data: BulkSelection, db: Database, coach: Coach) -> list[BulkRecipient]:
    try:
        return coach_practice.preview_bulk(db, coach, data)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.post("/bulk/target")
def apply_target(data: BulkTarget, db: Database, coach: Coach) -> int:
    try:
        return coach_practice.apply_bulk_target(db, coach, data)
    except (CoachCrmError, CoachWorkflowTemplateError) as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.get("/packages/{package_id}/ledger")
def package_records(package_id: int, db: Database, coach: Coach) -> list[PackageRecord]:
    try:
        return coach_practice.package_records(db, coach, package_id)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.put("/signals/{signal}/handled", status_code=204)
def handle_attention(signal: str, db: Database, coach: Coach) -> Response:
    try:
        coach_practice.handle_attention(db, coach, signal)
        return Response(status_code=204)
    except CoachCrmError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
