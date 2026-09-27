"""Leave-one-game-out validation for the rebound choice model."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import build_choice_dataset, default_data_root  # noqa: E402
from beforethebounce.model import ReboundChoiceModel, choice_metrics  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", action="store_true", help="Print the reproducible report as JSON.")
    args = parser.parse_args()
    data_root = default_data_root(PROJECT_ROOT)
    choices = build_choice_dataset(data_root)
    reports = []
    for game_id in sorted(choices["game_id"].unique()):
        train = choices[choices["game_id"] != game_id]
        test = choices[choices["game_id"] == game_id]
        model = ReboundChoiceModel(iterations=700).fit(train)
        metrics = choice_metrics(model.predict(test))
        option_counts = test.groupby("shot_id")["option_id"].count().to_numpy(dtype=float)
        train_orb_rate = float(train.groupby("shot_id")["actual_offensive_rebound"].first().mean())
        test_orb = test.groupby("shot_id")["actual_offensive_rebound"].first().to_numpy(dtype=float)
        reports.append({
            "game_id": int(game_id),
            "shots": int(test["shot_id"].nunique()),
            **metrics,
            "uniform_choice_log_loss": float(np.log(option_counts).mean()),
            "uniform_top_one_accuracy": float((1.0 / option_counts).mean()),
            "baseline_team_orb_brier": float(((test_orb - train_orb_rate) ** 2).mean()),
        })
    report = pd.DataFrame(reports)
    weights = report["shots"].to_numpy(dtype=float)
    metric_columns = [column for column in report.columns if column not in {"game_id", "shots"}]
    weighted = {column: float(np.average(report[column], weights=weights)) for column in metric_columns}
    payload = {
        "method": "leave-one-game-out",
        "games": int(len(report)),
        "shots": int(report["shots"].sum()),
        "weighted": weighted,
        "perGame": report.to_dict(orient="records"),
    }
    if args.json:
        print(json.dumps(payload, indent=2))
        return
    print(report.to_string(index=False, float_format=lambda value: f"{value:.4f}"))
    print("\nMean by held-out game")
    print(report.drop(columns=["game_id"]).mean().to_string(float_format=lambda value: f"{value:.4f}"))
    print("\nWeighted across held-out shots")
    print(pd.Series(weighted).to_string(float_format=lambda value: f"{value:.4f}"))


if __name__ == "__main__":
    main()
