from __future__ import annotations

import numpy as np
import pandas as pd

from beforethebounce.data import recompute_geometric_features


def test_geometry_uses_release_locations() -> None:
    rows = []
    positions = [(-12.0 + index, -2.0 + 0.4 * index) for index in range(10)]
    for index, (x_m, y_m) in enumerate(positions):
        rows.append(
            {
                "option_id": str(index),
                "player_id": index,
                "offense": float(index < 5),
                "shooter": float(index == 0),
                "matchup_id": index + 5 if index < 5 else index - 5,
                "x_m": x_m,
                "y_m": y_m,
                "shot_x_m": positions[0][0],
                "shot_y_m": positions[0][1],
                "shot_distance_m": 6.0,
                "three": 0.0,
                "shot_clock": 8.0,
                "contest_score": 2.0,
            }
        )
    rows.extend(
        [
            {
                "option_id": "offensive_team_rebound",
                "player_id": np.nan,
                "offense": 0.0,
                "shooter": 0.0,
                "matchup_id": np.nan,
                "x_m": np.nan,
                "y_m": np.nan,
                "shot_x_m": positions[0][0],
                "shot_y_m": positions[0][1],
                "shot_distance_m": 6.0,
                "three": 0.0,
                "shot_clock": 8.0,
                "contest_score": 2.0,
            },
            {
                "option_id": "defensive_team_rebound",
                "player_id": np.nan,
                "offense": 0.0,
                "shooter": 0.0,
                "matchup_id": np.nan,
                "x_m": np.nan,
                "y_m": np.nan,
                "shot_x_m": positions[0][0],
                "shot_y_m": positions[0][1],
                "shot_distance_m": 6.0,
                "three": 0.0,
                "shot_clock": 8.0,
                "contest_score": 2.0,
            },
        ]
    )
    features = recompute_geometric_features(pd.DataFrame(rows))
    players = features[features["player_id"].notna()]
    assert len(players) == 10
    assert (players["nearest_opponent_m"] > 0).all()
    assert players["distance_rank"].between(0, 1).all()
