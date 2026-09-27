import numpy as np
import pandas as pd
import pytest
from beforethebounce.landing import assign_attacker_zones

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

@pytest.mark.parametrize('selected,retreat', [((0,0),()),((8,),()),((0,1,2,3,4),()),((0,),(0,)),((1,),(8,))])
def test_invalid_selections_are_rejected(state_and_surface, selected, retreat):
    state,surface=state_and_surface
    with pytest.raises(ValueError):
        assign_attacker_zones(state,surface,1.7,selected_player_ids=selected,retreat_player_ids=retreat)
