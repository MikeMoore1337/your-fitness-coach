from datetime import date
from types import SimpleNamespace

from fitminiapp_api.services.progress_insights import explain


def test_insights_filter_gap_and_preserve_sources():
    a = SimpleNamespace(
        start=date(2024, 2, 23),
        end=date(2024, 2, 29),
        measurement_days={"weight_kg": 7},
        nutrition_samples={"calories": 5},
        volume_sets=8,
    )
    b = SimpleNamespace(
        start=date(2024, 3, 8),
        end=date(2024, 3, 14),
        measurement_days={"weight_kg": 1},
        nutrition_samples={},
        volume_sets=4,
    )
    events = [
        SimpleNamespace(day=day, source="program", kind="assigned", object_id=111)
        for day in (a.end, date(2024, 3, 3), b.start)
    ]
    metrics = {
        "weight_kg": SimpleNamespace(previous=79.2, current=78.8, delta=-0.4),
        "calories": SimpleNamespace(previous=2300, current=None, delta=None),
        "volume_kg_week": SimpleNamespace(previous=30000, current=28000, delta=-2000),
    }
    weight, nutrition, volume = explain(a, b, metrics, events)
    assert (
        weight.source == "body" and weight.previous_from == a.start and weight.current_to == b.end
    )
    assert "0,4 кг меньше" in weight.text and "1 из 7" in weight.text
    assert any("мало замеров" in x for x in weight.limitations)
    assert [e.day for e in weight.events] == [a.end, b.start]
    assert any("Причину" in x for x in weight.limitations)
    assert "Нет данных для сравнения" in nutrition.text
    assert "2000 кг меньше" in volume.text
    assert any("оборудование" in x for x in volume.limitations)
    assert explain(a, b, {}, []) == []
    assert any("пересекаются" in x for x in explain(a, a, metrics, [])[0].limitations)
