"""Tests of single-collection Python CI sharding."""

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from scripts import pytest_shard
from scripts.verify_pytest_shards import verify


def _invoke(value: str | None, nodeids: list[str]):
    deselected = []
    config = SimpleNamespace(
        getoption=lambda name: value if name == "--yfc-shard" else None,
        hook=SimpleNamespace(pytest_deselected=lambda *, items: deselected.extend(items)),
    )
    items = [SimpleNamespace(nodeid=nodeid) for nodeid in nodeids]
    pytest_shard.pytest_collection_modifyitems(config, items)
    return [item.nodeid for item in items], [item.nodeid for item in deselected]


def test_every_test_is_selected_exactly_once_across_five_shards() -> None:
    nodes = [f"backend/tests/test_example.py::test_{number}" for number in range(102)]
    selections = [_invoke(f"{index}/5", nodes) for index in range(1, 6)]
    assert sorted(node for selected, _ in selections for node in selected) == sorted(nodes)
    assert all(len(selected) + len(skipped) == len(nodes) for selected, skipped in selections)


def test_without_shard_no_tests_are_removed() -> None:
    nodes = ["test_a", "test_b"]
    assert _invoke(None, nodes) == (nodes, [])


@pytest.mark.parametrize("value", ["0/5", "1/0", "2/1", "1/foo", "not-a-shard"])
def test_invalid_shard_configuration_fails_closed(value: str) -> None:
    with pytest.raises(pytest.UsageError):
        _invoke(value, ["a", "b"])


def test_empty_shard_fails_closed() -> None:
    with pytest.raises(pytest.UsageError, match="Empty pytest shard"):
        _invoke("2/5", ["a"])


def test_duplicate_node_ids_fail_closed() -> None:
    with pytest.raises(pytest.UsageError, match="Duplicate pytest nodeids"):
        _invoke("1/2", ["a", "a"])


def _receipts(tmp_path, count=3):
    all_tests = [pytest_shard._digest(f"test_{index}") for index in range(max(7, 2 * count + 1))]
    for index in range(1, count + 1):
        directory = tmp_path / str(index)
        directory.mkdir()
        (directory / "receipt.json").write_text(
            json.dumps(
                {
                    "shard": f"{index}/{count}",
                    "sha": "sha",
                    "run": "123",
                    "attempt": "1",
                    "all": all_tests,
                    "selected": all_tests[index - 1 :: count],
                    "called": all_tests[index - 1 :: count],
                    "skipped": [],
                }
            ),
            encoding="utf-8",
        )


def test_receipts_cover_collection_exactly_once(tmp_path) -> None:
    _receipts(tmp_path)
    verify(tmp_path, 3, "sha", "123", "1")


@pytest.mark.parametrize("count", [6, 8])
def test_pr_shards_fail_closed_when_one_is_missing(tmp_path, count: int) -> None:
    _receipts(tmp_path, count=count)
    assert verify(tmp_path, count, "sha", "123", "1") == 0
    (tmp_path / str(count) / "receipt.json").unlink()
    with pytest.raises(ValueError, match=f"Expected {count} receipts"):
        verify(tmp_path, count, "sha", "123", "1")


@pytest.mark.parametrize(
    "corruption", ["missing", "duplicate", "selection", "collection", "outcome", "identity"]
)
def test_receipts_fail_closed_for_incomplete_or_inconsistent_shards(tmp_path, corruption) -> None:
    _receipts(tmp_path)
    receipt_path = tmp_path / "2" / "receipt.json"
    if corruption == "missing":
        receipt_path.unlink()
    else:
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if corruption == "duplicate":
            receipt["shard"] = "1/3"
        elif corruption == "selection":
            receipt["selected"] = receipt["selected"][:-1]
        elif corruption == "collection":
            receipt["all"] = receipt["all"][:-1]
        elif corruption == "identity":
            receipt["sha"] = "other"
        else:
            receipt["called"] = receipt["called"][:-1]
        receipt_path.write_text(json.dumps(receipt), encoding="utf-8")
    with pytest.raises(ValueError):
        verify(tmp_path, 3, "sha", "123", "1")


def test_receipts_report_skips_separately(tmp_path) -> None:
    _receipts(tmp_path)
    path = tmp_path / "1" / "receipt.json"
    receipt = json.loads(path.read_text(encoding="utf-8"))
    receipt["skipped"].append(receipt["called"].pop())
    path.write_text(json.dumps(receipt), encoding="utf-8")
    assert verify(tmp_path, 3, "sha", "123", "1") == 1


def test_missing_worker_receipt_fails_closed(tmp_path) -> None:
    receipt = pytest_shard.ShardReceipt(str(tmp_path / "receipt.json"))
    receipt.pytest_testnodedown(SimpleNamespace(workeroutput={}), None)
    session = SimpleNamespace(exitstatus=0)
    receipt.pytest_sessionfinish(session, 0)
    assert session.exitstatus == 1
    assert not receipt.path.exists()


def test_xdist_receipt_counts_real_subtests_as_one_node(tmp_path) -> None:
    fixture = tmp_path / "test_subtests.py"
    fixture.write_text(
        "import unittest\n"
        "class Example(unittest.TestCase):\n"
        "    def test_examples(self):\n"
        "        for value in (1, 2, 3):\n"
        "            with self.subTest(value=value):\n"
        "                self.assertGreater(value, 0)\n",
        encoding="utf-8",
    )
    receipt = tmp_path / "shard" / "receipt.json"
    env = dict(
        os.environ,
        YFC_PYTEST_SHARD_RECEIPT=str(receipt),
        GITHUB_SHA="sha",
        GITHUB_RUN_ID="123",
        GITHUB_RUN_ATTEMPT="1",
    )
    root = Path(__file__).parents[1]
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-o",
            "addopts=",
            "-o",
            f"cache_dir={tmp_path / 'cache'}",
            f"--basetemp={tmp_path / 'worker'}",
            "-p",
            "scripts.pytest_shard",
            "--yfc-shard=1/1",
            "-n",
            "1",
            str(fixture),
            "-q",
        ],
        cwd=root,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert verify(tmp_path, 1, "sha", "123", "1") == 0
