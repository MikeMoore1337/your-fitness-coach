from dataclasses import replace
from datetime import date

import pytest

from fitminiapp_api.services.coach_receipts import Receipt, payment_state, receipts_by_currency

DECEMBER = date(2026, 12, 1)
LAST = date(2026, 12, 31)
JANUARY = date(2027, 1, 1)


def test_partial_payment_and_package_receipts_do_not_depend_on_completed_sessions():
    first = Receipt(1, 10, 11, DECEMBER, "RUB", 1_000_000)
    package = Receipt(1, 20, 12, LAST, "RUB", 2_000_000)
    euro = Receipt(1, 30, 13, LAST, "EUR", 20_000)
    top_up = Receipt(1, 10, 14, JANUARY, "RUB", 500_000)
    entries = [first, package, euro, first, top_up]
    assert payment_state(1_500_000, first.amount_minor) == "partial"
    assert 1_500_000 - first.amount_minor == 500_000
    assert payment_state(1_500_000, first.amount_minor + top_up.amount_minor) == "paid"
    assert receipts_by_currency(entries, coach_id=1, start=DECEMBER, end=LAST) == {
        "RUB": 3_000_000,
        "EUR": 20_000,
    }
    assert receipts_by_currency(entries, coach_id=1, start=JANUARY, end=JANUARY) == {"RUB": 500_000}


def test_prepayment_belongs_to_december_and_conflicting_replay_fails():
    advance = Receipt(1, 42, 1, LAST, "RUB", 1_200_000)
    assert receipts_by_currency([advance], coach_id=1, start=LAST, end=LAST) == {"RUB": 1_200_000}
    assert receipts_by_currency([advance], coach_id=1, start=JANUARY, end=JANUARY) == {}
    for invalid in [replace(advance, coach_id=2), replace(advance, amount_minor=1)]:
        with pytest.raises(ValueError):
            receipts_by_currency([advance, invalid], coach_id=1, start=LAST, end=LAST)


@pytest.mark.parametrize("paid", [-1, 101, 0.1, True])
def test_invalid_amount(paid):
    with pytest.raises(ValueError):
        payment_state(100, paid)
