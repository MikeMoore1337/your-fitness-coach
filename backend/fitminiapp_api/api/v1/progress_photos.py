import shutil
from datetime import date
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.core.rate_limit import limiter
from fitminiapp_api.core.timezone import now_msk_naive, today_for_user
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.progress_photo import ProgressPhoto
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.services import progress_photos
from fitminiapp_api.services.progress_photos import (
    normalize,
    path,
    purge,
    required_root,
    schedule_delete,
)

router = APIRouter()
Pose = Literal["front", "side", "back"]


class Details(BaseModel):
    day: date
    pose: Pose


class Permission(BaseModel):
    link_id: int | None


class Photo(BaseModel):
    id: str
    day: date
    pose: str
    shared: bool


class Gallery(BaseModel):
    available: bool
    link_id: int | None
    items: list[Photo]
    more: bool


def relation(db: Session, owner: int) -> CoachClient | None:
    return (
        db.query(CoachClient)
        .join(User, User.id == CoachClient.coach_user_id)
        .filter(
            CoachClient.client_user_id == owner,
            CoachClient.status == "active",
            CoachClient.ended_at.is_(None),
            CoachClient.operational_status == "active",
            CoachClient.accepted_at.isnot(None),
            User.is_coach.is_(True),
            User.is_active.is_(True),
        )
        .first()
    )


def shared(photo: ProgressPhoto, link: CoachClient | None) -> bool:
    return link is not None and photo.link_id == link.id and link.accepted_at == photo.accepted_at


def view(photo: ProgressPhoto, link: CoachClient | None) -> Photo:
    return Photo(id=photo.id, day=photo.day, pose=photo.pose, shared=shared(photo, link))


def lookup(db: Session, user: User, key: UUID, read: bool = False) -> ProgressPhoto:
    photo = db.get(ProgressPhoto, str(key), with_for_update=not read)
    if photo:
        if photo.user_id == user.id:
            return photo
        if read and user.is_coach:
            link = relation(db, photo.user_id)
            if link and link.coach_user_id == user.id and shared(photo, link):
                return photo
    raise HTTPException(404, "Снимок недоступен.")


@router.get("")
def gallery(
    client_id: int | None = None,
    offset: int = Query(0, ge=0),
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> Gallery:
    owner = user.id if client_id is None else client_id
    link = relation(db, owner)
    q = db.query(ProgressPhoto).filter_by(user_id=owner)
    if owner != user.id:
        if not user.is_coach or not link or link.coach_user_id != user.id:
            raise HTTPException(404, "Снимки недоступны.")
        q = q.filter_by(link_id=link.id, accepted_at=link.accepted_at)
    rows = q.order_by(ProgressPhoto.day.desc(), ProgressPhoto.id).offset(offset).limit(13).all()
    return Gallery(
        available=progress_photos.storage() is not None,
        link_id=link.id if link and owner == user.id else None,
        items=[view(row, link) for row in rows[:12]],
        more=len(rows) > 12,
    )


def check_date(day: date, user: User) -> None:
    if day > today_for_user(user):
        raise HTTPException(422, "Дата снимка в будущем.")


@router.post("", status_code=201)
@limiter.limit("20/hour")
def upload(
    request: Request,
    file: UploadFile,
    day: date = Form(...),
    pose: Pose = Form(...),
    consent: bool = Form(...),
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> Photo:
    if not consent:
        raise HTTPException(422, "Подтвердите хранение фотографии.")
    check_date(day, user)
    root = required_root()
    images = normalize(file.file.read(12 * 1024**2 + 1))
    if db.query(User.id).filter_by(id=user.id).with_for_update().first() is None:
        raise HTTPException(404, "Аккаунт недоступен.")
    if (
        db.query(ProgressPhoto).filter_by(user_id=user.id).count() >= 100
        or shutil.disk_usage(root).free < 1024**3
    ):
        raise HTTPException(507, "Недостаточно места для нового снимка.")
    purge(db)
    photo = ProgressPhoto(
        id=str(uuid4()), user_id=user.id, day=day, pose=pose, consented_at=now_msk_naive()
    )
    db.add(photo)
    db.flush()
    result = view(photo, None)
    created = []
    try:
        for small, data in zip((False, True), images, strict=True):
            target = path(root, photo.id, small)
            with target.open("xb") as stream:
                created.append(target)
                stream.write(data)
        db.commit()
    except Exception as exc:
        db.rollback()
        for target in created:
            target.unlink(missing_ok=True)
        if isinstance(exc, OSError):
            raise HTTPException(503, "Не удалось сохранить снимок.") from exc
        raise
    return result


@router.get("/{key}")
def download(
    key: UUID,
    thumbnail: bool = False,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> Response:
    photo = lookup(db, user, key, True)
    try:
        data = path(required_root(), photo.id, thumbnail).read_bytes()
    except OSError as exc:
        raise HTTPException(404, "Снимок недоступен.") from exc
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.put("/{key}")
def update(
    key: UUID, data: Details, user: User = Depends(require_user), db: Session = Depends(get_db)
) -> Photo:
    photo = lookup(db, user, key)
    check_date(data.day, user)
    photo.day = data.day
    photo.pose = data.pose
    db.commit()
    return view(photo, relation(db, user.id))


@router.put("/{key}/permission")
def permission(
    key: UUID, data: Permission, user: User = Depends(require_user), db: Session = Depends(get_db)
) -> Photo:
    photo = lookup(db, user, key)
    link = relation(db, user.id) if data.link_id is not None else None
    if data.link_id is not None and (not link or link.id != data.link_id):
        raise HTTPException(409, "Связь с тренером изменилась.")
    photo.link_id = link.id if link else None
    photo.accepted_at = link.accepted_at if link else None
    db.commit()
    return view(photo, link)


@router.delete("/{key}", status_code=204)
def remove(
    key: UUID, user: User = Depends(require_user), db: Session = Depends(get_db)
) -> Response:
    schedule_delete(db, [lookup(db, user, key)])
    db.commit()
    return Response(status_code=204)
