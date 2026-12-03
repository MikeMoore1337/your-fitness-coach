import json
from collections import Counter
from pathlib import Path

import pytest
from scripts import plan_balanced_e2e
from scripts.plan_balanced_e2e import test_selector as make_test_selector
from scripts.verify_balanced_e2e import verify


def receipts(root: Path, count: int = 5) -> list[dict]:
    result = []
    all_tests = [chr(ord("a") + index) for index in range(count)]
    for index in range(1, count + 1):
        value = {
            "shard": f"{index}/{count}",
            "sha": "sha",
            "run": "123",
            "attempt": "1",
            "all": all_tests,
            "selected": [chr(ord("a") + index - 1)],
            "skipped": [],
            "retries": 0,
            "durations_ms": {chr(ord("a") + index - 1): 100},
        }
        result.append(value)
        write_receipt(root, index, value)
    return result


def test_eight_pr_shards_fail_closed_when_one_is_missing(tmp_path: Path) -> None:
    receipts(tmp_path, 8)
    assert verify(tmp_path, 8, "sha", "123", "1") == (0, 0)
    (tmp_path / "8" / "receipt.json").unlink()
    with pytest.raises(ValueError, match="Expected 8 receipts"):
        verify(tmp_path, 8, "sha", "123", "1")


def write_receipt(root: Path, index: int, value: dict) -> None:
    directory = root / str(index)
    directory.mkdir(exist_ok=True)
    (directory / "receipt.json").write_text(json.dumps(value), encoding="utf-8")


def test_receipts_require_exact_once_coverage_and_run_identity(tmp_path: Path) -> None:
    values = receipts(tmp_path)
    assert verify(tmp_path, 5, "sha", "123", "1") == (0, 0)
    values[1]["selected"] = ["a"]
    values[1]["durations_ms"] = {"a": 100}
    write_receipt(tmp_path, 2, values[1])
    with pytest.raises(ValueError, match="coverage"):
        verify(tmp_path, 5, "sha", "123", "1")
    values[1]["selected"] = ["b"]
    values[1]["durations_ms"] = {"b": 100}
    values[1]["sha"] = "other"
    write_receipt(tmp_path, 2, values[1])
    with pytest.raises(ValueError, match="identity"):
        verify(tmp_path, 5, "sha", "123", "1")


def test_receipts_fail_on_missing_shard_and_bad_outcomes(tmp_path: Path) -> None:
    values = receipts(tmp_path)
    (tmp_path / "5" / "receipt.json").unlink()
    with pytest.raises(ValueError, match="Expected"):
        verify(tmp_path, 5, "sha", "123", "1")
    values[4]["skipped"] = ["a"]
    write_receipt(tmp_path, 5, values[4])
    with pytest.raises(ValueError, match="outcomes"):
        verify(tmp_path, 5, "sha", "123", "1")


def test_receipts_fail_when_test_timings_are_incomplete(tmp_path: Path) -> None:
    values = receipts(tmp_path)
    values[0]["durations_ms"] = {}
    write_receipt(tmp_path, 1, values[0])
    with pytest.raises(ValueError, match="outcomes"):
        verify(tmp_path, 5, "sha", "123", "1")


def test_selector_preserves_nested_titles_and_rejects_delimiters() -> None:
    test = {
        "file": "example.spec.ts",
        "titlePath": ["", "chromium", "example.spec.ts", "group", "works"],
    }
    assert make_test_selector(test) == "[chromium] › example.spec.ts › group › works"
    test["titlePath"][-1] = "ambiguous › title"
    with pytest.raises(ValueError, match="unambiguously"):
        make_test_selector(test)


def test_pr_plan_moves_complete_groups_and_preserves_every_native_test(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def case(identifier: str, file: str, *titles: str) -> dict:
        return {
            "id": identifier,
            "file": file,
            "titlePath": ["", "chromium", file, *titles, identifier],
        }

    native = {str(shard): [case(str(shard), "other.spec.ts")] for shard in range(1, 9)}
    preview = "универсальная геометрия предпросмотра #1185"
    native["1"].extend(
        [
            case("preview", "app.spec.ts", preview),
            case("preview-nested", "app.spec.ts", preview, "nested"),
            case("app-serial", "app.spec.ts", "another suite"),
        ]
    )
    native["8"].extend(
        [case("light", "final-ux-closeout.spec.ts"), case("dark", "final-ux-closeout.spec.ts")]
    )
    all_tests = [test for tests in native.values() for test in tests]

    def collect(_directory: Path, _label: str, *args: str) -> list[dict]:
        return native[args[0].removeprefix("--shard=").split("/")[0]] if args else all_tests

    monkeypatch.setattr(plan_balanced_e2e, "collect", collect)
    planned = {}
    for shard in native:
        directory = tmp_path / shard
        plan_balanced_e2e.main(f"{shard}/8", directory)
        planned[shard] = json.loads((directory / "plan.json").read_text())["selected"]
    assert planned["1"] == ["1", "app-serial"]
    assert planned["4"] == ["4", "preview", "preview-nested"]
    assert planned["5"] == ["5", "dark", "light"]
    assert Counter(test_id for ids in planned.values() for test_id in ids) == Counter(
        test["id"] for test in all_tests
    )

    directory = tmp_path / "scheduled"
    plan_balanced_e2e.main("1/5", directory)
    assert json.loads((directory / "plan.json").read_text())["selected"] == [
        "1",
        "app-serial",
        "preview",
        "preview-nested",
    ]
