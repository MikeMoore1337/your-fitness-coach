"""Synthetic local-search baseline for Product V15; no production food data."""

from __future__ import annotations

import pytest


@pytest.mark.parametrize(
    ("query", "expected_name", "forbidden_name"),
    [
        ("  ТЕРТЫЙ  ", "Тёртый сыр", None),
        ("тварог", "Творог фермерский", "Йогурт натуральный"),
        ("творг", "Творог фермерский", "Йогурт натуральный"),
        ("твоорог", "Творог фермерский", "Йогурт натуральный"),
        ("гречневая каша", "Гречневая каша", None),
        ("активиа йогурт", "Йогурт натуральный", None),
        ("рис сухой", "Рис сухой", "Рис варёный"),
        ("рис варёный", "Рис варёный", "Рис сухой"),
        ("гречка сухая", "Гречка сухая", "Гречка варёная"),
        ("гречка варёная", "Гречка варёная", "Гречка сухая"),
    ],
)
def test_synthetic_local_food_search_corpus(
    client, query: str, expected_name: str, forbidden_name: str | None
) -> None:
    response = client.post(
        "/api/v1/auth/dev-login",
        json={"telegram_user_id": 991_661, "is_coach": False, "is_admin": False},
    )
    assert response.status_code == 200
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}
    foods = [
        ("Тёртый сыр", None),
        ("Творог фермерский", None),
        ("Гречневая каша", None),
        ("Йогурт натуральный", "Активиа"),
        ("Рис сухой", None),
        ("Рис варёный", None),
        ("Гречка сухая", None),
        ("Гречка варёная", None),
    ]
    ids: dict[str, int] = {}
    for name, brand in foods:
        created = client.post(
            "/api/v1/nutrition/foods",
            headers=headers,
            json={
                "name": name,
                "brand": brand,
                "energy_kcal_per_100g": "100",
                "protein_g_per_100g": "5",
                "fat_g_per_100g": "3",
                "carbs_g_per_100g": "12",
            },
        )
        assert created.status_code == 201
        ids[name] = created.json()["id"]

    found = client.get(
        "/api/v1/nutrition/foods/search", headers=headers, params={"q": query, "limit": 3}
    )
    assert found.status_code == 200
    result_ids = [item["id"] for item in found.json()["items"]]
    rank = result_ids.index(ids[expected_name]) + 1 if ids[expected_name] in result_ids else 0
    print(f"synthetic query={query!r} relevant_rank={rank}")
    assert rank > 0
    if forbidden_name is not None:
        assert ids[forbidden_name] not in result_ids


def test_fuzzy_search_keeps_private_foods_private_and_preparation_states_distinct(client) -> None:
    def login(user_id: int) -> dict[str, str]:
        response = client.post(
            "/api/v1/auth/dev-login",
            json={"telegram_user_id": user_id, "is_coach": False, "is_admin": False},
        )
        assert response.status_code == 200
        return {"Authorization": f"Bearer {response.json()['access_token']}"}

    first, second = login(991_662), login(991_663)
    ids = []
    for headers, name in [
        (first, "Творог первый"),
        (second, "Творог второй"),
        (first, "Рис сухой"),
    ]:
        response = client.post(
            "/api/v1/nutrition/foods",
            headers=headers,
            json={
                "name": name,
                "energy_kcal_per_100g": "100",
                "protein_g_per_100g": "5",
                "fat_g_per_100g": "3",
                "carbs_g_per_100g": "12",
            },
        )
        assert response.status_code == 201
        ids.append(response.json()["id"])

    typo = client.get("/api/v1/nutrition/foods/search", headers=first, params={"q": "тварог"})
    assert typo.status_code == 200
    found = {item["id"] for item in typo.json()["items"]}
    assert ids[0] in found
    assert ids[1] not in found

    raw = client.get("/api/v1/nutrition/foods/search", headers=first, params={"q": "сырой"})
    assert raw.status_code == 200
    assert ids[2] not in {item["id"] for item in raw.json()["items"]}
