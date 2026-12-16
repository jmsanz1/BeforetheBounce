import numpy as np
from beforethebounce.landing import HOOP_X_M
import pandas as pd
import pytest
from beforethebounce.landing import (
    ROLE_BALANCE,
    ROLE_REBOUND,
    ROLE_TRANSITION,
    assign_attacker_zones,
    estimated_rim_arrival_s,
    recommend_strategy_profile,
)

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
    assert (retreat.role == ROLE_TRANSITION).all()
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
    assert int((result.role == ROLE_TRANSITION).sum()) == retreaters
    assert int((result.role == ROLE_BALANCE).sum()) == holders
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
    assert (result.role == ROLE_REBOUND).all()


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


def test_defenders_follow_rebounders_but_turn_to_the_ball_on_a_retreat(state_and_surface):
    from beforethebounce.landing import (
        DEFENDER_ROLE_TURNS_TO_REBOUND,
        ROLE_TRANSITION,
        defender_answer,
        project_defender_positions,
    )

    state, surface = state_and_surface
    plan = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(2,), retreat_player_ids=(0, 1))
    projected = project_defender_positions(state, plan, surface)
    assert projected.matchup.nunique() == 5
    turned = 0
    for defender in projected.itertuples():
        attacker = plan.loc[plan.player == defender.matchup].iloc[0]
        if attacker.role == ROLE_TRANSITION:
            # Nobody chases a retreating attacker towards half court while the
            # ball is in the air; the defender goes to the rebound instead.
            assert defender.role == DEFENDER_ROLE_TURNS_TO_REBOUND
            assert np.hypot(defender.x_target - HOOP_X_M, defender.y_target) <= np.hypot(defender.x_current - HOOP_X_M, defender.y_current) + 1e-9
            turned += 1
        else:
            # Everyone else answers their man by the fitted rule, correcting a
            # poor release shade even when the man holds.
            answer = defender_answer(
                np.array([attacker.x_current, attacker.y_current]), np.array([defender.x_current, defender.y_current]),
                np.array([attacker.x_target, attacker.y_target]), defender.flight_s,
                state.loc[state.player_id == defender.player_id, ["vx_m_s", "vy_m_s"]].fillna(0.0).to_numpy(dtype=float)[0]
                if {"vx_m_s", "vy_m_s"} <= set(state.columns) else None,
            )
            assert np.allclose((defender.x_target, defender.y_target), answer)
        assert -14.325 <= defender.x_target <= 14.325
        assert -7.62 <= defender.y_target <= 7.62
    assert turned == 2

    # A changed rebounding destination must still move its defender.
    changed = plan.copy()
    changed.loc[changed.player_id == 2, "y_target"] += 2
    following = project_defender_positions(state, changed, surface)
    first = projected.loc[projected.matchup == "Player 02"].iloc[0]
    second = following.loc[following.matchup == "Player 02"].iloc[0]
    assert (first.x_target, first.y_target) != pytest.approx((second.x_target, second.y_target))


def test_defender_projection_ignores_future_landing_and_winner(state_and_surface):
    from beforethebounce.landing import project_defender_positions

    state, surface = state_and_surface
    plan = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(0, 1, 2, 3, 4))
    before = project_defender_positions(state, plan, surface)
    after = project_defender_positions(state.assign(rebound_x_m=99, rebound_y_m=99, won=1), plan, surface)
    pd.testing.assert_frame_equal(before, after)


def test_position_contest_follows_the_release_time_rim_advantage():
    from beforethebounce.landing import HOOP_X_M, _proportional_follow_position

    hoop = np.array([HOOP_X_M, 0.0])
    radius = lambda point: float(np.linalg.norm(np.asarray(point, dtype=float) - hoop))
    target = np.array([HOOP_X_M + 1.4, 0.6])

    # The defender starts clearly nearer the basket, so they keep the inside.
    attacker = np.array([HOOP_X_M + 4.0, 2.0])
    inside_defender = np.array([HOOP_X_M + 3.0, 1.5])
    kept = _proportional_follow_position(attacker, inside_defender, target)
    assert radius(kept) < radius(target)

    # The attacker starts clearly nearer the basket, so the defender finishes
    # behind them. This is the case the old unconditional clamp got wrong.
    trailing_defender = np.array([HOOP_X_M + 5.2, 2.4])
    behind = _proportional_follow_position(attacker, trailing_defender, target)
    assert radius(behind) > radius(target)

    # Within the parallel band neither wins the front, so they finish alongside
    # each other: same radius, separated laterally by at least a body.
    level_defender = np.array([HOOP_X_M + 3.732, 2.463])
    alongside = _proportional_follow_position(attacker, level_defender, target)
    assert radius(alongside) == pytest.approx(radius(target), abs=1e-6)
    assert np.linalg.norm(alongside - target) >= 0.41

    for point in (kept, behind, alongside):
        assert -14.325 <= point[0] <= 14.325
        assert -7.62 <= point[1] <= 7.62


def test_projected_defence_keeps_both_contest_outcomes(state_and_surface):
    from beforethebounce.landing import HOOP_X_M, project_defender_positions

    state, surface = state_and_surface
    plan = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(1, 2, 3))
    projected = project_defender_positions(state, plan, surface)
    hoop = np.array([HOOP_X_M, 0.0])
    for defender in projected.itertuples():
        attacker = plan.loc[plan.player == defender.matchup].iloc[0]
        if attacker.distance_m < 1e-9:
            continue
        release_advantage = float(np.linalg.norm([
            attacker.x_current - hoop[0], attacker.y_current - hoop[1],
        ])) - float(np.linalg.norm([defender.x_current - hoop[0], defender.y_current - hoop[1]]))
        if release_advantage <= 0.35:
            continue
        # Only a defender who starts nearer the basket is guaranteed the inside,
        # and the travel cap may still leave them short of it.
        assert defender.distance_m <= attacker.distance_m + 1e-9


def test_paint_entry_costs_reach_only_against_a_hoop_side_defender():
    from beforethebounce.landing import HOOP_X_M, _paint_entry_resistance

    attackers = pd.DataFrame([dict(x_m=-7.0, y_m=0.0)])
    zones = pd.DataFrame([dict(x_m=-12.0, y_m=0.0)])
    inside = pd.DataFrame([dict(x_m=-10.5, y_m=0.3)])
    behind = pd.DataFrame([dict(x_m=-5.0, y_m=0.3)])
    wide = pd.DataFrame([dict(x_m=-10.5, y_m=6.5)])

    denied = _paint_entry_resistance(attackers, inside, zones, [0])[0, 0]
    trailing = _paint_entry_resistance(attackers, behind, zones, [0])[0, 0]
    distant = _paint_entry_resistance(attackers, wide, zones, [0])[0, 0]
    assert denied > 0.5
    assert denied <= 1.4
    assert trailing == 0.0
    assert distant < 0.05

    # A route that never enters the restricted area is never charged for it.
    perimeter = pd.DataFrame([dict(x_m=-9.0, y_m=5.0)])
    assert _paint_entry_resistance(attackers, inside, perimeter, [0])[0, 0] == 0.0
    assert HOOP_X_M < -12.0


def test_staging_never_sits_under_or_behind_the_basket():
    from beforethebounce.landing import HOOP_X_M, PAINT_HALF_WIDTH_M, RIM_KEEP_OUT_M, clear_of_the_rim

    def gap(point):
        return float(np.hypot(point[0] - HOOP_X_M, point[1]))

    # Directly under the rim is pushed out to the restricted-area arc.
    under = clear_of_the_rim(HOOP_X_M + 0.3, 0.2)
    assert gap(under) == pytest.approx(RIM_KEEP_OUT_M, abs=1e-6)

    # Exactly on the rim is degenerate and steps out towards the free-throw line.
    on_rim = clear_of_the_rim(HOOP_X_M, 0.0)
    assert on_rim == (pytest.approx(HOOP_X_M + RIM_KEEP_OUT_M), pytest.approx(0.0))

    # Behind the basket inside the lane comes back in front of it.
    behind = clear_of_the_rim(HOOP_X_M - 0.9, 0.4)
    assert behind[0] >= HOOP_X_M
    assert gap(behind) >= RIM_KEEP_OUT_M - 1e-9

    # A wide baseline position is not behind the basket and is left alone.
    corner = clear_of_the_rim(HOOP_X_M - 1.2, 6.4)
    assert corner == (pytest.approx(HOOP_X_M - 1.2), pytest.approx(6.4))
    assert abs(corner[1]) > PAINT_HALF_WIDTH_M

    # Anything already clear is untouched.
    clear = clear_of_the_rim(HOOP_X_M + 2.4, -1.1)
    assert clear == (pytest.approx(HOOP_X_M + 2.4), pytest.approx(-1.1))


def test_plan_and_projected_defence_respect_the_rim_keep_out(state_and_surface):
    from beforethebounce.landing import (
        HOOP_X_M,
        PAINT_HALF_WIDTH_M,
        RIM_KEEP_OUT_M,
        project_defender_positions,
    )

    state, surface = state_and_surface
    plan = assign_attacker_zones(state, surface, 1.7, selected_player_ids=(0, 1, 2, 3, 4))
    projected = project_defender_positions(state, plan, surface)
    for frame in (plan, projected):
        for row in frame.itertuples():
            gap = float(np.hypot(row.x_target - HOOP_X_M, row.y_target))
            assert gap >= RIM_KEEP_OUT_M - 1e-6
            assert not (row.x_target < HOOP_X_M and abs(row.y_target) < PAINT_HALF_WIDTH_M)


def _plan_row(player, role, x_target, y_target):
    return dict(player=player, role=role, x_target=x_target, y_target=y_target)


def test_recommendation_summary_states_the_plan_and_the_binding_reason():
    from beforethebounce.explain import describe_plan
    from beforethebounce.landing import HOOP_X_M, ROLE_REBOUND, ROLE_TRANSITION

    plan = pd.DataFrame([
        _plan_row("Patty Mills", ROLE_REBOUND, HOOP_X_M + 1.6, 1.4),
        _plan_row("Rokas Giedraitis", ROLE_REBOUND, HOOP_X_M + 1.6, -1.4),
        _plan_row("Aaron Doornekamp", ROLE_TRANSITION, -4.0, 1.0),
    ])
    detail = {
        "selectedRebounders": 2,
        "expectedOffensiveRebound": 0.134,
        "maximumRebounders": 4,
        "nearMaxGap": 0.01,
        "planAttackCoverage": 0.201,
        "holdAttackCoverage": 0.011,
        "runningDefenders": ["Facundo Campazzo"],
        "unattendedRunners": [],
        "coverageDecidedPlan": False,
        "candidates": [
            {"rebounders": 2, "expectedOffensiveRebound": 0.134, "attackCoverage": 0.201, "unattendedRunners": []},
            {"rebounders": 3, "expectedOffensiveRebound": 0.166, "attackCoverage": 0.251,
             "unattendedRunners": ["Facundo Campazzo"]},
        ],
    }
    summary = describe_plan(plan, detail, shot_y_m=0.8)

    # The instruction names the crashers, where they go and what it is worth.
    assert "Mills and Giedraitis attack the rebound" in summary["action"]
    assert "one either side of the rim" in summary["action"]
    assert "Doornekamp gets back" in summary["action"]
    assert "13%" in summary["action"]
    # The reason is the one constraint that decided it, not a list.
    assert "Campazzo running free" in summary["reason"]
    assert "stops at 2" in summary["reason"]
    assert "3 points" in summary["reason"]


def test_recommendation_summary_reports_an_unprotected_transition_and_a_no_crash_plan():
    from beforethebounce.explain import describe_plan
    from beforethebounce.landing import HOOP_X_M, ROLE_REBOUND, ROLE_TRANSITION

    everyone_crashes = pd.DataFrame([
        _plan_row(f"Player {index:02}", ROLE_REBOUND, HOOP_X_M + 1.5, 0.2 * index)
        for index in range(5)
    ])
    detail = {
        "selectedRebounders": 5, "expectedOffensiveRebound": 0.19, "maximumRebounders": 5,
        "nearMaxGap": 0.01, "planAttackCoverage": 0.35, "holdAttackCoverage": 0.44,
        "runningDefenders": [], "unattendedRunners": [], "coverageDecidedPlan": False,
        "candidates": [{"rebounders": 5, "expectedOffensiveRebound": 0.19, "attackCoverage": 0.35,
                        "unattendedRunners": []}],
    }
    summary = describe_plan(everyone_crashes, detail)
    assert "Nobody is left to protect the transition" in summary["action"]
    # Coverage below holding must not be quoted as if it were a gain.
    assert "against 44%" not in summary["reason"]

    nobody_crashes = pd.DataFrame([
        _plan_row(f"Player {index:02}", ROLE_TRANSITION, -4.0, 0.5 * index) for index in range(5)
    ])
    detail = dict(detail, selectedRebounders=0, expectedOffensiveRebound=0.005,
                  candidates=[{"rebounders": 0, "expectedOffensiveRebound": 0.005,
                               "attackCoverage": 0.15, "unattendedRunners": []},
                              {"rebounders": 1, "expectedOffensiveRebound": 0.004,
                               "attackCoverage": 0.15, "unattendedRunners": []}])
    summary = describe_plan(nobody_crashes, detail)
    assert summary["action"].startswith("Send nobody to the rebound")
    assert "transition is worth more than the contest" in summary["reason"]

    # When nobody can reach the rebounding area there is no larger plan to compare.
    detail = dict(detail, candidates=detail["candidates"][:1])
    assert "Nobody can reach the rebounding area" in describe_plan(nobody_crashes, detail)["reason"]


def test_recommendation_summary_says_when_only_some_attackers_can_reach():
    from beforethebounce.explain import describe_plan
    from beforethebounce.landing import HOOP_X_M, ROLE_REBOUND, ROLE_TRANSITION

    plan = pd.DataFrame([
        _plan_row(f"Player {index:02}", ROLE_REBOUND if index < 2 else ROLE_TRANSITION, HOOP_X_M + 1.5, 0.4 * index)
        for index in range(5)
    ])
    detail = {
        "selectedRebounders": 2, "expectedOffensiveRebound": 0.3, "maximumRebounders": 5,
        "nearMaxGap": 0.01, "planAttackCoverage": 0.4, "holdAttackCoverage": 0.1,
        "runningDefenders": [], "unattendedRunners": [], "coverageDecidedPlan": False,
        "candidates": [{"rebounders": k, "expectedOffensiveRebound": 0.15 * k, "attackCoverage": 0.2 * k,
                        "unattendedRunners": []} for k in range(3)],
    }
    assert "Only 2 attackers can reach the rebounding area" in describe_plan(plan, detail)["reason"]


def test_recommendation_summary_says_when_the_evidence_cap_decided():
    from beforethebounce.explain import describe_plan
    from beforethebounce.landing import HOOP_X_M, ROLE_REBOUND, ROLE_TRANSITION

    plan = pd.DataFrame([
        _plan_row("Patty Mills", ROLE_REBOUND, HOOP_X_M + 1.6, 1.4),
        _plan_row("Rokas Giedraitis", ROLE_REBOUND, HOOP_X_M + 1.6, -1.4),
        _plan_row("Aaron Doornekamp", ROLE_REBOUND, HOOP_X_M + 2.2, 0.0),
        _plan_row("Chuma Okeke", ROLE_TRANSITION, -4.0, 1.0),
    ])
    detail = {
        "selectedRebounders": 3, "expectedOffensiveRebound": 0.36, "maximumRebounders": 5,
        "nearMaxGap": 0.01, "planAttackCoverage": 0.4, "holdAttackCoverage": 0.1,
        "runningDefenders": [], "unattendedRunners": [], "coverageDecidedPlan": False,
        "evidenceCap": 3, "evidenceCapApplied": True,
        "candidates": [
            {"rebounders": 3, "expectedOffensiveRebound": 0.36, "attackCoverage": 0.4, "unattendedRunners": []},
            {"rebounders": 4, "expectedOffensiveRebound": 0.42, "attackCoverage": 0.5, "unattendedRunners": []},
        ],
    }
    reason = describe_plan(plan, detail)["reason"]
    assert "6 points in the model" in reason
    assert "stops at 3" in reason
    assert "only six misses" in reason


def test_the_shooter_is_guarded_by_the_closest_defender_and_a_free_defender_goes_in():
    from beforethebounce.landing import FREE_DEFENDER_RIM_M, _match_defenders, free_defender_to_rebound

    attackers = pd.DataFrame({"x_m": [-7.0, -11.0, -10.0, -9.0, -5.0], "y_m": [-4.3, -7.0, 2.0, -1.0, 0.0],
                              "shooter": [1, 0, 0, 0, 0], "player_id": range(5), "matchup_id": [9, 5, np.nan, np.nan, np.nan]})
    defenders = pd.DataFrame({"x_m": [-7.0, -10.0, -10.5, -9.5, -6.0], "y_m": [-3.2, -4.6, 1.5, -1.2, 0.3],
                              "player_id": range(5, 10), "matchup_id": [1, 0, np.nan, np.nan, np.nan]})
    order = _match_defenders(attackers, defenders)
    # The tracked ids pair the shooter with a defender 3 m away; the one in his face is his man.
    assert order[0] == 0 and order[1] == 1
    end = free_defender_to_rebound(np.array([-6.0, 3.0]), np.zeros(2), 1.8)
    start_gap = np.hypot(-6.0 - HOOP_X_M, 3.0)
    assert FREE_DEFENDER_RIM_M - 1e-6 <= np.hypot(end[0] - HOOP_X_M, end[1]) < start_gap


def test_a_defender_is_never_dragged_away_from_the_rim():
    from beforethebounce.landing import defender_answer
    from beforethebounce.refine import follow_answers

    man_start, defender_start = np.array([HOOP_X_M + 2.5, 2.0]), np.array([HOOP_X_M + 2.0, 1.5])
    man_end = np.array([HOOP_X_M + 6.0, 4.5])
    start_gap = np.hypot(*(defender_start - [HOOP_X_M, 0.0]))
    end = defender_answer(man_start, defender_start, man_end, 1.8, np.zeros(2))
    assert np.hypot(end[0] - HOOP_X_M, end[1]) <= start_gap + 1e-9
    vector = follow_answers(man_end[None, :], man_start, defender_start, np.zeros(2), 1.8)[0]
    assert np.hypot(vector[0] - HOOP_X_M, vector[1]) <= start_gap + 1e-9


def test_a_defender_never_does_less_than_they_really_did():
    """In Real play the tracked rim-time spot is a floor: a plan cannot take a crashing defender out."""
    import numpy as np
    from beforethebounce.landing import at_least_as_close
    from beforethebounce.refine import follow_answers

    crashed = (HOOP_X_M + 2.0, 1.0)
    reached = float(np.hypot(2.0, 1.0))
    # Projected out on the perimeter: they close in along their own line, as near as they really got.
    pulled = np.array(at_least_as_close((HOOP_X_M + 7.0, 2.0), crashed))
    assert np.isclose(np.hypot(pulled[0] - HOOP_X_M, pulled[1]), reached)
    assert np.isclose(pulled[1] / (pulled[0] - HOOP_X_M), 2.0 / 7.0)
    # Projected even closer than they really got: the projection stands.
    closer = (HOOP_X_M + 1.0, 0.8)
    assert at_least_as_close(closer, crashed) == closer
    # No tracked spot (the Whiteboard): unchanged.
    assert at_least_as_close((HOOP_X_M + 7.0, 2.0), None) == (HOOP_X_M + 7.0, 2.0)
    assert at_least_as_close((HOOP_X_M + 7.0, 2.0), (np.nan, np.nan)) == (HOOP_X_M + 7.0, 2.0)
    # The refinement's vectorised answer applies the same floor.
    ends = follow_answers(
        np.array([[HOOP_X_M + 8.0, 4.0]]), np.array([HOOP_X_M + 7.0, 4.0]), np.array([HOOP_X_M + 6.5, 3.5]),
        np.zeros(2), 1.4, np.array(crashed),
    )
    assert np.isclose(np.hypot(ends[0][0] - HOOP_X_M, ends[0][1]), reached, atol=1e-6) or np.hypot(ends[0][0] - HOOP_X_M, ends[0][1]) < reached


def test_a_goal_side_defender_is_not_run_past():
    """A defender who starts nearer the rim than their man ends no farther from it than the man."""
    import numpy as np
    from beforethebounce.landing import defender_answer
    from beforethebounce.refine import follow_answers

    hoop = np.array([HOOP_X_M, 0.0])
    man_start, defender_start = np.array([HOOP_X_M + 3.0, -6.5]), np.array([HOOP_X_M + 2.6, -5.6])
    man_end = np.array([HOOP_X_M + 2.0, -4.0])
    end = np.array(defender_answer(man_start, defender_start, man_end, 1.0, np.zeros(2)))
    assert np.linalg.norm(end - hoop) <= np.linalg.norm(man_end - hoop) + 1e-6
    vectorised = follow_answers(man_end[None, :], man_start, defender_start, np.zeros(2), 1.0)[0]
    assert np.linalg.norm(vectorised - hoop) <= np.linalg.norm(man_end - hoop) + 1e-6
