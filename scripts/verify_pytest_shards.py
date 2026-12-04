"""Verify actual Python shard receipts before the required CI result."""

import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

if __package__:
    from scripts.ci_contract import PR_PYTHON_TEST_SHARD_COUNT
else:
    from ci_contract import PR_PYTHON_TEST_SHARD_COUNT

_DIGEST = re.compile(r"[0-9a-f]{64}\Z")


def verify(directory: Path, count: int, sha: str, run: str, attempt: str) -> int:
    files = sorted(directory.glob("*/receipt.json"))
    if count < 1 or len(files) != count or not all((sha, run, attempt)):
        raise ValueError(f"Expected {count} receipts and exact run identity; found {len(files)}")
    receipts = [json.loads(path.read_text(encoding="utf-8")) for path in files]
    reference = receipts[0]["all"]
    if (
        not isinstance(reference, list)
        or not reference
        or any(not isinstance(item, str) or not _DIGEST.fullmatch(item) for item in reference)
        or len(reference) != len(set(reference))
    ):
        raise ValueError("Invalid, empty or duplicate collection")
    seen: set[int] = set()
    selected: list[str] = []
    skipped_total = 0
    for receipt in receipts:
        label = receipt["shard"]
        if not isinstance(label, str) or not re.fullmatch(r"[1-9][0-9]*/[1-9][0-9]*", label):
            raise ValueError("Invalid shard label")
        number, total = map(int, label.split("/"))
        if total != count or number not in range(1, count + 1) or number in seen:
            raise ValueError("Invalid or duplicate shard")
        if (receipt["sha"], receipt["run"], receipt["attempt"]) != (sha, run, attempt):
            raise ValueError("Shard run identity differs")
        expected = reference[number - 1 :: count]
        if not expected or receipt["all"] != reference or receipt["selected"] != expected:
            raise ValueError("Shard collection or selection differs")
        called, skipped = receipt["called"], receipt["skipped"]
        if not isinstance(called, list) or not isinstance(skipped, list):
            raise ValueError("Missing shard outcomes")
        if Counter(called + skipped) != Counter(expected):
            raise ValueError("Shard outcomes differ from selection")
        skipped_total += len(skipped)
        seen.add(number)
        selected.extend(expected)
    if Counter(selected) != Counter(reference):
        raise ValueError("Shard coverage differs from collection")
    return skipped_total


if __name__ == "__main__":
    try:
        skipped = verify(
            Path(sys.argv[1]),
            PR_PYTHON_TEST_SHARD_COUNT,
            os.environ["GITHUB_SHA"],
            os.environ["GITHUB_RUN_ID"],
            os.environ["GITHUB_RUN_ATTEMPT"],
        )
    except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
        print(f"Python shard verification failed: {error}", file=sys.stderr)
        sys.exit(1)
    print(f"Python shard receipts verified; skipped tests: {skipped}")
