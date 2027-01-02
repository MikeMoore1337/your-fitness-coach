"""Validate the #1997 matrix and print grouped results without loading Playwright."""

import itertools
import json
import statistics
import sys
from pathlib import Path


def report(path: Path) -> None:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8-sig").splitlines()]
    dimensions = ("engine", "theme", "width", "n", "scenario")
    cells = {}
    records = {}
    for key in itertools.product(
        ("chromium", "webkit"), ("light", "dark"), (393, 1440, 1920), (3, 10, 30, 100), range(1, 6)
    ):
        engine, theme, width, _, _ = key
        repeats = 1 if width == 1920 else 5 if (engine, theme) == ("chromium", "light") else 2
        cells[key] = dict.fromkeys(range(1, repeats + 1))
    if len({r["sha"] for r in rows}) != 1:
        raise ValueError("Mixed or absent builds")
    for row in rows:
        key = tuple(row[d] for d in dimensions)
        cell = cells[key]
        rep = row["rep"]
        if cell[rep] is not None:
            raise ValueError(f"Duplicate {key} {rep}")
        cell[rep] = row
        if row["height"] != {393: 852, 1440: 1000, 1920: 1080}[row["width"]] or row["touch"] != (
            row["width"] == 393
        ):
            raise ValueError("Viewport mismatch")
        if row["status"] == "FAIL" and row.get("error"):
            continue
        required = ["client", "target"]
        if row["scenario"] in (2, 5):
            required.append("week")
        if row["scenario"] == 2:
            required.append("recipient")
        if row["status"] != "PASS" or row["ms"] <= 0 or not all(row[k] is True for k in required):
            raise ValueError(f"Unsupported success {key}")
        target = (row["n"], row["scenario"])
        if records.setdefault(target, row["record"]) != row["record"]:
            raise ValueError(f"Changed record {key}")
    print(
        "| Движок | Тема | Ширина | Набор | Сценарий | Успех / всего | Медиана, мс | Мин–макс | >2× | Прокрутка, px | Запросы |"
    )
    print("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for key, cell in cells.items():
        if None in cell.values():
            raise ValueError(f"Missing attempt {key}")
        ok = [r for r in cell.values() if r["status"] == "PASS"]
        times = [r["ms"] for r in ok]
        med = statistics.median(times) if times else None
        stats = (
            [
                med,
                f"{min(times)}–{max(times)}",
                sum(x > 2 * med for x in times),
                *(statistics.median(r[k] for r in ok) for k in ("scroll", "requests")),
            ]
            if times
            else ["—"] * 5
        )
        print("| " + " | ".join(map(str, (*key, f"{len(ok)}/{len(cell)}", *stats))) + " |")


if __name__ == "__main__":
    report(Path(sys.argv[1]))
