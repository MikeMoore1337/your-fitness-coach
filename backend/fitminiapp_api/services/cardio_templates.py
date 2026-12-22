from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fitminiapp_api.models.cardio import CardioTemplateLibrary
from fitminiapp_api.schemas.cardio import CardioLibrary
from fitminiapp_api.services.cardio import CardioSessionError


def read_library(db: Session, user_id: int) -> CardioLibrary:
    row = db.get(CardioTemplateLibrary, user_id, populate_existing=True)
    if row is None:
        return CardioLibrary(revision=0, templates=[])
    return CardioLibrary.model_validate(row, from_attributes=True)


def save_library(db: Session, user_id: int, payload: CardioLibrary) -> CardioLibrary:
    values = payload.model_dump(mode="json")["templates"]
    if payload.revision == 0:
        db.add(CardioTemplateLibrary(user_id=user_id, revision=1, templates=values))
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            if db.get(CardioTemplateLibrary, user_id) is None:
                raise
        else:
            db.commit()
            return payload.model_copy(update={"revision": 1})
    else:
        changed = (
            db.query(CardioTemplateLibrary)
            .filter_by(user_id=user_id, revision=payload.revision)
            .update(
                {"templates": values, "revision": payload.revision + 1}, synchronize_session=False
            )
        )
        if changed:
            db.commit()
            return payload.model_copy(update={"revision": payload.revision + 1})
        db.rollback()
    current = read_library(db, user_id)
    if current.revision == payload.revision + 1 and current.templates == payload.templates:
        return current
    raise CardioSessionError("Шаблоны изменились. Обновите список перед сохранением.", 409)
