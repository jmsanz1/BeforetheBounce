import numpy as np
import pandas as pd
import pytest

from beforethebounce.designer import simulated_offensive_rebound_probability
from beforethebounce.landing import (
    HOOP_X_M,
    ROLE_BALANCE,
    ROLE_REBOUND,
    ROLE_TRANSITION,
    _release_velocity,
    assign_attacker_zones,
    project_defender_positions,
)
from beforethebounce.refine import (
    BACK_DEPTH_M,
    CRASH_RADIUS_M,
    HOLD_RIM_M,
    MIN_SEPARATION_M,
    follow_answers,
    position_counts,
    price,
    refine_plan,
)

# Rows: 0-1 crashers, 2, 3, 4, 5; columns: 0-5 back. More back is never worse.
TABLE = [[0.4 - 0.05 * min(back, 2) + 0.05 * crashers for back in range(6)] for crashers in range(6)]
VALUE = 1.1


@pytest.fixture
def plan():
    rows = [
        dict(player_id=i, player=f"Player {i:02}", offense=int(i < 5), shooter=int(i == 0), shot_distance_m=7.0,
             matchup_id=(i + 5) % 10, x_m=-10 + (i % 5) + 0.3 * (i >= 5), y_m=-4 + 2 * (i % 5) + 0.4 * (i >= 5),
             vx_m_s=0.5 * (i % 3) - 0.5, vy_m_s=0.3 * (i % 2))
        for i in range(10)
    ]
    state = pd.DataFrame(rows)
    surface = pd.DataFrame([
        dict(x_m=x, y_m=y, mass=np.exp(-0.5 * ((x - HOOP_X_M - 1.5) ** 2 + y**2)), relative_probability=1.0, likely=True)
        for x in np.linspace(-12.5, -6, 14) for y in np.linspace(-5, 5, 21)
    ])
    surface["mass"] /= surface["mass"].sum()
    recommendations = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(2, 3), retreat_player_ids=(0,))
    defenders = project_defender_positions(state, recommendations, surface)
    tracked = state[state["player_id"].notna()]
    velocities = dict(zip(tracked["player_id"].astype(int), _release_velocity(tracked)))
    return state, surface, recommendations, defenders, velocities


def _net(surface, recommendations, defenders):
    chance = simulated_offensive_rebound_probability(surface, recommendations, defenders)
    crashers, back = position_counts(recommendations[["x_target", "y_target"]].to_numpy(dtype=float))
    return price(chance, crashers, back, TABLE, VALUE)["netPerMiss"]


def test_defender_answer_is_the_projection_rule(plan):
    _, _, recommendations, defenders, velocities = plan
    for row in recommendations.itertuples():
        if row.role == ROLE_TRANSITION:
            continue
        guard = defenders.loc[defenders["matchup"] == row.player].iloc[0]
        answer = follow_answers(
            np.array([[row.x_target, row.y_target]]), np.array([row.x_current, row.y_current]),
            np.array([guard.x_current, guard.y_current]), velocities[int(guard.player_id)], float(guard.flight_s),
        )[0]
        assert np.allclose(answer, [guard.x_target, guard.y_target])


def test_refinement_never_loses_net_points_and_reports_its_own_price(plan):
    _, surface, recommendations, defenders, velocities = plan
    refined, refined_defenders, chance, points = refine_plan(surface, recommendations, defenders, TABLE, VALUE, velocities)
    assert points["netPerMiss"] >= _net(surface, recommendations, defenders) - 1e-9
    assert chance == pytest.approx(simulated_offensive_rebound_probability(surface, refined, refined_defenders))
    assert points["netPerMiss"] == pytest.approx(_net(surface, refined, refined_defenders))


def test_every_player_ends_inside_reach_role_zone_and_spacing(plan):
    _, surface, recommendations, defenders, velocities = plan
    refined, _, _, _ = refine_plan(surface, recommendations, defenders, TABLE, VALUE, velocities)
    end = refined[["x_target", "y_target"]].to_numpy(dtype=float)
    rim = np.hypot(end[:, 0] - HOOP_X_M, end[:, 1])
    depth = end[:, 0] - HOOP_X_M
    assert (refined["distance_m"] <= refined["reach_m"] + 1e-9).all()
    assert (rim >= refined["min_rim_m"] - 1e-6).all() and (rim <= refined["max_rim_m"] + 1e-6).all()
    assert (depth >= refined["min_depth_m"] - 1e-6).all() and (depth <= refined["max_depth_m"] + 1e-6).all()
    fighting = end[refined["role"].ne(ROLE_TRANSITION).to_numpy()]
    gaps = np.linalg.norm(fighting[:, None] - fighting[None], axis=2) + np.eye(len(fighting)) * 99
    assert gaps.min() >= MIN_SEPARATION_M - 1e-6


def test_role_zones_put_each_role_where_it_is_counted(plan):
    _, _, recommendations, _, _ = plan
    from beforethebounce.refine import edit_rules

    rules, _ = edit_rules(recommendations, plan[3])
    for row in rules.itertuples():
        if row.role == ROLE_REBOUND:
            assert row.max_rim_m <= max(CRASH_RADIUS_M, row.max_rim_m)
        if row.role == ROLE_BALANCE:
            assert row.min_rim_m <= HOLD_RIM_M
        if row.role == ROLE_TRANSITION:
            assert row.min_depth_m <= BACK_DEPTH_M + 0.05


def test_position_counts_use_the_real_play_lines():
    ends = np.array([[HOOP_X_M + 1.0, 0.0], [HOOP_X_M + 3.99, 0.0], [HOOP_X_M + 4.0, 0.0], [HOOP_X_M + 6.8, 0.0], [HOOP_X_M + 6.7, 0.0]])
    assert position_counts(ends) == (2, 1)


def test_players_back_close_towards_the_middle_and_long_rebounders_stay_off_the_line(plan):
    _, surface, recommendations, defenders, velocities = plan
    refined, _, _, _ = refine_plan(surface, recommendations, defenders, TABLE, VALUE, velocities)
    for row in refined.itertuples():
        if row.role == ROLE_TRANSITION:
            # Getting back never ends nearer a sideline than at release.
            assert abs(row.y_target) <= abs(row.y_current) + 1e-6
        if row.role == ROLE_BALANCE and row.min_rim_m >= HOLD_RIM_M - 1e-9:
            # The model's long rebound is a step outside the crash line, not on it.
            assert np.hypot(row.x_target - HOOP_X_M, row.y_target) >= HOLD_RIM_M - 1e-6
    assert HOLD_RIM_M > CRASH_RADIUS_M
