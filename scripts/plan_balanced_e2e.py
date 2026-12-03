"""Record the full Playwright collection and one deterministic PR shard."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
REPORTER = ROOT / "scripts" / "playwright_balanced_reporter.cjs"

# Whole files and the #1185 describe block stay together. The eight-shard layout
# uses test durations measured in all three attempts of Actions run 47090873833.
PR_FILE_SHARDS = {
    "final-ux-closeout.spec.ts": 5,
    "project-icons.spec.ts": 1,
    "task-294-mobile-first-ux.spec.ts": 3,
    "task-295-today-daily-snapshot.spec.ts": 2,
    "typography-system.spec.ts": 1,
    "ui-backlog-869-870.spec.ts": 2,
    "workout-copy.spec.ts": 3,
}


def collect(directory: Path, label: str, *args: str) -> list[dict]:
    destination = directory / f"{label}.json"
    destination.unlink(missing_ok=True)
    env = os.environ.copy()
    env.pop("YFC_E2E_RECEIPT_REPORTER", None)
    env["YFC_E2E_COLLECTION_FILE"] = str(destination)
    env["PW_EXTERNAL_SERVER"] = "1"
    command = [
        "node",
        str(FRONTEND / "node_modules" / "@playwright" / "test" / "cli.js"),
        "test",
        "--list",
        f"--reporter={REPORTER}",
        *args,
    ]
    result = subprocess.run(command, cwd=FRONTEND, env=env, capture_output=True, text=True)
    if result.returncode or not destination.is_file():
        raise ValueError(
            f"Playwright collection {label} failed: {(result.stderr or result.stdout)[-4000:]}"
        )
    tests = json.loads(destination.read_text(encoding="utf-8"))
    if not isinstance(tests, list):
        raise ValueError(f"Invalid collection {label}")
    return tests


def test_ids(tests: list[dict]) -> list[str]:
    ids = [test["id"] for test in tests]
    if not all(isinstance(item, str) and item for item in ids) or len(ids) != len(set(ids)):
        raise ValueError("Invalid or duplicated Playwright test IDs")
    return sorted(ids)


def test_selector(test: dict) -> str:
    titles = test["titlePath"]
    if (
        not isinstance(titles, list)
        or len(titles) < 4
        or titles[0] != ""
        or titles[2] != test["file"]
        or any(not isinstance(item, str) or any(c in item for c in "›\r\n") for item in titles)
    ):
        raise ValueError("Cannot represent test unambiguously in a Playwright test list")
    return " › ".join([f"[{titles[1]}]", titles[2], *titles[3:]])


def assigned_pr_shard(test: dict) -> int | None:
    if test["file"] == "app.spec.ts" and test["titlePath"][3:4] == [
        "универсальная геометрия предпросмотра #1185"
    ]:
        return 4
    return PR_FILE_SHARDS.get(test["file"])


def main(shard: str, directory: Path) -> None:
    if not re.fullmatch(r"[1-9][0-9]*/[1-9][0-9]*", shard):
        raise ValueError("Invalid shard")
    number, count = map(int, shard.split("/"))
    if number > count:
        raise ValueError("Invalid shard")

    directory.mkdir(parents=True, exist_ok=True)
    all_tests = collect(directory, "all")
    selected = collect(directory, "selected", f"--shard={shard}")
    all_ids = test_ids(all_tests)
    selected_ids = test_ids(selected)
    if not all_ids or not selected_ids or not set(selected_ids).issubset(all_ids):
        raise ValueError("Empty or inconsistent Playwright shard plan")
    if count == 8:
        selected = [test for test in selected if assigned_pr_shard(test) is None]
        selected.extend(test for test in all_tests if assigned_pr_shard(test) == number)
        selected_ids = test_ids(selected)
        if not selected_ids:
            raise ValueError("Empty balanced Playwright shard plan")
    selectors = [test_selector(test) for test in selected]
    if len(selectors) != len(set(selectors)):
        raise ValueError("Duplicate Playwright selectors")
    (directory / "selected.txt").write_text("\n".join(selectors) + "\n", encoding="utf-8")
    (directory / "plan.json").write_text(
        json.dumps({"shard": shard, "all": all_ids, "selected": selected_ids}), encoding="utf-8"
    )
    print(f"Playwright {shard}: {len(selected_ids)} selected; {len(all_ids)} total")


if __name__ == "__main__":
    try:
        main(sys.argv[1], Path(os.environ["YFC_E2E_DIR"]).resolve())
    except (IndexError, KeyError, OSError, TypeError, ValueError) as error:
        print(f"Balanced Playwright planning failed: {error}", file=sys.stderr)
        sys.exit(1)
