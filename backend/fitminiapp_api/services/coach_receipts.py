"""Coach-owned receipt projections. All amounts are integer minor units."""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Literal


def payment_state(expected: int, paid: int) -> Literal["expected", "partial", "paid"]:
    if (
        type(expected) is not int
        or type(paid) is not int
        or expected <= 0
        or not 0 <= paid <= expected
    ):
        raise ValueError("Invalid payment amounts")
    if not paid:
        return "expected"
    return "paid" if paid == expected else "partial"


@dataclass(frozen=True)
class Receipt:
    coach_id: int
    payment_id: int
    entry_id: int
    received: date
    currency: str
    amount_minor: int


def receipts_by_currency(
    entries: Iterable[Receipt], *, coach_id: int, start: date, end: date
) -> dict[str, int]:
    """Group dated receipts only. Never infer receipts from a session or service date."""
    if start > end:
        raise ValueError("Inverted reporting interval")
    seen: dict[int, Receipt] = {}
    totals: dict[str, int] = {}
    for entry in entries:
        if entry.coach_id != coach_id:
            raise ValueError("Unexpected owner")
        if type(entry.amount_minor) is not int or entry.amount_minor <= 0:
            raise ValueError("Invalid receipt")
        if entry.entry_id in seen:
            if seen[entry.entry_id] != entry:
                raise ValueError("Inconsistent receipt")
            continue
        seen[entry.entry_id] = entry
        if start <= entry.received <= end:
            totals[entry.currency] = totals.get(entry.currency, 0) + entry.amount_minor
    return totals
