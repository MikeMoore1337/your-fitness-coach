"""Fail closed unless Playwright shard receipts cover the exact collection."""

import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

if __package__:
    from scripts.ci_contract import PR_FRONTEND_E2E_SHARD_COUNT
else:
    from ci_contract import PR_FRONTEND_E2E_SHARD_COUNT


def verify(directory: Path, count: int, sha: str, run: str, attempt: str) -> tuple[int, int]:
    files = sorted(directory.glob("*/receipt.json"))
    if count < 1 or len(files) != count or not all((sha, run, attempt)):
        raise ValueError(f"Expected {count} receipts and exact run identity; found {len(files)}")
    receipts = [json.loads(path.read_text(encoding="utf-8")) for path in files]
    reference = receipts[0]["all"]
    if (
        not isinstance(reference, list)
        or not reference
        or any(not isinstance(item, str) or not item for item in reference)
        or len(reference) != len(set(reference))
    ):
        raise ValueError("Invalid, empty or duplicate collection")
    seen: set[int] = set()
    selected: list[str] = []
    skipped_total = retries_total = 0
    for receipt in receipts:
        label = receipt["shard"]
        if not isinstance(label, str) or not re.fullmatch(r"[1-9][0-9]*/[1-9][0-9]*", label):
            raise ValueError("Invalid shard label")
        number, total = map(int, label.split("/"))
        if total != count or number not in range(1, count + 1) or number in seen:
            raise ValueError("Invalid or duplicate shard")
        shard, skipped, retries = receipt["selected"], receipt["skipped"], receipt["retries"]
        durations = receipt["durations_ms"]
        if (
            receipt["all"] != reference
            or (receipt["sha"], receipt["run"], receipt["attempt"]) != (sha, run, attempt)
            or not isinstance(shard, list)
            or not shard
            or not isinstance(skipped, list)
            or len(skipped) != len(set(skipped))
            or not set(skipped).issubset(shard)
            or not isinstance(retries, int)
            or isinstance(retries, bool)
            or retries < 0
            or not isinstance(durations, dict)
            or set(durations) != set(shard)
            or any(type(value) is not int or value < 0 for value in durations.values())
        ):
            raise ValueError("Invalid shard collection, run identity or outcomes")
        seen.add(number)
        selected.extend(shard)
        skipped_total += len(skipped)
        retries_total += retries
    if Counter(selected) != Counter(reference):
        raise ValueError("Shard coverage differs from collection")
    return skipped_total, retries_total


if __name__ == "__main__":
    try:
        skipped, retries = verify(
            Path(sys.argv[1]),
            PR_FRONTEND_E2E_SHARD_COUNT,
            os.environ["GITHUB_SHA"],
            os.environ["GITHUB_RUN_ID"],
            os.environ["GITHUB_RUN_ATTEMPT"],
        )
    except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
        print(f"Playwright shard verification failed: {error}", file=sys.stderr)
        sys.exit(1)
    print(f"Playwright shard receipts verified; skipped: {skipped}; retries: {retries}")
