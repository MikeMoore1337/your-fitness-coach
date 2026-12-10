import math
from pathlib import Path
from unittest.mock import patch

import analyze_ree_1610 as analysis
import pytest


def test_yfc_known_cases_and_rounding():
    assert analysis.yfc("M", 30, 175, 75) == 1699
    assert analysis.yfc("F", 30, 175, 75) == 1533


def test_metrics_on_hand_computed_values():
    rows = [
        {"sex": "M", "age": 30.0, "height": 175.0, "weight": 75.0, "ffm": 60.0, "measured": 1699.0},
        {"sex": "F", "age": 30.0, "height": 175.0, "weight": 75.0, "ffm": 60.0, "measured": 1700.0},
    ]
    m = analysis.metric(rows, "YFC")
    assert m["n"] == 2
    assert m["mae"] == 83.5
    assert m["bias"] == -83.5
    assert m["mdape_pct"] == pytest.approx((0 + 167 / 1700 * 100) / 2)
    assert m["within10_pct"] == 100
    assert m["rmse"] == pytest.approx(167 / math.sqrt(2))


def test_10_percent_boundary_and_paired_resampling():
    r = {
        "sex": "M",
        "age": 30.0,
        "height": 175.0,
        "weight": 75.0,
        "ffm": 60.0,
        "measured": 1699 / 1.1,
    }
    assert analysis.metric([r], "YFC")["within10_pct"] == 100
    intervals, paired = analysis.bootstrap([r])
    assert intervals["YFC"]["mae"][0] == pytest.approx(intervals["YFC"]["mae"][1])
    assert paired["Harris-Benedict revised"][0] == pytest.approx(
        paired["Harris-Benedict revised"][1]
    )


def test_checksum_fails_closed(tmp_path: Path):
    p = tmp_path / "wrong.xls"
    p.write_bytes(b"wrong input")
    with pytest.raises(ValueError, match="checksum"):
        analysis.load_data(p)


def test_missing_ffm_does_not_remove_primary_ree(tmp_path: Path):
    class Sheet:
        nrows = 2

        def row_values(self, i):
            return (
                [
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
                if i == 0
                else ["one", "M", 30, 175, 75, "", "", "", "", 1700, "", "", "", ""]
            )

    class Book:
        def sheet_by_name(self, name):
            assert name == "DATA"
            return Sheet()

    p = tmp_path / "sample.xls"
    p.write_bytes(b"fixture")
    with (
        patch.object(analysis, "SHA", __import__("hashlib").sha256(b"fixture").hexdigest()),
        patch.object(analysis.xlrd, "open_workbook", return_value=Book()),
    ):
        rows, counts = analysis.load_data(p)
    assert len(rows) == 1 and rows[0]["ffm"] is None
    assert counts["ffm_invalid_excluded_from_paired"] == 1
    assert analysis.metric(rows, "YFC")["n"] == 1
