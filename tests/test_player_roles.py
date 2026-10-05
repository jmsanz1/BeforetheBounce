import numpy as np
import pandas as pd
import pytest
from beforethebounce.landing import assign_attacker_zones, estimated_rim_arrival_s, recommend_strategy_profile

@pytest.fixture
def state_and_surface():
    rows = [dict(player_id=i, player=f"Player {i:02}", offense=int(i<5), shooter=int(i==0), shot_distance_m=7.0, matchup_id=(i+5)%10, x_m=-10+(i%5), y_m=-4+2*(i%5)) for i in range(10)]
    surface = pd.DataFrame([dict(x_m=x, y_m=y, mass=1/63, relative_probability=1.0, likely=True) for x in np.linspace(-12,-6,7) for y in np.linspace(-4,4,9)])
    return pd.DataFrame(rows), surface

def test_selected_players_are_exact_even_when_shooter_is_selected(state_and_surface):
    state, surface = state_and_surface
    result = assign_attacker_zones(state,surface,1.7,selected_player_ids=(0,2))
    assert set(result.loc[result.active,'player_id']) == {0,2}
    held = result.loc[~result.active]
    assert np.allclose(held.x_target, held.x_current)
    assert np.allclose(held.y_target, held.y_current)

def test_transition_cover_is_forward_and_reachable_while_hold_stays_put(state_and_surface):
    state, surface = state_and_surface
    result = assign_attacker_zones(state,surface,1.7,selected_player_ids=(2,),retreat_player_ids=(0,1))
    retreat = result[result.player_id.isin([0,1])]
    assert (retreat.x_target > retreat.x_current).all()
    assert (retreat.distance_m <= retreat.max_reach_m+1e-9).all()
    assert (retreat.role == 'Cubre contraataque').all()
    assert retreat.transition_threat.notna().all()
    assert retreat.transition_threat.nunique() == 2
    assert retreat.reason.str.contains("goal-side").all()
    assert ~retreat.reason.str.contains("with a -").any()
    held=result[result.player_id.isin([3,4])]
    assert (held.distance_m == 0).all()

def test_single_rebounder_targets_the_highest_probability_zone(state_and_surface):
    state, surface = state_and_surface
    surface = surface.copy()
    surface["mass"] = 1e-6
    surface.loc[(surface.x_m == -9) & (surface.y_m == 2), "mass"] = 1.0
    surface["mass"] /= surface["mass"].sum()
    hottest = surface.sort_values("mass", ascending=False).iloc[0]
    result = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(2,))
    rebounder = result.loc[result.player_id == 2].iloc[0]
    assert rebounder.active
    assert np.hypot(rebounder.x_target - hottest.x_m, rebounder.y_target - hottest.y_m) < 1e-9
    assert rebounder.distance_m > 0.25

def test_no_crashers_is_a_valid_balance_strategy(state_and_surface):
    state,surface=state_and_surface
    result=assign_attacker_zones(state,surface,1.7,selected_player_ids=(),retreat_player_ids=(0,1,2,3,4))
    assert not result.active.any()
    assert np.isfinite(result[['x_target','y_target','distance_m']].to_numpy()).all()


@pytest.mark.parametrize(
    ("profile", "rebounders", "retreaters", "holders"),
    [("aggressive", 5, 0, 0), ("balanced", 2, 2, 1), ("defensive", 1, 4, 0)],
)
def test_strategy_profiles_enforce_coaching_risk_budgets(
    state_and_surface, profile, rebounders, retreaters, holders
):
    state, surface = state_and_surface
    result = recommend_strategy_profile(state, surface, 1.7, profile)

    assert int(result.active.sum()) == rebounders
    assert int((result.role == "Cubre contraataque").sum()) == retreaters
    assert int((result.role == "Mantiene balance").sum()) == holders
    shooter = result.loc[result.shooter.astype(bool)].iloc[0]
    assert shooter.movement_delay_s == pytest.approx(
        estimated_rim_arrival_s(7.0) / 2 if shooter.active else 0.0
    )


def test_balanced_profile_recalculates_transition_cover_from_current_positions(state_and_surface):
    state, surface = state_and_surface
    first = recommend_strategy_profile(state, surface, 1.7, "balanced")
    moved = state.copy()
    moved.loc[moved.player_id == 4, ["x_m", "y_m"]] = [-1.0, 0.0]
    second = recommend_strategy_profile(moved, surface, 1.7, "balanced")

    first_player = first.loc[first.player_id == 4].iloc[0]
    second_player = second.loc[second.player_id == 4].iloc[0]
    assert second_player.x_current == pytest.approx(-1.0)
    assert (first_player.x_target, first_player.y_target) != pytest.approx(
        (second_player.x_target, second_player.y_target)
    )

@pytest.mark.parametrize('selected,retreat', [((0,0),()),((8,),()),((0,),(0,)),((1,),(8,))])
def test_invalid_selections_are_rejected(state_and_surface, selected, retreat):
    state,surface=state_and_surface
    with pytest.raises(ValueError):
        assign_attacker_zones(state,surface,1.7,selected_player_ids=selected,retreat_player_ids=retreat)


@pytest.mark.parametrize("duration", [0.5, 0.7, 1.7, 4.0])
def test_shooter_reach_uses_half_flight_release_delay(state_and_surface, duration):
    state, surface = state_and_surface
    result = assign_attacker_zones(state, surface, duration, selected_player_ids=(0, 2))
    shooter = result.loc[result.player_id == 0].iloc[0]
    expected_delay = estimated_rim_arrival_s(7.0) / 2
    assert shooter.movement_delay_s == pytest.approx(expected_delay)
    assert shooter.distance_m <= shooter.max_reach_m + 1e-9
    if duration <= expected_delay:
        assert shooter.distance_m == 0
        assert shooter.max_reach_m == 0
    else:
        assert shooter.max_reach_m <= result.loc[result.player_id == 2, "max_reach_m"].iloc[0]


def test_perimeter_shooter_is_eligible_for_automatic_selection(state_and_surface):
    state, surface = state_and_surface
    state.loc[state.player_id == 0, ["x_m", "y_m"]] = [-12, -4]
    state.loc[state.player_id.isin([1, 2, 3, 4]), "x_m"] = 10
    surface = surface.copy()
    surface["mass"] = 0.0
    surface.loc[(surface.x_m == -12) & (surface.y_m == -4), "mass"] = 1.0
    plan = assign_attacker_zones(state, surface, 1.7, crashers=1)
    assert plan.loc[plan.active, "player_id"].tolist() == [0]


def test_all_five_attackers_can_be_sent_to_rebound(state_and_surface):
    state, surface = state_and_surface
    result = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(0, 1, 2, 3, 4))
    assert result.active.all()
    assert (result.role == "Carga el rebote").all()


def test_delay_reaches_animation_payload_and_outcomes_do_not_drive_estimates(state_and_surface):
    from beforethebounce.landing import project_defender_positions
    from beforethebounce.simulation import rebound_simulation_payload
    from beforethebounce.opportunities import conversion_estimate

    state, surface = state_and_surface
    plan = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(0,))
    defenders = project_defender_positions(state, plan, surface)
    payload = rebound_simulation_payload(pd.DataFrame(), surface, plan, defenders, 1.7)
    assert next(player for player in payload["attackers"] if player["id"] == 0)["movementDelayS"] == pytest.approx(estimated_rim_arrival_s(7.0) / 2)
    assert all(player["movementDelayS"] == 0 for player in payload["attackers"] if player["id"] != 0)
    expected = conversion_estimate(state, surface, 1.7, plan, defenders)
    changed_outcome = state.assign(actual_offensive_rebound=1, rebound_x_m=999, rebound_y_m=999)
    assert conversion_estimate(changed_outcome, surface, 1.7, plan, defenders) == expected
