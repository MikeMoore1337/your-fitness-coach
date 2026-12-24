from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.personal_goal import PersonalGoalVersion
from fitminiapp_api.models.user import User
from fitminiapp_api.services.personal_goals import (
    GoalCreate,
    GoalRecord,
    GoalUpdate,
    GoalView,
    save,
    views,
)

router = APIRouter()


@router.get("")
def goals(user: User = Depends(require_user), db: Session = Depends(get_db)) -> list[GoalView]:
    return views(db, user)


@router.post("", status_code=201)
def create_goal(
    data: GoalCreate, user: User = Depends(require_user), db: Session = Depends(get_db)
) -> GoalRecord:
    return save(db, user, data)


@router.put("/{goal_id}")
def update_goal(
    goal_id: UUID,
    data: GoalUpdate,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> GoalRecord:
    return save(db, user, data, str(goal_id))


@router.get("/{goal_id}/versions")
def goal_versions(
    goal_id: UUID, user: User = Depends(require_user), db: Session = Depends(get_db)
) -> list[GoalRecord]:
    rows = (
        db.query(PersonalGoalVersion)
        .filter_by(user_id=user.id, goal_id=str(goal_id))
        .order_by(PersonalGoalVersion.version.desc())
        .all()
    )
    if not rows:
        raise HTTPException(404, "Цель не найдена")
    return [GoalRecord.model_validate(r) for r in rows]
