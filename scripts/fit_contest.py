"""Fit the rebound contest on the ten public games and store its coefficients.

Writes `src/beforethebounce/contest_coefficients.json`, which the app reads, and
prints the leave-one-game-out comparison with the former hand-set race.

    python scripts/fit_contest.py           # fit, evaluate and save
    python scripts/fit_contest.py --check   # evaluate only, do not overwrite
"""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.contest import (  # noqa: E402
    calibration_table,
    contest_data,
    evaluate,
    fit_contest,
    save_coefficients,
)
from beforethebounce.data import default_data_root  # noqa: E402
from beforethebounce.insights import load_rebound_events  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Evaluate without overwriting the stored coefficients.")
    args = parser.parse_args()
    shots, players = load_rebound_events(default_data_root(PROJECT_ROOT))
    data = contest_data(shots, players)
    coefficients = fit_contest(data)
    report = evaluate(data)
    report["calibration"] = calibration_table(data)
    print(json.dumps({"coefficients": asdict(coefficients), **report}, indent=2))
    if not args.check:
        save_coefficients(coefficients, report)
        print("Saved src/beforethebounce/contest_coefficients.json", file=sys.stderr)


if __name__ == "__main__":
    main()
