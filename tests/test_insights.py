import numpy as np
import pandas as pd
import pytest

from beforethebounce.insights import (
    _add_shot_features,
    _logistic_slope,
    _rest_of_possession_points,
    finding_weak_side,
)


def test_rest_of_possession_points_includes_second_chances_only_forwards():
    events = {"chances": [
        {"id": "a", "possessionId": "p", "startFrame": 1},
        {"id": "b", "possessionId": "p", "startFrame": 5},
        {"id": "c", "possessionId": "q", "startFrame": 9},
    ]}
    remaining = _rest_of_possession_points(events, {"a": 0, "b": 2, "c": 3})
    assert remaining == {"a": 2, "b": 2, "c": 3}


def test_logistic_slope_recovers_the_sign_of_the_effect():
    rng = np.random.default_rng(0)
    x = rng.integers(0, 4, 4000)
    y = (rng.random(4000) < 1 / (1 + np.exp(-(-1.0 + 0.5 * x)))).astype(float)
    assert _logistic_slope(x, y) == pytest.approx(0.5, abs=0.1)


def _player(shot, pid, offense, matchup, release_rim, rim_rim):
    return {"shot_id": shot, "player_id": pid, "offense": offense, "matchup_id": matchup,
            "release_rim_m": release_rim, "rim_rim_m": rim_rim}


def test_shot_features_count_bodies_and_inside_position_at_rim_time():
    shots = pd.DataFrame({"shot_id": ["s"], "rebound_x_ft": [-40.0], "rebound_y_ft": [0.0]})
    players = pd.DataFrame([
        _player("s", 1, True, 11, 6.0, 1.5),   # crashed in and owns the inside
        _player("s", 2, True, 12, 2.0, 2.5),   # near, but behind the matchup
        _player("s", 3, True, 13, 7.0, 7.0),   # stayed out
        _player("s", 11, False, 1, 5.0, 2.2),
        _player("s", 12, False, 2, 3.0, 1.8),
        _player("s", 13, False, 3, 7.0, 6.0),
    ])
    row = _add_shot_features(shots, players).iloc[0]
    assert row["attackers_near_rim_at_rim"] == 2
    assert row["attackers_near_rim_at_release"] == 1
    assert row["defenders_near_rim_at_rim"] == 2
    assert row["attackers_owning_inside"] == 1


def test_weak_side_ignores_central_rebounds_and_central_shots():
    shots = pd.DataFrame({
        "game_id": [1, 1, 2, 2, 2],
        "shot_y_ft": [15.0, 15.0, -15.0, 0.5, 15.0],
        "rebound_y_ft": [-5.0, 5.0, 6.0, -8.0, 0.2],
        "three": [True] * 5,
        "region": ["left wing three"] * 5,
    })
    result = finding_weak_side(shots)
    assert result["shots"] == 3
    assert result["weak_side_share"] == pytest.approx(2 / 3)
