"""Read-only explanations of canonical comparison results and their dated context."""

from collections.abc import Iterable, Mapping
from datetime import date
from decimal import Decimal
from typing import Protocol

from pydantic import BaseModel


class Metric(Protocol):
    @property
    def previous(self) -> float | None: ...
    @property
    def current(self) -> float | None: ...
    @property
    def delta(self) -> float | None: ...


class Window(Protocol):
    @property
    def start(self) -> date: ...
    @property
    def end(self) -> date: ...
    @property
    def measurement_days(self) -> Mapping[str, int]: ...
    @property
    def nutrition_samples(self) -> Mapping[str, int]: ...
    @property
    def volume_sets(self) -> int: ...


class Event(Protocol):
    @property
    def day(self) -> date: ...
    @property
    def source(self) -> str: ...
    @property
    def object_id(self) -> int | str: ...
    @property
    def kind(self) -> str: ...


class EventLink(BaseModel):
    day: date
    source: str
    object_id: int | str
    kind: str


class Insight(BaseModel):
    metric: str
    source: str
    previous_from: date
    previous_to: date
    current_from: date
    current_to: date
    text: str
    limitations: list[str]
    events: list[EventLink]


FIELDS = {
    "weight_kg": ("Средний вес", "кг", "body"),
    "waist_cm": ("Средний обхват талии", "см", "body"),
    "calories": ("Средняя калорийность", "ккал", "nutrition"),
    "protein_g": ("Белок в среднем за день", "г", "nutrition"),
    "volume_kg_week": ("Объём в пересчёте на неделю", "кг", "training"),
}


def _number(value: float) -> str:
    return (
        format(Decimal(str(value)).quantize(Decimal("0.01")), "f")
        .rstrip("0")
        .rstrip(".")
        .replace(".", ",")
    )


def explain(
    previous: Window, current: Window, metrics: Mapping[str, Metric], events: Iterable[Event]
) -> list[Insight]:
    """Use only the two ranges. No inference about the interval between them."""
    windows = (previous, current)
    context = [
        EventLink.model_validate(e, from_attributes=True)
        for e in events
        if any(w.start <= e.day <= w.end for w in windows)
    ]
    result = []
    for key, (title, unit, source) in FIELDS.items():
        metric = metrics.get(key)
        if metric is None or (metric.previous is None and metric.current is None):
            continue
        limits = []
        if max(previous.start, current.start) <= min(previous.end, current.end):
            limits.append("Периоды пересекаются. Часть записей может учитываться дважды.")
        if current.end < previous.start:
            limits.append("Второй период раньше первого. Разница рассчитана в порядке выбора.")
        coverage = []
        for label, w in zip(("А", "Б"), windows, strict=True):
            days = (w.end - w.start).days + 1
            if source == "training":
                count = w.volume_sets
                coverage.append(f"{label} — подходов с объёмом {count}")
                if not count:
                    limits.append(f"{label} — нет рабочих подходов с записанным объёмом.")
            else:
                count = (w.measurement_days if source == "body" else w.nutrition_samples).get(
                    key, 0
                )
                coverage.append(f"{label} — {count} из {days} дн.")
                if count < days or count < 2:
                    missing = "замеров" if source == "body" else "подтверждённых записей питания"
                    limits.append(f"{label} — мало {missing} для вывода об устойчивой динамике.")
        if source == "training":
            limits.append(
                "Сверьте число занятий, упражнения и оборудование. Объём не показывает интенсивность."
            )
        elif source == "body":
            limits.append(
                "На среднее могут влиять отдельные необычные замеры. Сверьте даты и значения."
            )
        if metric.previous is None or metric.current is None or metric.delta is None:
            value = metric.previous if metric.previous is not None else metric.current
            if value is None:
                continue
            text = f"{title} — {_number(value)} {unit}. Нет данных для сравнения."
        else:
            change = _number(abs(metric.delta))
            if metric.delta == 0:
                diff = "Значения совпадают."
            elif change == "0":
                diff = f"Разница меньше 0,01 {unit}."
            else:
                word = "больше" if metric.delta > 0 else "меньше"
                diff = f"В периоде Б на {change} {unit} {word}."
            text = (
                f"{title} — {_number(metric.previous)} и {_number(metric.current)} {unit}. {diff}"
            )
        if context:
            limits.append(
                "События совпали по времени с наблюдениями. Причину изменения установить нельзя."
            )
        result.append(
            Insight(
                metric=key,
                source=source,
                previous_from=previous.start,
                previous_to=previous.end,
                current_from=current.start,
                current_to=current.end,
                text=text + " " + " · ".join(coverage),
                limitations=limits,
                events=context,
            )
        )
    return result
