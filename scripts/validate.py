"""Leave-one-game-out validation for the rebound choice model."""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import build_choice_dataset, default_data_root  # noqa: E402
from beforethebounce.model import ReboundChoiceModel, choice_metrics  # noqa: E402


def main() -> None:
    data_root = default_data_root(PROJECT_ROOT)
    choices = build_choice_dataset(data_root)
    reports = []
    for game_id in sorted(choices["game_id"].unique()):
        train = choices[choices["game_id"] != game_id]
        test = choices[choices["game_id"] == game_id]
        model = ReboundChoiceModel(iterations=700).fit(train)
        metrics = choice_metrics(model.predict(test))
        reports.append({"game_id": game_id, "shots": test["shot_id"].nunique(), **metrics})
    report = pd.DataFrame(reports)
    print(report.to_string(index=False, float_format=lambda value: f"{value:.4f}"))
    print("\nMean by held-out game")
    print(report.drop(columns=["game_id"]).mean().to_string(float_format=lambda value: f"{value:.4f}"))


if __name__ == "__main__":
    main()

