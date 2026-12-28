from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from fitminiapp_api.services.program_common import MAX_GENERATED_SETS

Money = Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)]
Key = Annotated[str, Field(min_length=8, max_length=100, pattern=r"^[a-zA-Z0-9_-]+$")]


class PracticeInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class NewPeriod(PracticeInput):
    client_id: int = Field(gt=0)
    service: str = Field(min_length=1, max_length=100)
    starts_on: date
    ends_on: date
    currency: Literal["RUB", "EUR", "USD"]
    price_minor: Money
    note: str | None = Field(default=None, max_length=500)
    sessions: int | None = Field(default=None, ge=1, le=1000)
    renew_id: int | None = Field(default=None, gt=0)
    request_key: Key

    @model_validator(mode="after")
    def dates(self) -> NewPeriod:
        if self.ends_on < self.starts_on:
            raise ValueError("Проверьте даты сопровождения")
        return self


class NewMovement(PracticeInput):
    request_key: Key
    version: int = Field(gt=0)
    kind: Literal["receipt", "refund", "correction"]
    amount_minor: Money
    occurred_on: date
    note: str | None = Field(default=None, max_length=500)


class PeriodView(BaseModel):
    id: int
    client_id: int
    service: str
    starts_on: date
    ends_on: date
    currency: str
    price_minor: int
    paid_minor: int
    outstanding_minor: int
    status: Literal["active", "future", "ended"]
    payment_status: str
    version: int
    reminder: bool
    package_id: int | None
    note: str | None


class MovementView(BaseModel):
    id: int
    period_id: int
    kind: str
    occurred_on: date
    amount_minor: int
    note: str | None
    model_config = ConfigDict(from_attributes=True)


class CashRow(BaseModel):
    client_id: int
    occurred_on: date
    kind: Literal["receipt", "refund", "correction"]
    amount_minor: int
    period_id: int | None


class CurrencySummary(BaseModel):
    entries: list[CashRow] = Field(default_factory=list)
    undated_minor: int = 0
    currency: str
    received_minor: int = 0
    refunds_minor: int = 0
    corrections_minor: int = 0
    outstanding_minor: int = 0
    future_minor: int = 0
    service_minor: int = 0


class PracticeOverview(BaseModel):
    today: date
    starts_on: date
    ends_on: date
    periods: list[PeriodView]
    totals: list[CurrencySummary]
    active_clients: int
    new_clients: int
    ended_clients: int
    completed_sessions: int
    upcoming_sessions: int


class BulkRecipient(PracticeInput):
    client_id: int = Field(gt=0)
    link_id: int | None = None
    eligible: bool
    reason: str | None = None


class BulkSelection(PracticeInput):
    groups: dict[int, int] = Field(default_factory=dict, max_length=100)
    client_ids: list[int] = Field(default_factory=list, max_length=1000)
    action: Literal["task", "draft", "report", "program"]
    template_id: int | None = Field(default=None, strict=True, gt=0, le=2_147_483_647)
    # Up to 8 template days of 20 exercises, plus the total weekly prescription budget.
    draft_exercise_ids: list[Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)]] | None = (
        Field(default=None, min_length=1, max_length=8 * 20 + MAX_GENERATED_SETS)
    )

    @model_validator(mode="after")
    def validate_program(self):
        if self.template_id is not None and self.action != "program":
            raise ValueError("Шаблон программы можно указать только для назначения")
        if self.draft_exercise_ids is not None and (
            self.action != "program"
            or self.template_id is not None
            or self.groups
            or len(self.client_ids) != 1
        ):
            raise ValueError("Выберите одного клиента для проверки черновика программы")
        return self


class BulkTarget(PracticeInput):
    client_id: int = Field(gt=0)
    link_id: int = Field(gt=0)
    groups: dict[int, int] = Field(default_factory=dict, max_length=100)
    request_key: Key
    task_title: str | None = Field(default=None, min_length=1, max_length=240)
    due_on: date | None = None
    template_id: int | None = Field(default=None, gt=0)


class PackageRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    entry_type: str
    quantity: int
    session_id: int | None
    created_at: datetime
