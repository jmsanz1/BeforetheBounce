from __future__ import annotations

import itertools
import math

import numpy as np
import pandas as pd
import pytest

from beforethebounce.landing import HOOP_X_M, RIM_KEEP_OUT_M
from beforethebounce.landing import SHOOTER_STEP_M, shooter_can_get_back
from beforethebounce.shotmap import CRASH_RADIUS_M, shot_map

GRID = [
    {"crashers": crashers, "back": back, "quick_points": points, "shots": 20}
    for crashers, points_by_back in {"0-1": (0.4, 0.3, 0.15), "2": (0.6, 0.3, 0.25), "3+": (0.55, 0.35, 0.3)}.items()
    for back, points in zip(("0", "1", "2+"), points_by_back)
]
TOP_THREE = (HOOP_X_M + 7.3, 0.0)
CORNER_THREE = (-13.6, 6.9)


def synthetic_shots(count: int = 80) -> pd.DataFrame:
    """Shooter rows only: what the landing estimate and the shot type lookup read."""
    rng = np.random.default_rng(7)
    rows = []
    for index in range(count):
        angle = rng.uniform(-1.4, 1.4)
        rows.append({
            "game_id": index % 4,
            "shot_id": f"shot-{index}",
            "shooter": 1,
            "shot_x_m": HOOP_X_M + 7.0 * math.cos(angle),
            "shot_y_m": 7.0 * math.sin(angle),
            "three": True,
            "shot_type": "catchAndShoot",
            "region": "middle three",
            "rebound_x_m": HOOP_X_M + 1.5 + rng.normal(0, 0.8),
            "rebound_y_m": rng.normal(0, 1.2),
            "rebound_time_s": 1.5,
        })
    return pd.DataFrame(rows)


@pytest.fixture(scope="module")
def shots() -> pd.DataFrame:
    return synthetic_shots()


@pytest.fixture(scope="module")
def top_plans(shots) -> dict[int, dict]:
    return {count: shot_map(shots, *TOP_THREE, GRID, 1.1, rebounders=count) for count in range(5)}


def test_the_shooter_is_never_one_of_the_chosen_rebounders(top_plans):
    for count, plan in top_plans.items():
        shooter, *teammates = plan["attackers"]
        assert shooter["shooter"] and not any(player["shooter"] for player in teammates)
        assert sum(player["role"] == "rebound" for player in plan["attackers"]) == count


def test_a_close_shooter_counts_among_the_rebounders(shots):
    plan = shot_map(shots, -11.0, 0.5, GRID, 1.1)
    shooter, *teammates = plan["attackers"]
    assert shooter["role"] == "rebound" and plan["shooterAtTheRim"]
    rebounders = sum(player["role"] == "rebound" for player in plan["attackers"])
    assert rebounders == plan["rebounders"] == plan["recommendedRebounders"]
    assert 0 not in [option["rebounders"] for option in plan["options"]]


def test_hold_players_leave_the_corner_for_a_balance_spot(shots):
    plan = shot_map(shots, *TOP_THREE, GRID, 1.1, rebounders=1)
    holders = [player for player in plan["attackers"][1:] if player["role"] == "hold"]
    assert holders
    for player in holders:
        rim = math.hypot(player["end"][0] - HOOP_X_M, player["end"][1])
        assert CRASH_RADIUS_M < rim <= 6.0 + 0.01
        assert math.dist(player["start"], player["end"]) > 0.5


def test_a_shooter_from_the_front_gets_back_and_one_in_the_corner_holds(shots, top_plans):
    assert shooter_can_get_back("middle three", 7.3)
    assert not shooter_can_get_back("left corner three", 7.1)
    assert top_plans[2]["attackers"][0]["role"] == "retreat"
    corner = shot_map(shots, *CORNER_THREE, GRID, 1.1, rebounders=2)
    shooter = corner["attackers"][0]
    assert shooter["role"] == "hold"
    assert math.dist(shooter["start"], shooter["end"]) <= SHOOTER_STEP_M + 1e-6


def test_every_move_fits_the_flight_and_stays_off_the_rim(top_plans):
    for plan in top_plans.values():
        reach = plan["shot"]["reachM"]
        for player in [*plan["attackers"], *plan["defenders"]]:
            assert math.dist(player["start"], player["end"]) <= reach + 0.01  # positions are rounded to the millimeter
            assert math.hypot(player["end"][0] - HOOP_X_M, player["end"][1]) >= RIM_KEEP_OUT_M - 0.01
        for player in plan["attackers"]:
            rim = math.hypot(player["end"][0] - HOOP_X_M, player["end"][1])
            if player["role"] == "rebound":
                assert rim <= CRASH_RADIUS_M + 0.01
            elif player["role"] == "hold" and not player["shooter"]:
                assert rim > CRASH_RADIUS_M


def test_an_edited_setup_is_used_and_echoed(shots):
    teammates = [(HOOP_X_M + 2.0, 3.0), (HOOP_X_M + 2.0, -3.0), (-13.6, -6.8), (HOOP_X_M + 5.0, 5.0)]
    defenders = [(HOOP_X_M + 6.2, 0.0), (HOOP_X_M + 1.5, 2.5), (HOOP_X_M + 1.5, -2.5), (-13.2, -6.0), (HOOP_X_M + 4.0, 4.2)]
    plan = shot_map(shots, *TOP_THREE, GRID, 1.1, teammates=teammates, defenders=defenders, rebounders=2)
    assert plan["setup"]["teammates"] == [list(map(lambda v: round(v, 3), point)) for point in teammates]
    assert [player["start"] for player in plan["attackers"][1:]] == plan["setup"]["teammates"]
    assert [player["start"] for player in plan["defenders"]] == plan["setup"]["defenders"]


def test_metrics_and_recommendation(top_plans):
    plan = top_plans[0]
    assert [option["rebounders"] for option in plan["options"]] == list(range(5))
    assert all(option["crashers"] == option["rebounders"] for option in plan["options"])
    for option in plan["options"]:
        assert 0.0 <= option["offensiveReboundChance"] <= 1.0
        chance = option["offensiveReboundChance"]
        assert option["netPointsPerMiss"] == pytest.approx(chance * 1.1 - (1 - chance) * option["transitionPointsPerDefensiveRebound"])
    recommended = next(option for option in plan["options"] if option["rebounders"] == plan["recommendedRebounders"])
    assert recommended["back"] >= 1
    # Without a requested number, the recommended plan is the one shown.
    assert top_plans[0]["recommendedRebounders"] == plan["recommendedRebounders"]


def _segments_cross(a, b, c, d) -> bool:
    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0


def test_a_player_under_the_rim_is_not_swapped_with_one_on_the_arc(shots):
    teammates = [(HOOP_X_M + 1.0, 0.8), (HOOP_X_M + 6.5, -3.0), (-13.6, 6.8), (-13.6, -6.8)]
    for count in range(1, 4):
        plan = shot_map(shots, *TOP_THREE, GRID, 1.1, teammates=teammates, rebounders=count)
        moving = [player for player in plan["attackers"][1:] if player["role"] in ("rebound", "hold")]
        for first, second in itertools.combinations(moving, 2):
            assert not _segments_cross(first["start"], first["end"], second["start"], second["end"])
        under = plan["attackers"][1]
        if count >= 2:  # with one rebounder only, a crasher in motion can beat a player standing under the rim
            assert under["role"] == "rebound" and math.dist(under["start"], under["end"]) <= 3.0


def test_calibration_gives_each_crasher_the_observed_lift():
    from beforethebounce.shotmap import _calibrate, _logit
    flat = {0: 0.15, 1: 0.35, 2: 0.37, 3: 0.38, 4: 0.39}
    calibrated = _calibrate(flat, 0.47)
    assert calibrated[2] == pytest.approx(flat[2])
    lifts = [_logit(calibrated[count + 1]) - _logit(calibrated[count]) for count in (1, 2)]
    assert sum(lifts) / 2 == pytest.approx(0.47, abs=0.03)
    # Past three, the data has nothing to say: the fourth adds what the contest adds.
    assert _logit(calibrated[4]) - _logit(calibrated[3]) == pytest.approx(_logit(flat[4]) - _logit(flat[3]))
    assert _calibrate(flat, None) == flat


def test_the_likeliest_spot_goes_to_the_nearest_teammate(shots):
    for count in range(1, 5):
        plan = shot_map(shots, *TOP_THREE, GRID, 1.1, rebounders=count)
        peak = plan["peak"]
        on_peak = [index for index, player in enumerate(plan["attackers"]) if player.get("job") == "peak"]
        assert on_peak, count
        free = [index for index, player in enumerate(plan["attackers"]) if index > 0 and player["role"] != "retreat"]
        nearest = min(free, key=lambda index: math.dist(plan["attackers"][index]["start"], peak))
        assert nearest in on_peak
        assert all(player["end"][0] >= HOOP_X_M - 0.01 for player in plan["attackers"] if player["role"] == "rebound")


def test_anchored_calibration_uses_the_observed_level_and_the_setup_offset():
    from beforethebounce.shotmap import _calibrate, _logit
    flat = {1: 0.35, 2: 0.37, 3: 0.38}
    anchored = _calibrate(flat, 0.47, anchor_logit=_logit(0.33))
    assert anchored[2] == pytest.approx(0.33)
    assert _logit(anchored[3]) - _logit(anchored[2]) == pytest.approx(0.47)
    better = _calibrate(flat, 0.47, anchor_logit=_logit(0.33), offset=0.2)
    assert better[2] > anchored[2]


def test_an_edited_setup_moves_the_anchored_chance(shots):
    anchors = {"three": _logit_of(0.30), "mid": _logit_of(0.33), "close": _logit_of(0.33)}
    default = shot_map(shots, *TOP_THREE, GRID, 1.1, rebounders=2, crasher_logit_slope=0.47, observed_logit_at_two=anchors)
    two = next(option for option in default["options"] if option["rebounders"] == 2)
    assert two["offensiveReboundChance"] == pytest.approx(0.30, abs=1e-6)
    packed = [(HOOP_X_M + 1.0, 0.8), (HOOP_X_M + 1.0, -0.8), (-13.6, 6.8), (-13.6, -6.8)]
    edited = shot_map(shots, *TOP_THREE, GRID, 1.1, teammates=packed, rebounders=2, crasher_logit_slope=0.47, observed_logit_at_two=anchors)
    assert next(option for option in edited["options"] if option["rebounders"] == 2)["offensiveReboundChance"] != pytest.approx(0.30, abs=1e-3)


def _logit_of(p: float) -> float:
    return math.log(p / (1 - p))


def test_thin_transition_cells_never_charge_more_for_an_extra_player_back():
    from beforethebounce.shotmap import _transition_points
    grid = [
        {"crashers": "3+", "back": "1", "quick_points": 0.33, "shots": 36},
        {"crashers": "3+", "back": "2+", "quick_points": 1.0, "shots": 2},
    ]
    assert _transition_points(grid, 3, 2) == (0.33, 36)
    assert _transition_points(grid, 3, 0) == (None, 0)


def test_the_coach_roles_are_followed_and_priced(shots):
    roles = ["hold", "rebound", "retreat", "hold", "rebound"]
    plan = shot_map(shots, *TOP_THREE, GRID, 1.1, roles=roles)
    assert [player["role"] for player in plan["attackers"]] == roles
    custom = plan["custom"]
    assert custom["crashers"] == 2 and custom["back"] == 1
    assert 0.0 < custom["offensiveReboundChance"] < 1.0
    reach = plan["shot"]["reachM"]
    for player in plan["attackers"]:
        assert math.dist(player["start"], player["end"]) <= reach + 0.01


def test_roles_must_name_five_known_jobs(shots):
    with pytest.raises(ValueError):
        shot_map(shots, *TOP_THREE, GRID, 1.1, roles=["rebound", "hold"])
