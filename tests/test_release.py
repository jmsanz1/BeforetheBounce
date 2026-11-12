from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from beforethebounce.designer import simulated_offensive_rebound_probability
from beforethebounce.landing import HOOP_X_M, assign_attacker_zones, project_defender_positions
from beforethebounce.release import _candidate_steps, _direction_label, _inside_the_floor, release_position_advice
from test_designer import _choice_set


def _surface() -> pd.DataFrame:
    return pd.DataFrame([
        dict(x_m=x, y_m=y, mass=1 / 63, relative_probability=1.0, likely=True)
        for x in np.linspace(-12, -6, 7) for y in np.linspace(-4, 4, 9)
    ])


def test_release_advice_moves_only_planned_rebounders_and_never_the_shooter():
    state, surface = _choice_set(), _surface()
    plan = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(1, 2, 3))
    defenders = project_defender_positions(state, plan, surface)
    probability = simulated_offensive_rebound_probability(surface, plan, defenders)
    before = state.copy()
    advice = release_position_advice(state, surface, 1.7, plan, probability)

    # The release positions are an input to a counterfactual, never edited in place.
    pd.testing.assert_frame_equal(state, before)
    # Player 1 is the shooter and a rebounder; players 4 and 5 are not in the plan.
    assert {item["playerId"] for item in advice["players"]} == {2, 3}
    assert advice["planProbability"] == pytest.approx(probability)
    gains = [item["gain"] for item in advice["players"]]
    assert gains == sorted(gains, reverse=True)
    for item in advice["players"]:
        step = np.hypot(item["to"][0] - item["from"][0], item["to"][1] - item["from"][1])
        assert step == pytest.approx(advice["stepM"])
        assert item["gain"] == pytest.approx(item["probability"] - probability)
        assert item["material"] == (item["gain"] >= advice["minGain"])
    assert advice["best"] is None or advice["best"] == advice["players"][0]


def test_release_advice_has_nothing_to_say_when_nobody_rebounds():
    state, surface = _choice_set(), _surface()
    plan = assign_attacker_zones(state, surface, 1.7, crashers=0)
    advice = release_position_advice(state, surface, 1.7, plan, 0.1)
    assert advice["players"] == []
    assert advice["best"] is None


def test_steps_are_named_in_court_language_and_stay_on_the_floor():
    origin = np.array([-6.0, 3.0])
    steps = _candidate_steps(origin, 1.0)
    assert [kind for kind, _ in steps] == ["rim", "away", "around", "around"]
    assert all(np.hypot(*step) == pytest.approx(1.0) for _, step in steps)
    assert _direction_label(origin, steps[0][1], "rim") == "towards the rim"
    assert _direction_label(origin, np.array([-1.0, 0.0]), "around") == "towards the baseline"
    assert _direction_label(origin, np.array([1.0, 0.0]), "around") == "towards half court"
    assert _direction_label(origin, np.array([0.0, -1.0]), "around") == "towards the middle"
    assert _direction_label(origin, np.array([0.0, 1.0]), "around") == "towards the sideline"
    assert not _inside_the_floor(np.array([HOOP_X_M + 0.5, 0.0]))
    assert not _inside_the_floor(np.array([-6.0, 7.6]))
    assert _inside_the_floor(np.array([-6.0, 3.0]))
