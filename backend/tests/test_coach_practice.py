from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Barrier

import pytest

from fitminiapp_api.core.timezone import today_msk
from fitminiapp_api.db.session import get_session_context
from fitminiapp_api.models.coach_crm import CoachPayment
from fitminiapp_api.models.coach_practice import CoachMovement
from fitminiapp_api.models.user import CoachClient, User

API = "/api/v1/coach"


@pytest.fixture
def practice(client):
    def auth(uid, coach):
        res = client.post(
            "/api/v1/auth/dev-login", json={"telegram_user_id": uid, "is_coach": coach}
        )
        return {"Authorization": f"Bearer {res.json()['access_token']}"}

    owner = auth(702301, True)
    other = auth(702302, True)
    athlete = auth(702303, False)
    with get_session_context() as db:
        coach = db.query(User).filter_by(telegram_user_id=702301).one()
        cid = db.query(User).filter_by(telegram_user_id=702303).one().id
        db.add(CoachClient(coach_user_id=coach.id, client_user_id=cid))
    data = {
        "client_id": cid,
        "service": "Онлайн",
        "starts_on": "2024-01-01",
        "ends_on": "2024-01-31",
        "currency": "RUB",
        "price_minor": 1500000,
        "request_key": "period-key",
    }
    return owner, other, athlete, data


def test_practice_period_payments_corrections_and_access(client, practice):
    owner, other, athlete, data = practice
    periods = API + "/periods"

    def create(**updates):
        return client.post(periods, json={**data, **updates}, headers=owner)

    p = create()
    assert p.status_code == 201, p.text
    assert create().json() == p.json()
    assert (
        create(request_key="overlap1", service=" онлайн ", starts_on="2024-01-31").status_code
        == 409
    )
    assert create(request_key="bad-money", price_minor=1.5).status_code == 422
    pid = p.json()["id"]
    url = f"{periods}/{pid}/movements"
    for headers in [other, athlete]:
        assert client.get(url, headers=headers).status_code in (403, 404)
        assert client.post(periods, headers=headers, json=data).status_code in (403, 404)

    def pay(**updates):
        return client.post(
            url,
            headers=owner,
            json={
                "kind": "receipt",
                "occurred_on": "2023-12-31",
                "amount_minor": 1000000,
                "request_key": "received1",
                "version": 1,
                **updates,
            },
        )

    first = pay()
    assert first.status_code == 201, first.text
    assert first.json()["outstanding_minor"] == 500000
    assert pay().json() == first.json()
    assert pay(amount_minor=1).status_code == 409
    assert (
        pay(
            request_key="received2", version=2, occurred_on="2024-01-14", amount_minor=500000
        ).json()["payment_status"]
        == "paid"
    )
    assert (
        pay(
            request_key="refund01",
            version=3,
            kind="refund",
            occurred_on="2023-12-01",
            amount_minor=100,
            note="Ошибка даты",
        ).status_code
        == 409
    )
    assert (
        pay(
            request_key="refund02",
            version=3,
            kind="refund",
            occurred_on="2024-01-15",
            amount_minor=200000,
            note="Возврат",
        ).json()["outstanding_minor"]
        == 200000
    )
    assert (
        pay(
            request_key="correct1",
            version=4,
            kind="correction",
            occurred_on="2024-01-16",
            amount_minor=100,
            note="Ошибка ввода",
        ).json()["outstanding_minor"]
        == 200100
    )
    assert len(client.get(url, headers=owner).json()) == 4
    next_period = create(
        request_key="period02",
        renew_id=pid,
        starts_on="2024-02-01",
        ends_on="2024-02-29",
        price_minor=1700000,
    )
    assert next_period.status_code == 201
    assert create(
        service="Зал", currency="EUR", sessions=12, price_minor=20000, request_key="period03"
    ).json()["package_id"]

    def summary(a, b):
        result = client.get(API + "/practice", headers=owner, params={"start": a, "end": b})
        assert result.status_code == 200, result.text
        return {r["currency"]: r for r in result.json()["totals"]}

    dec = summary("2023-12-01", "2023-12-31")
    assert dec["RUB"]["received_minor"] == 1000000 and dec["RUB"]["service_minor"] == 0
    jan = summary("2024-01-01", "2024-01-31")
    assert jan["RUB"]["received_minor"] == 500000 and jan["RUB"]["refunds_minor"] == 200000
    assert jan["RUB"]["corrections_minor"] == 100 and jan["RUB"]["service_minor"] == 1500000
    assert jan["EUR"]["outstanding_minor"] == 20000
    export = client.get("/api/v1/me/export", headers=athlete).json()
    assert not export["coach_periods"] and not export["coach_movements"]
    with get_session_context() as db:
        payment_id = db.query(CoachPayment.id).filter_by(expected_amount_minor=1500000).one()[0]
    assert (
        client.patch(
            API + f"/payments/{payment_id}", headers=owner, json={"paid_amount_minor": 1}
        ).status_code
        == 409
    )


def test_last_day_reminder_ack_and_concurrent_receipt(client, practice):
    owner, _, _, data = practice
    today = today_msk()
    data.update(starts_on=(today - timedelta(days=20)).isoformat(), ends_on=today.isoformat())
    period = client.post(API + "/periods", headers=owner, json=data).json()
    assert period["status"] == "active" and period["reminder"]
    url = API + f"/periods/{period['id']}"
    for _ in range(2):
        assert client.put(url + "/acknowledge", headers=owner).status_code == 204
        assert not client.get(API + "/practice", headers=owner).json()["periods"][0]["reminder"]
    with get_session_context() as db:
        if db.get_bind().dialect.name != "postgresql":
            pytest.skip("Concurrent writes need PostgreSQL")
    ready = Barrier(2, timeout=10)

    def post(key):
        ready.wait()
        return client.post(
            url + "/movements",
            headers=owner,
            json={
                "kind": "receipt",
                "occurred_on": today.isoformat(),
                "amount_minor": 1000000,
                "request_key": key,
                "version": 1,
            },
        )

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(post, ["receipt-01", "receipt-02"]))
    assert sorted(r.status_code for r in results) == [201, 409]
    with get_session_context() as db:
        assert db.query(CoachMovement).filter_by(period_id=period["id"]).count() == 1


def test_bulk_intersection_recheck_permissions_and_retry(client, practice):
    owner, other, _, data = practice
    cid = data["client_id"]
    groups = {}
    for name in ["Группа А", "Группа Б"]:
        group = client.post(
            API + "/groups", headers=owner, json={"name": name, "client_ids": [cid]}
        ).json()
        groups[str(group["id"])] = group["version"]
    selection = {"groups": groups, "client_ids": [cid, 999999], "action": "task"}
    assert client.post(API + "/bulk/preview", headers=other, json=selection).status_code == 409
    preview = client.post(API + "/bulk/preview", headers=owner, json=selection)
    assert preview.status_code == 200, preview.text
    target, excluded = preview.json()
    assert target["client_id"] == cid and not excluded["eligible"]
    payload = {
        "groups": groups,
        "link_id": target["link_id"],
        "client_id": cid,
        "request_key": "recipient-01",
        "task_title": "Проверить план",
        "due_on": "2027-01-03",
    }

    def send():
        return client.post(API + "/bulk/target", headers=owner, json=payload)

    first = send()
    assert first.status_code == 200, first.text
    assert send().json() == first.json()
    assert len(client.get(API + "/tasks", headers=owner).json()) == 1
    assert (
        client.put(
            API + "/groups/" + next(iter(groups)),
            headers=owner,
            json={"name": "Изменено", "version": 1, "client_ids": []},
        ).status_code
        == 200
    )
    assert send().status_code == 409
    payload["groups"] = {}
    with get_session_context() as db:
        db.query(CoachClient).filter_by(client_user_id=cid).one().status = "ended"
    assert send().status_code == 403


def test_legacy_receipts_by_date_and_currency(client, practice):
    owner, other, _, data = practice
    with get_session_context() as db:
        coach = db.query(User).filter_by(telegram_user_id=702301).one()
        for day, status, amount in [
            (None, "paid", 100),
            (date(2024, 1, 1), "paid", 200),
            (date(2024, 2, 1), "paid", 300),
            (date(2024, 1, 1), "cancelled", 400),
        ]:
            db.add(
                CoachPayment(
                    coach_user_id=coach.id,
                    client_user_id=data["client_id"],
                    expected_amount_minor=amount,
                    paid_amount_minor=amount,
                    currency="EUR",
                    payment_date=day,
                    status=status,
                )
            )

    def totals(headers):
        return client.get(
            API + "/practice?start=2024-01-01&end=2024-01-31", headers=headers
        ).json()["totals"]

    assert totals(other) == []
    (eur,) = totals(owner)
    assert eur["received_minor"] == 200 and eur["undated_minor"] == 100
    assert [r["amount_minor"] for r in eur["entries"]] == [200]
