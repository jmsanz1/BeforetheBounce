import numpy as np
import pandas as pd
import pytest

from beforethebounce.contest import (
    HOOP_X_M,
    ContestCoefficients,
    contest_features,
    fit_conditional_logit,
    load_coefficients,
    win_probabilities,
)
from beforethebounce.designer import simulated_offensive_rebound_probability
from beforethebounce.kinematics import reach_m, route_components, time_to_cover_s, with_release_velocities
from beforethebounce.landing import ROLE_REBOUND, ROLE_TRANSITION, with_inside_gain


def test_features_measure_distance_approach_and_hoop_side_from_the_cell():
    cell = np.array([[HOOP_X_M + 2.0, 0.0]])
    start = np.array([[HOOP_X_M + 6.0, 0.0], [HOOP_X_M + 1.0, 0.0]])
    end = np.array([[HOOP_X_M + 3.0, 0.0], [HOOP_X_M + 1.0, 0.0]])
    features = contest_features(
        start, end, np.array([0.0, 1.0]), cell, friction_m=np.array([1.0, 0.0]), friction_distance_m=0.5,
        catch_s=np.array([0.8]),
    )
    distance, defender, approach, hoop_side, distance_time = features[:, 0, :].T
    assert distance == pytest.approx([1.0 + 0.5, 1.0])
    assert defender.tolist() == [0.0, 1.0]
    assert approach == pytest.approx([3.0, 0.0])
    assert hoop_side.tolist() == [0.0, 1.0]
    assert distance_time == pytest.approx([0.8 * 1.5, 0.8 * 1.0])
    # Without a catch time the term is switched off.
    assert contest_features(start, end, np.array([0.0, 1.0]), cell)[:, 0, 4].tolist() == [0.0, 0.0]


def test_stored_coefficients_have_the_expected_signs():
    c = load_coefficients()
    assert c.distance_m < 0 and c.approach_m > 0 and c.defender > 0 and c.hoop_side < 0
    # Distance counts for less the longer the ball is off the rim, but it always counts.
    assert c.distance_time > 0
    longest = float(c.catch_time_s(6.0, 9.0))
    assert c.distance_m + c.distance_time * longest < 0
    # A ball that comes down farther out, or from a longer shot, stays up longer.
    assert c.catch_per_cell_m_s > 0 and c.catch_per_shot_m_s >= 0


def test_a_head_start_decides_less_the_longer_the_ball_is_off_the_rim():
    c = load_coefficients()
    # An attacker 1 m from where the ball comes down, a defender 2 m from it.
    end = np.array([[HOOP_X_M + 4.0, 0.0], [HOOP_X_M + 1.0, 0.0]])
    defender = np.array([0.0, 1.0])
    cell = np.array([[HOOP_X_M + 3.0, 0.0]])

    def nearer_player_share(seconds: float) -> float:
        return float(win_probabilities(contest_features(end, end, defender, cell, catch_s=np.array([seconds])), c)[0, 0])

    # The nearer player is favoured either way, less so when the ball stays up longer.
    quick, slow = nearer_player_share(0.6), nearer_player_share(1.4)
    assert slow > 0.5
    assert quick > slow


def test_catch_time_model_is_fitted_from_rim_to_catch_seconds():
    from beforethebounce.contest import ContestData, fit_contest

    rng = np.random.default_rng(3)
    n = 400
    cell_rim = rng.uniform(0.5, 5.0, n)
    shot = rng.uniform(1.0, 8.0, n)
    catch = 0.5 + 0.15 * cell_rim + 0.02 * shot + rng.normal(0, 0.01, n)
    x = rng.uniform(0, 4, size=(n, 10, 4))
    y = np.zeros((n, 10))
    y[np.arange(n), x[..., 0].argmin(axis=1)] = 1
    data = ContestData(x, y, np.arange(n) % 5, np.zeros((n, 10), bool), cell_rim, shot, catch)
    fitted = data.fit_catch_time()
    assert fitted == pytest.approx((0.5, 0.15, 0.02), abs=0.01)
    c = fit_contest(data)
    assert c.catch_intercept_s == pytest.approx(0.5, abs=0.01)
    assert data.tensor(fitted).shape == (n, 10, 5)


def test_conditional_logit_recovers_a_known_distance_effect():
    rng = np.random.default_rng(1)
    x = rng.uniform(0, 5, size=(3000, 10, 1))
    utility = -1.5 * x[..., 0]
    p = np.exp(utility) / np.exp(utility).sum(axis=1, keepdims=True)
    y = np.zeros((3000, 10))
    y[np.arange(3000), [rng.choice(10, p=row) for row in p]] = 1
    assert fit_conditional_logit(x, y, l2=0.0)[0] == pytest.approx(-1.5, abs=0.1)


def test_out_of_contest_players_never_win():
    features = np.zeros((3, 4, 5))
    shares = win_probabilities(features, ContestCoefficients(-1, 0, 0, 0), np.array([True, False, False]))
    assert shares[0].tolist() == [0.0] * 4
    assert shares.sum(axis=0) == pytest.approx(np.ones(4))


def _plan(role: str, start, end):
    return pd.DataFrame({
        "player": ["A"], "role": [role], "active": [role == ROLE_REBOUND],
        "x_current": [start[0]], "y_current": [start[1]], "x_target": [end[0]], "y_target": [end[1]],
        "contact_cost_m": [0.0],
    })


def test_a_player_getting_back_contributes_nothing_and_a_crasher_does():
    surface = pd.DataFrame({"x_m": [HOOP_X_M + 2.0], "y_m": [0.0], "mass": [1.0]})
    defenders = pd.DataFrame({"x_current": [HOOP_X_M + 3.0], "y_current": [1.5], "x_target": [HOOP_X_M + 3.0], "y_target": [1.5]})
    crash = simulated_offensive_rebound_probability(surface, _plan(ROLE_REBOUND, (HOOP_X_M + 6, 0), (HOOP_X_M + 2.5, 0)), defenders)
    back = simulated_offensive_rebound_probability(surface, _plan(ROLE_TRANSITION, (HOOP_X_M + 6, 0), (HOOP_X_M + 6.5, 0)), defenders)
    assert back == 0.0
    assert crash > 0.3


def test_reach_rewards_momentum_towards_the_spot_and_charges_turning():
    rest = float(reach_m(1.0))
    assert float(reach_m(1.0, 2.0)) > rest
    assert float(reach_m(1.0, -2.0)) < rest
    assert float(reach_m(1.0, 0.0, 2.0)) < rest
    # The at-rest envelope is the former closed form: 0.12 s reaction, 3 m/s².
    assert rest == pytest.approx(0.5 * 3.0 * 0.88**2)


def test_time_to_cover_inverts_reach():
    t = time_to_cover_s(2.5, 1.0, 0.5)
    assert float(reach_m(t, 1.0, 0.5)) == pytest.approx(2.5, abs=1e-6)


def test_route_components_split_velocity_along_and_across():
    along, across = route_components(np.array([[1.0, 2.0]]), np.array([[0.0, 0.0]]), np.array([[[3.0, 0.0], [0.0, 0.0]]]))
    assert along[0].tolist() == pytest.approx([1.0, 0.0])
    assert across[0].tolist() == pytest.approx([2.0, 0.0])


def test_velocities_default_to_rest_for_team_options_and_untracked_players():
    choices = pd.DataFrame({"shot_id": ["s", "s", "s"], "player_id": [1.0, 2.0, np.nan]})
    out = with_release_velocities(choices, pd.DataFrame({"shot_id": ["s"], "player_id": [1], "vx_m_s": [1.5], "vy_m_s": [-0.5]}))
    assert out["vx_m_s"].tolist() == [1.5, 0.0, 0.0]


def test_inside_gain_is_reported_for_rebounders_only():
    plan = pd.DataFrame({
        "player": ["A", "B"], "active": [True, False],
        "x_current": [HOOP_X_M + 6, HOOP_X_M + 6], "y_current": [0.0, 3.0],
        "x_target": [HOOP_X_M + 2, HOOP_X_M + 7], "y_target": [0.0, 3.0],
    })
    defenders = pd.DataFrame({
        "matchup": ["A", "B"], "x_current": [HOOP_X_M + 5, HOOP_X_M + 5], "y_current": [0.0, 3.0],
        "x_target": [HOOP_X_M + 3, HOOP_X_M + 5], "y_target": [0.0, 3.0],
    })
    gains = with_inside_gain(plan, defenders)["inside_gain_m"].tolist()
    assert gains[0] == pytest.approx(2.0)
    assert np.isnan(gains[1])


def test_long_rebound_split_separates_mass_and_names_the_best_placed_attacker():
    from beforethebounce.contest import with_catch_time
    from beforethebounce.designer import long_rebound_split

    surface = with_catch_time(pd.DataFrame({"x_m": [HOOP_X_M + 1.5, HOOP_X_M + 4.0], "y_m": [0.0, 0.0], "mass": [3.0, 1.0]}), 7.0)
    plan = pd.concat([
        _plan(ROLE_REBOUND, (HOOP_X_M + 6, 0), (HOOP_X_M + 4.2, 0)),
        _plan(ROLE_REBOUND, (HOOP_X_M + 6, 2), (HOOP_X_M + 2.0, 0.5)).assign(player="B"),
    ], ignore_index=True)
    defenders = pd.DataFrame({"x_current": [HOOP_X_M + 1.2], "y_current": [0.0], "x_target": [HOOP_X_M + 1.2], "y_target": [0.0]})
    split = long_rebound_split(surface, plan, defenders)
    assert split["longShare"] == pytest.approx(0.25)
    assert split["longCatchS"] > split["shortCatchS"]
    assert 0 <= split["attackShort"] <= 1 and 0 <= split["attackLong"] <= 1
    # The attacker standing out at 4.2 m is the one placed for the long ball.
    assert split["bestLong"]["player"] == "A"
    # Integrated over both kinds of rebound it is the plan's probability.
    from beforethebounce.designer import simulated_offensive_rebound_probability
    total = simulated_offensive_rebound_probability(surface, plan, defenders)
    assert total == pytest.approx(0.25 * split["attackLong"] + 0.75 * split["attackShort"])
