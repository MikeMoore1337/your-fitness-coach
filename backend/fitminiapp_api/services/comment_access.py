"""Current client visibility for comments, notifications and exports."""

from sqlalchemy.orm import Query, Session

from fitminiapp_api.models.feedback import WorkoutComment
from fitminiapp_api.models.user import CoachClient, User

COMMENT_NOTICE = "Откройте комментарий в приложении."


def visible_comments(db: Session, client_id: int) -> Query[WorkoutComment]:
    return (
        db.query(WorkoutComment)
        .join(CoachClient, CoachClient.id == WorkoutComment.coach_client_id)
        .join(User, User.id == CoachClient.coach_user_id)
        .filter(
            WorkoutComment.client_user_id == client_id,
            CoachClient.client_user_id == client_id,
            CoachClient.status == "active",
            CoachClient.coach_user_id == WorkoutComment.trainer_author_id,
            User.is_active.is_(True),
            User.is_coach.is_(True),
        )
    )
