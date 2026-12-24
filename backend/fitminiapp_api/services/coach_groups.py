from collections import defaultdict
from unicodedata import normalize

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fitminiapp_api.models.coach_groups import CoachGroup, CoachGroupMember
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.schemas.coach_groups import GroupInput, GroupView
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.coach_crm import CoachCrmError


def _key(name: str) -> str:
    return normalize("NFC", " ".join(name.split())).casefold()


def _view(group: CoachGroup, ids: list[int]) -> GroupView:
    return GroupView(
        id=group.id, name=group.name, version=group.version, client_ids=sorted(ids), count=len(ids)
    )


def list_groups(
    db: Session, coach: User, search: str, offset: int, limit: int | None
) -> list[GroupView]:
    groups = (
        db.query(CoachGroup)
        .filter(
            CoachGroup.coach_id == coach.id,
            CoachGroup.name_key.contains(_key(search), autoescape=True),
        )
        .order_by(CoachGroup.name_key, CoachGroup.id)
        .offset(offset)
        .limit(limit)
        .all()
    )
    if not groups:
        return []
    members: dict[int, list[int]] = defaultdict(list)
    for group_id, client_id in (
        db.query(CoachGroupMember.group_id, CoachClient.client_user_id)
        .join(CoachClient, CoachClient.id == CoachGroupMember.link_id)
        .join(User, User.id == CoachClient.client_user_id)
        .filter(
            CoachGroupMember.group_id.in_([g.id for g in groups]),
            CoachClient.coach_user_id == coach.id,
            CoachClient.status == "active",
            User.is_active.is_(True),
        )
    ):
        members[group_id].append(client_id)
    return [_view(group, members[group.id]) for group in groups]


def _locked(db: Session, coach: User, group_id: int, version: int) -> CoachGroup:
    group = (
        db.query(CoachGroup)
        .filter_by(coach_id=coach.id, id=group_id)
        .with_for_update()
        .one_or_none()
    )
    if group is None:
        raise CoachCrmError("Группа не найдена", 404)
    if group.version != version:
        raise CoachCrmError("Группа изменилась. Обновите список.", 409)
    return group


def save_group(
    db: Session, coach: User, data: GroupInput, group_id: int | None = None, version: int = 0
) -> GroupView:
    group = (
        CoachGroup(coach_id=coach.id, version=1)
        if group_id is None
        else _locked(db, coach, group_id, version)
    )
    ids = set(data.client_ids)
    links = (
        db.query(CoachClient.id)
        .join(User, User.id == CoachClient.client_user_id)
        .filter(
            CoachClient.coach_user_id == coach.id,
            CoachClient.status == "active",
            User.is_active.is_(True),
            CoachClient.client_user_id.in_(ids),
        )
        .order_by(CoachClient.id)
        .with_for_update(of=CoachClient)
        .all()
    )
    if len(links) != len(ids):
        raise CoachCrmError("Проверьте доступ к выбранным клиентам", 409)
    group.name = " ".join(data.name.split())
    group.name_key = _key(data.name)
    if group_id is not None:
        group.version += 1
    db.add(group)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if db.query(CoachGroup.id).filter_by(coach_id=coach.id, name_key=_key(data.name)).first():
            raise CoachCrmError("Группа с таким названием уже есть", 409) from exc
        raise
    db.query(CoachGroupMember).filter_by(group_id=group.id).delete()
    db.add_all([CoachGroupMember(group_id=group.id, link_id=link_id) for (link_id,) in links])
    record_audit_event(
        db,
        action="coach.group_saved",
        resource_type="coach_group",
        actor_user_id=coach.id,
        resource_id=group.id,
        details={"count": len(ids)},
    )
    result = _view(group, list(ids))
    db.commit()
    return result


def delete_group(db: Session, coach: User, group_id: int, version: int) -> None:
    group = _locked(db, coach, group_id, version)
    record_audit_event(
        db,
        action="coach.group_deleted",
        resource_type="coach_group",
        actor_user_id=coach.id,
        resource_id=group.id,
    )
    db.delete(group)
    db.commit()
