from datetime import timedelta
from io import BytesIO

from PIL import Image

from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.services import progress_photos
from fitminiapp_api.services.accounts import delete_user_cascade


def test_private_progress(client, tmp_path, monkeypatch):
    def auth(uid):
        token = client.post("/api/v1/auth/dev-login", json={"telegram_user_id": uid}).json()[
            "access_token"
        ]
        return {"Authorization": "Bearer " + token}

    owner, coach, other = map(auth, [67181, 67182, 67183])
    url = "/api/v1/me/progress-photos"
    assert client.get(url).status_code == 401
    monkeypatch.setattr(progress_photos, "storage", lambda: None)
    assert not client.get(url, headers=owner).json()["available"]
    monkeypatch.setattr(progress_photos, "storage", lambda: tmp_path)
    assert client.get(url, headers=owner).json()["available"]
    with get_session_context() as db:
        uid = db.query(User.id).filter_by(telegram_user_id=67181).scalar()
        trainer = db.query(User).filter_by(telegram_user_id=67182).one()
        trainer.is_coach = True
        db.add(CoachClient(client_user_id=uid, coach_user_id=trainer.id))
    buf = BytesIO()
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = "private"
    Image.new("RGB", (800, 400)).save(buf, "JPEG", exif=exif)

    def post(data, consent=True):
        return client.post(
            url,
            headers=owner,
            data={"day": "2024-01-01", "pose": "front", "consent": consent},
            files={"file": ("../../bad.jpg", data, "image/jpeg")},
        )

    assert post(b"fake").status_code == 422
    assert post(buf.getvalue(), False).status_code == 422
    result = post(buf.getvalue() + bytes(1024**2))
    assert result.status_code == 201, result.text
    key = url + "/" + result.json()["id"]
    perm = key + "/permission"
    link = client.get(url, headers=owner).json()["link_id"]
    assert link
    for target in [key, key + "?thumbnail=true"]:
        for headers in [coach, other]:
            assert client.get(target, headers=headers).status_code == 404
        response = client.get(target, headers=owner)
        assert "no-store" in response.headers["cache-control"]
        image = Image.open(BytesIO(response.content))
        assert not image.getexif()
        assert image.size == ((400, 800) if target == key else (180, 360))
    assert client.put(perm, headers=coach, json={"link_id": link}).status_code == 404
    assert client.delete(key, headers=other).status_code == 404
    assert (
        client.put(key, headers=owner, json={"day": "2024-02-02", "pose": "side"}).json()["pose"]
        == "side"
    )
    for end in [False, True]:
        assert client.put(perm, headers=owner, json={"link_id": link}).json()["shared"]
        assert client.get(key, headers=coach).status_code == 200
        assert client.get(url + f"?client_id={uid}", headers=coach).json()["items"]
        assert client.get(key, headers=other).status_code == 404
        if end:
            with get_session_context() as db:
                db.get(CoachClient, link).status = "ended"
            assert client.get(key, headers=coach).status_code == 404
            with get_session_context() as db:
                row = db.get(CoachClient, link)
                row.status = "active"
                row.accepted_at += timedelta(days=1)
        else:
            assert not client.put(perm, headers=owner, json={"link_id": None}).json()["shared"]
        assert client.get(key + "?thumbnail=true", headers=coach).status_code == 404
    assert len(list(tmp_path.iterdir())) == 2
    assert client.delete(key, headers=owner).status_code == 204
    assert not list(tmp_path.iterdir())
    assert client.get(key, headers=owner).status_code == 404

    # Storage outages must not leave the database entry readable or lose cleanup work.
    result = post(buf.getvalue())
    assert result.status_code == 201
    key = url + "/" + result.json()["id"]
    monkeypatch.setattr(progress_photos, "storage", lambda: None)
    assert client.delete(key, headers=owner).status_code == 204
    assert client.get(key, headers=owner).status_code == 404
    assert len(list(tmp_path.iterdir())) == 2
    monkeypatch.setattr(progress_photos, "storage", lambda: tmp_path)
    assert post(buf.getvalue()).status_code == 201
    assert len(list(tmp_path.iterdir())) == 2
    with get_session_context() as db:
        delete_user_cascade(db, db.get(User, uid))
    assert not list(tmp_path.iterdir())
