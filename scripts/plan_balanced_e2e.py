"""Build a Playwright shard from native shards of measured test groups."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
REPORTER = ROOT / "scripts" / "playwright_balanced_reporter.cjs"
STRATA = {
    "video": ("active-workout-experience.spec.ts",),
    "workflows": ("app.spec.ts", "coach-workspace.spec.ts"),
    "nutrition": (
        "nutrition-diary.spec.ts",
        "landing-production.spec.ts",
        "landing-v14.spec.ts",
    ),
    "progress": ("progress-experience.spec.ts", "demo-mode.spec.ts"),
    "audit": ("final-ux-closeout.spec.ts", "ui-quality-gate.spec.ts"),
}
# These independent describe groups dominated an otherwise balanced CI shard.
HEAVY_GROUPS = {
    "preview": ("[chromium] › app.spec.ts › универсальная геометрия предпросмотра #1185",),
    "completion": ("[chromium] › active-workout-experience.spec.ts › #1001 completion navigation",),
    "keyboard": (
        "[chromium] › active-workout-experience.spec.ts › #1001 keyboard input stability",
    ),
}
# Rotations are a scheduling heuristic measured against two full PR runs.
# Every group still uses each native shard exactly once.
OFFSETS = {
    "workflows": 1,
    "nutrition": 2,
    "progress": 2,
    "audit": 2,
    "preview": 3,
    "completion": 2,
    "keyboard": 3,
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


def main(shard: str, directory: Path) -> None:
    if not re.fullmatch(r"[1-9][0-9]*/[1-9][0-9]*", shard):
        raise ValueError("Invalid shard")
    number, count = map(int, shard.split("/"))
    if number > count:
        raise ValueError("Invalid shard")

    def native_shard(label: str) -> str:
        return f"{(number - 1 + OFFSETS.get(label, 0)) % count + 1}/{count}"

    directory.mkdir(parents=True, exist_ok=True)
    all_tests = collect(directory, "all")
    selected: list[dict] = []
    counts: dict[str, int] = {}
    heavy_list = directory / "heavy-groups.txt"
    heavy_list.write_text(
        "\n".join(selector for selectors in HEAVY_GROUPS.values() for selector in selectors) + "\n",
        encoding="utf-8",
    )
    for label, files in STRATA.items():
        file_list = directory / f"{label}-files.txt"
        file_list.write_text("\n".join(files) + "\n", encoding="utf-8")
        group = collect(
            directory,
            label,
            f"--shard={native_shard(label)}",
            f"--test-list={file_list}",
            f"--test-list-invert={heavy_list}",
        )
        selected.extend(group)
        counts[label] = len(group)
    for label, selectors in HEAVY_GROUPS.items():
        group_list = directory / f"{label}-group.txt"
        group_list.write_text("\n".join(selectors) + "\n", encoding="utf-8")
        group = collect(
            directory, label, f"--shard={native_shard(label)}", f"--test-list={group_list}"
        )
        selected.extend(group)
        counts[label] = len(group)
    strata_list = directory / "strata-files.txt"
    strata_list.write_text(
        "\n".join(file for files in STRATA.values() for file in files) + "\n", encoding="utf-8"
    )
    other = collect(directory, "other", f"--shard={shard}", f"--test-list-invert={strata_list}")
    selected.extend(other)
    counts["other"] = len(other)
    all_ids = test_ids(all_tests)
    selected_ids = test_ids(selected)
    if not all_ids or not selected_ids or not set(selected_ids).issubset(all_ids):
        raise ValueError("Empty or inconsistent Playwright shard plan")
    selectors = [test_selector(test) for test in selected]
    if len(selectors) != len(set(selectors)):
        raise ValueError("Duplicate Playwright selectors")
    (directory / "selected.txt").write_text("\n".join(selectors) + "\n", encoding="utf-8")
    (directory / "plan.json").write_text(
        json.dumps({"shard": shard, "all": all_ids, "selected": selected_ids}), encoding="utf-8"
    )
    print(f"Balanced Playwright {shard}: {counts}; {len(all_ids)} total")


if __name__ == "__main__":
    try:
        main(sys.argv[1], Path(os.environ["YFC_E2E_DIR"]).resolve())
    except (IndexError, KeyError, OSError, TypeError, ValueError) as error:
        print(f"Balanced Playwright planning failed: {error}", file=sys.stderr)
        sys.exit(1)
