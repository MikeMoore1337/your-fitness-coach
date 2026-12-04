"""Single-collection deterministic pytest sharding for GitHub Actions.

Loaded with ``pytest -p scripts.pytest_shard --yfc-shard=1/5``.
Sharding happens during normal test collection, eliminating the separate
``pytest --collect-only`` subprocess formerly started by every CI runner.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import pytest
from _pytest.subtests import SubtestReport

_SHARD_RE = re.compile(r"([1-9][0-9]*)/([1-9][0-9]*)\Z")


def _digest(nodeid: str) -> str:
    return hashlib.sha256(nodeid.encode("utf-8")).hexdigest()


class ShardReceipt:
    """Record actual test starts and verify worker collections before writing a receipt."""

    def __init__(self, path: str) -> None:
        self.path = Path(path)
        self.collections: list[dict[str, Any] | None] = []
        self.started: list[str] = []
        self.called: list[str] = []
        self.skipped: list[str] = []

    @pytest.hookimpl(optionalhook=True)
    def pytest_testnodedown(self, node, error) -> None:
        self.collections.append(None if error else node.workeroutput.get("yfc_shard_receipt"))

    def pytest_runtest_logreport(self, report) -> None:
        # A subtest produces its own call report with the parent's nodeid.
        # Count only the enclosing test's result as the selected node.
        if isinstance(report, SubtestReport):
            return
        if report.when == "setup":
            self.started.append(_digest(report.nodeid))
        if report.skipped and report.when in {"setup", "call"}:
            self.skipped.append(_digest(report.nodeid))
        elif report.when == "call":
            self.called.append(_digest(report.nodeid))

    def pytest_sessionfinish(self, session: pytest.Session, exitstatus: int) -> None:
        if exitstatus != 0:
            return
        if (
            not self.collections
            or self.collections[0] is None
            or any(item != self.collections[0] for item in self.collections)
        ):
            print("Python shard worker collections are missing or inconsistent", file=sys.stderr)
            session.exitstatus = 1
            return
        receipt = self.collections[0]
        assert receipt is not None
        if Counter(receipt["selected"]) != Counter(self.started) or Counter(
            receipt["selected"]
        ) != Counter(self.called + self.skipped):
            print("Python shard results differ from selection", file=sys.stderr)
            session.exitstatus = 1
            return
        receipt["called"] = self.called
        receipt["skipped"] = self.skipped
        receipt["sha"] = os.environ.get("GITHUB_SHA", "")
        receipt["run"] = os.environ.get("GITHUB_RUN_ID", "")
        receipt["attempt"] = os.environ.get("GITHUB_RUN_ATTEMPT", "")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(receipt), encoding="utf-8")


def pytest_configure(config: pytest.Config) -> None:
    path = os.environ.get("YFC_PYTEST_SHARD_RECEIPT")
    if path and not hasattr(config, "workerinput"):
        config.pluginmanager.register(ShardReceipt(path), "yfc-shard-receipt")


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.getgroup("yfc").addoption(
        "--yfc-shard",
        action="store",
        default=None,
        help="Deterministic test shard index/count, e.g. 2/5.",
    )


@pytest.hookimpl(trylast=True)
def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    value = config.getoption("--yfc-shard")
    if value is None:
        return
    match = _SHARD_RE.fullmatch(value)
    if match is None:
        raise pytest.UsageError(f"Invalid --yfc-shard value: {value!r}")
    number, count = map(int, match.groups())
    if number > count:
        raise pytest.UsageError(f"Invalid --yfc-shard index: {value!r}")
    if len({item.nodeid for item in items}) != len(items):
        raise pytest.UsageError("Duplicate pytest nodeids; cannot shard safely")

    # Every xdist worker collects the same ordered node list.
    chosen = items[number - 1 :: count]
    if not chosen:
        raise pytest.UsageError(f"Empty pytest shard {value}; refusing false green")
    if hasattr(config, "workeroutput") and os.environ.get("YFC_PYTEST_SHARD_RECEIPT"):
        config.workeroutput["yfc_shard_receipt"] = {
            "shard": value,
            "all": [_digest(item.nodeid) for item in items],
            "selected": [_digest(item.nodeid) for item in chosen],
        }
    deselected = [item for index, item in enumerate(items) if index % count != number - 1]
    items[:] = chosen
    config.hook.pytest_deselected(items=deselected)
