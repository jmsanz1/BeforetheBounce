from __future__ import annotations

import numpy as np
import pandas as pd

from beforethebounce.model import FEATURE_COLUMNS, ReboundChoiceModel, choice_metrics


def synthetic_choices(shots: int = 24, options: int = 4) -> pd.DataFrame:
    rows = []
    for shot in range(shots):
        winner = shot % options
        for option in range(options):
            row = {feature: 0.0 for feature in FEATURE_COLUMNS}
            row.update(
                {
                    "shot_id": f"shot-{shot:02d}",
                    "option_id": f"option-{option}",
                    "won": float(option == winner),
                    "actual_offensive_rebound": float(winner < 2),
                    "offense": float(option < 2),
                    "team_offense_option": 0.0,
                    "distance_to_hoop_m": float(option + (0 if option == winner else 2)),
                }
            )
            rows.append(row)
    return pd.DataFrame(rows)


def test_choice_probabilities_sum_to_one() -> None:
    choices = synthetic_choices()
    model = ReboundChoiceModel(iterations=100).fit(choices)
    prediction = model.predict(choices)
    sums = prediction.groupby("shot_id")["probability"].sum().to_numpy()
    assert np.allclose(sums, 1.0)


def test_metrics_are_finite() -> None:
    choices = synthetic_choices()
    prediction = ReboundChoiceModel(iterations=100).fit(choices).predict(choices)
    metrics = choice_metrics(prediction)
    assert all(np.isfinite(value) for value in metrics.values())

