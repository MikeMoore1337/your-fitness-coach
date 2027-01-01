"""Shared relationship and ownership checks for history, exact links and delivery."""

from sqlalchemy.orm import Query, Session

from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback
from fitminiapp_api.models.user import CoachClient, User


def accessible_feedback(db: Session, client_id: int) -> Query[ClientCheckInFeedback]:
    return (
        db.query(ClientCheckInFeedback)
        .join(CoachClient, CoachClient.id == ClientCheckInFeedback.relationship_id)
        .join(WeeklyCheckIn, WeeklyCheckIn.id == ClientCheckInFeedback.check_in_id)
        .join(User, User.id == CoachClient.coach_user_id)
        .filter(
            CoachClient.status == "active",
            CoachClient.client_user_id == client_id,
            CoachClient.nutrition_access.is_(True),
            WeeklyCheckIn.user_id == client_id,
            User.is_active.is_(True),
            User.is_coach.is_(True),
        )
    )
