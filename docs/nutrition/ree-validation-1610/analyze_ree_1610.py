"""Independent EVOBREATH 2015 evaluation. See protocol before running."""

import argparse
import csv
import hashlib
import math
import random
import statistics as st
from collections import Counter
from pathlib import Path
from xml.sax.saxutils import escape

import xlrd

SHA = "51b42232fd63e15f2566f1d1053c92fe2de88477c3c4f14ce95fdc75784c58da"
MODELS = ("YFC", "Harris-Benedict revised", "Cunningham 1980")


def yfc(sex, age, height, weight):
    return max(
        0, math.floor(10 * weight + 6.25 * height - 5 * age + (5 if sex == "M" else -161) + 0.5)
    )


def predictions(row):
    sex, age, height, weight, ffm = (row[k] for k in ("sex", "age", "height", "weight", "ffm"))
    hb = (
        88.362 + 13.397 * weight + 4.799 * height - 5.677 * age
        if sex == "M"
        else 447.593 + 9.247 * weight + 3.098 * height - 4.330 * age
    )
    return {
        "YFC": yfc(sex, age, height, weight),
        "Harris-Benedict revised": hb,
        "Cunningham 1980": 500 + 22 * ffm if ffm is not None else None,
    }


def load_data(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA:
        raise ValueError("Dataset checksum mismatch")
    sheet = xlrd.open_workbook(str(path)).sheet_by_name("DATA")
    header = sheet.row_values(0)
    expected = [
        "ID",
        "Sex",
        "Age",
        "Height",
        "Weight",
        "FL",
        "BIL",
        "FM",
        "FFM",
        "RMR",
        "EE_WW00",
        "EE_WW05",
        "EE_WW10",
        "EE_WW15",
    ]
    if header != expected:
        raise ValueError("Unexpected data schema")
    rows, counts, ids = [], Counter(), set()
    for i in range(1, sheet.nrows):
        raw = dict(zip(header, sheet.row_values(i), strict=False))
        ident = str(raw["ID"]).strip()
        if not ident or ident in ids:
            raise ValueError("Missing or repeated participant ID")
        ids.add(ident)
        try:
            sex = str(raw["Sex"]).strip()
            age, h, w, measured = (float(raw[k]) for k in ("Age", "Height", "Weight", "RMR"))
            if sex not in ("M", "F") or not all(math.isfinite(x) for x in (age, h, w, measured)):
                raise ValueError("invalid sex or non-finite numeric input")
            if not (
                18 <= age <= 100
                and age.is_integer()
                and 100 <= h <= 250
                and 20 <= w <= 350
                and measured > 0
            ):
                raise ValueError("invalid input range")
        except ValueError, TypeError:
            counts["excluded_invalid_or_missing"] += 1
            continue
        try:
            ffm = float(raw["FFM"])
            if not math.isfinite(ffm) or not 0 < ffm <= w:
                raise ValueError("invalid FFM")
        except ValueError, TypeError:
            counts["ffm_invalid_excluded_from_paired"] += 1
            ffm = None
        rows.append(
            {"sex": sex, "age": age, "height": h, "weight": w, "ffm": ffm, "measured": measured}
        )
    counts["total"] = sheet.nrows - 1
    counts["included"] = len(rows)
    if not rows:
        raise ValueError("No eligible observations")
    return rows, counts


def metric(rows, model):
    errors = [predictions(r)[model] - r["measured"] for r in rows]
    ape = [abs(e) / r["measured"] for e, r in zip(errors, rows, strict=False)]
    result = {
        "n": len(rows),
        "mae": st.fmean(map(abs, errors)),
        "mdape_pct": 100 * st.median(ape),
        "bias": st.fmean(errors),
        "rmse": math.sqrt(st.fmean(e * e for e in errors)),
    }
    for threshold in (5, 10, 15, 20):
        limit = threshold / 100
        result[f"within{threshold}_pct"] = (
            100
            * sum(x <= limit or math.isclose(x, limit, rel_tol=0, abs_tol=1e-12) for x in ape)
            / len(ape)
        )
    return result


def interval(xs):
    xs = sorted(xs)
    return [xs[int(0.025 * (len(xs) - 1))], xs[int(0.975 * (len(xs) - 1))]]


def bootstrap(rows, models=MODELS):
    rng = random.Random(1610)
    stats = {m: {k: [] for k in ("mae", "mdape_pct", "bias", "within10_pct")} for m in models}
    paired = {m: [] for m in models if m != "YFC"}
    for _ in range(5000):
        sample = [rows[rng.randrange(len(rows))] for _ in rows]
        result = {m: metric(sample, m) for m in models}
        for m in models:
            for k in stats[m]:
                stats[m][k].append(result[m][k])
        for m in paired:
            paired[m].append(result[m]["mae"] - result["YFC"]["mae"])
    return (
        {m: {k: interval(v) for k, v in values.items()} for m, values in stats.items()},
        {m: interval(v) for m, v in paired.items()},
    )


def svg_scatter(path, title, xs, ys, xlabel, ylabel, identity=False, lines=()):
    width, height = 650, 440
    left, right, top, bottom = 70, 25, 45, 60
    xmin, xmax = min(xs), max(xs)
    ymin, ymax = min(ys), max(ys)
    if identity:
        xmin, ymin = min(xmin, ymin), min(xmin, ymin)
        xmax, ymax = max(xmax, ymax), max(xmax, ymax)
    ymin = min([ymin, *list(lines)])
    ymax = max([ymax, *list(lines)])
    if xmax == xmin:
        xmax += 1
    if ymax == ymin:
        ymax += 1
    dx = (xmax - xmin) * 0.05
    dy = (ymax - ymin) * 0.08
    xmin -= dx
    xmax += dx
    ymin -= dy
    ymax += dy

    def xp(x):
        return left + (x - xmin) / (xmax - xmin) * (width - left - right)

    def yp(y):
        return height - bottom - (y - ymin) / (ymax - ymin) * (height - top - bottom)

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<rect width="100%" height="100%" fill="white"/><g fill="#17202a" font-family="Arial" font-size="13">',
        f'<text x="{width / 2}" y="24" text-anchor="middle" font-size="16">{escape(title)}</text>',
        f'<path d="M {left} {top} V {height - bottom} H {width - right}" stroke="#34495e" fill="none"/>',
    ]
    for i in range(6):
        x = xmin + (xmax - xmin) * i / 5
        y = ymin + (ymax - ymin) * i / 5
        out += [
            f'<text x="{xp(x):.1f}" y="{height - bottom + 19}" text-anchor="middle">{x:.0f}</text>',
            f'<text x="{left - 8}" y="{yp(y) + 4:.1f}" text-anchor="end">{y:.0f}</text>',
        ]
    if identity:
        out.append(
            f'<path d="M {xp(xmin):.1f} {yp(xmin):.1f} L {xp(xmax):.1f} {yp(xmax):.1f}" stroke="#777" stroke-dasharray="5,4"/>'
        )
    for line in lines:
        out.append(
            f'<path d="M {left} {yp(line):.1f} H {width - right}" stroke="#b00020" stroke-dasharray="5,4"/>'
        )
    out += [
        f'<circle cx="{xp(x):.1f}" cy="{yp(y):.1f}" r="3" fill="#2563a6" fill-opacity=".7"/>'
        for x, y in zip(xs, ys, strict=False)
    ]
    out += [
        f'<text x="{width / 2}" y="{height - 9}" text-anchor="middle">{escape(xlabel)}</text>',
        f'<text transform="translate(17 {height / 2}) rotate(-90)" text-anchor="middle">{escape(ylabel)}</text></g></svg>',
    ]
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


def plots(rows, out):
    measured = [r["measured"] for r in rows]
    predicted = [predictions(r)["YFC"] for r in rows]
    error = [p - m for p, m in zip(predicted, measured, strict=False)]
    ape = [abs(e) / m * 100 for e, m in zip(error, measured, strict=False)]
    mean = st.fmean(error)
    sd = st.stdev(error)
    svg_scatter(
        out / "measured-predicted.svg",
        "Measured vs YFC",
        measured,
        predicted,
        "Measured RMR (kcal/day)",
        "YFC (kcal/day)",
        True,
    )
    svg_scatter(
        out / "errors.svg",
        "Error distribution (sorted)",
        list(range(1, len(error) + 1)),
        sorted(error),
        "Rank",
        "Predicted minus measured (kcal/day)",
        lines=(0,),
    )
    svg_scatter(
        out / "absolute-percent-error.svg",
        "Absolute percentage error",
        list(range(1, len(ape) + 1)),
        sorted(ape),
        "Rank",
        "Absolute percentage error (%)",
        lines=(10,),
    )
    svg_scatter(
        out / "bland-altman.svg",
        "Bland–Altman: bias and 95% limits",
        [(p + m) / 2 for p, m in zip(predicted, measured, strict=False)],
        error,
        "Mean of predicted and measured (kcal/day)",
        "Predicted minus measured (kcal/day)",
        lines=(mean, mean - 1.96 * sd, mean + 1.96 * sd),
    )
    svg_scatter(
        out / "error-by-weight.svg",
        "Error vs weight",
        [r["weight"] for r in rows],
        error,
        "Weight (kg)",
        "Predicted minus measured (kcal/day)",
        lines=(0,),
    )
    svg_scatter(
        out / "error-by-measured.svg",
        "Error vs measured RMR",
        measured,
        error,
        "Measured RMR (kcal/day)",
        "Predicted minus measured (kcal/day)",
        lines=(0,),
    )


def main():
    p = argparse.ArgumentParser()
    p.add_argument("xls", type=Path)
    p.add_argument("out", type=Path)
    a = p.parse_args()
    rows, counts = load_data(a.xls)
    a.out.mkdir(parents=True, exist_ok=True)
    pair_rows = [r for r in rows if r["ffm"] is not None]
    intervals, paired = bootstrap(pair_rows)
    primary_intervals, _ = bootstrap(rows, ("YFC",))
    with (a.out / "aggregate.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=[
                "model",
                "n",
                "mae",
                "mdape_pct",
                "bias",
                "rmse",
                "within5_pct",
                "within10_pct",
                "within15_pct",
                "within20_pct",
            ],
        )
        writer.writeheader()
        writer.writerow({"model": "YFC primary", **metric(rows, "YFC")})
        for model in MODELS:
            writer.writerow({"model": model + " paired", **metric(pair_rows, model)})
    import json

    groups = {
        "men": [r for r in rows if r["sex"] == "M"],
        "women": [r for r in rows if r["sex"] == "F"],
    }
    for label, lo, hi in [
        ("bmi_under_25", 0, 25),
        ("bmi_25_to_30", 25, 30),
        ("bmi_30_plus", 30, float("inf")),
    ]:
        groups[label] = [r for r in rows if lo <= r["weight"] / (r["height"] / 100) ** 2 < hi]
    summary = {
        "counts": dict(counts),
        "primary_yfc": metric(rows, "YFC"),
        "primary_bootstrap_95_percent": primary_intervals["YFC"],
        "paired_models": {m: metric(pair_rows, m) for m in MODELS},
        "paired_bootstrap_95_percent": intervals,
        "paired_mae_difference_vs_yfc_95_percent": paired,
        "groups": {k: metric(v, "YFC") if v else {"n": 0} for k, v in groups.items()},
        "ranges": {
            k: [min(r[k] for r in rows), max(r[k] for r in rows)]
            for k in ("age", "weight", "height", "measured")
        },
    }
    (a.out / "summary.json").write_text(
        json.dumps(summary, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    plots(rows, a.out)
    print(json.dumps(summary, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
