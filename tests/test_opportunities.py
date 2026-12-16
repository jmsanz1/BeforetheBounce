import pandas as pd
import pytest

from beforethebounce.opportunities import defensive_rebound_shots, recommend_model_plan, summarize_opportunities


def test_cohort_excludes_offensive_and_unknown_outcomes_without_mutating_reference():
    reference = pd.DataFrame({"shooter": [1, 1, 1, 0], "actual_offensive_rebound": [0, 1, None, 0]})
    assert defensive_rebound_shots(reference).index.tolist() == [0]
    assert len(reference) == 4


def test_summary_counts_expectations_not_winners_and_keeps_negative_gains():
    result = summarize_opportunities([
        {"baseline": .2, "recommended": .7}, {"baseline": .4, "recommended": .1},
    ])
    assert result["defensive_rebounds"] == 2
    assert result["expected_oreb_recommended"] == pytest.approx(.8)
    assert result["expected_increment"] == pytest.approx(.2)
    assert summarize_opportunities([])["recommended_rate"] is None


def test_model_plan_uses_fewest_count_within_one_point_of_maximum(monkeypatch):
    choice = pd.DataFrame({"offense": [1] * 5, "player_id": range(5)})
    probabilities = {0: .10, 1: .25, 2: .39, 3: .445, 4: .451, 5: .454}

    def assignment(_choice, _surface, _time, crashers=0, selected_player_ids=None, retreat_player_ids=(), require_rebound_area=False):
        selected = set(selected_player_ids if selected_player_ids is not None else range(crashers))
        return pd.DataFrame({"player_id": range(5), "active": [i in selected for i in range(5)]})

    monkeypatch.setattr("beforethebounce.opportunities.assign_attacker_zones", assignment)
    monkeypatch.setattr("beforethebounce.opportunities.project_defender_positions", lambda *args: pd.DataFrame())
    monkeypatch.setattr(
        "beforethebounce.opportunities.simulated_offensive_rebound_probability",
        lambda _surface, recommendation, _defenders: probabilities[int(recommendation.active.sum())],
    )
    # The evidence cap is lifted so the materiality band is tested on its own.
    recommendation, _, detail = recommend_model_plan(choice, pd.DataFrame(), 1.7, evidence_cap=5)
    assert int(recommendation.active.sum()) == 3
    assert detail["selectedRebounders"] == 3
    assert detail["maximumExpectedOffensiveRebound"] == pytest.approx(.454)


def _tied_plan_fixture(monkeypatch, coverage_sequence):
    """Every count ties on probability, so only spatial coverage separates them.

    The sequence is consumed in call order: the holding baseline first, then
    zero through five rebounders.
    """
    choice = pd.DataFrame({"offense": [1] * 5, "player_id": range(5)})
    remaining = list(coverage_sequence)

    def assignment(_choice, _surface, _time, crashers=0, selected_player_ids=None, retreat_player_ids=(), require_rebound_area=False):
        selected = set(selected_player_ids if selected_player_ids is not None else range(crashers))
        return pd.DataFrame({"player_id": range(5), "active": [i in selected for i in range(5)]})

    monkeypatch.setattr("beforethebounce.opportunities.assign_attacker_zones", assignment)
    monkeypatch.setattr("beforethebounce.opportunities.project_defender_positions", lambda *args: pd.DataFrame())
    monkeypatch.setattr(
        "beforethebounce.opportunities.simulated_offensive_rebound_probability",
        lambda *args: .40,
    )
    monkeypatch.setattr(
        "beforethebounce.opportunities.team_heatmap_coverage",
        lambda *args: {"attack": remaining.pop(0), "defence": .1},
    )
    return choice


def test_model_plan_prefers_coverage_when_probability_is_materially_tied(monkeypatch):
    # Probability ties everywhere, so the best covering plan wins: three rebounders.
    choice = _tied_plan_fixture(monkeypatch, [.30, .20, .21, .22, .34, .34, .34])
    _, _, detail = recommend_model_plan(choice, pd.DataFrame(), 1.7)
    assert detail["selectedRebounders"] == 3
    assert detail["holdAttackCoverage"] == pytest.approx(.30)
    assert detail["planAttackCoverage"] == pytest.approx(.34)
    assert detail["maximumAttackCoverage"] == pytest.approx(.34)
    assert detail["coverageDecidedPlan"] is True


def test_model_plan_never_moves_more_players_for_a_tied_coverage(monkeypatch):
    # Zero rebounders already covers as much as any larger plan, so it is chosen
    # and the detail reports that coverage did not separate the candidates.
    choice = _tied_plan_fixture(monkeypatch, [.30, .34, .34, .341, .34, .339, .338])
    _, _, detail = recommend_model_plan(choice, pd.DataFrame(), 1.7)
    assert detail["selectedRebounders"] == 0
    assert detail["coverageDecidedPlan"] is False


def test_transition_floor_caps_rebounders_at_the_number_not_running(monkeypatch):
    # Two defenders are already beyond the arc on the midcourt side, so at most
    # three attackers may crash even though five would score better.
    from beforethebounce.landing import HOOP_X_M

    defenders = pd.DataFrame({
        "offense": [0] * 5,
        "player_id": range(5, 10),
        "player": [f"D{i}" for i in range(5)],
        "x_m": [HOOP_X_M + 1.0, HOOP_X_M + 1.0, HOOP_X_M + 1.0, -4.0, -3.0],
        "y_m": [0.0, 1.0, -1.0, 1.0, -1.0],
    })
    attackers = pd.DataFrame({
        "offense": [1] * 5, "player_id": range(5),
        "player": [f"A{i}" for i in range(5)],
        "x_m": [HOOP_X_M + 5.0] * 5, "y_m": [0.0] * 5,
    })
    choice = pd.concat([attackers, defenders], ignore_index=True)
    probabilities = {count: .10 + .05 * count for count in range(6)}

    def assignment(_choice, _surface, _time, crashers=0, selected_player_ids=None, retreat_player_ids=(), require_rebound_area=False):
        selected = set(selected_player_ids if selected_player_ids is not None else range(crashers))
        return pd.DataFrame({"player_id": range(5), "active": [i in selected for i in range(5)]})

    monkeypatch.setattr("beforethebounce.opportunities.assign_attacker_zones", assignment)
    monkeypatch.setattr("beforethebounce.opportunities.project_defender_positions", lambda *args: pd.DataFrame())
    monkeypatch.setattr(
        "beforethebounce.opportunities.simulated_offensive_rebound_probability",
        lambda _surface, recommendation, _defenders: probabilities[int(recommendation.active.sum())],
    )
    monkeypatch.setattr(
        "beforethebounce.opportunities.team_heatmap_coverage",
        lambda *args: {"attack": .2, "defence": .1},
    )
    _, _, detail = recommend_model_plan(choice, pd.DataFrame(), 1.7)
    assert detail["leakingDefenders"] == 2
    assert detail["maximumRebounders"] == 3
    assert detail["selectedRebounders"] <= 3
    assert detail["transitionFloorApplied"] is True


def test_automatic_plan_stops_at_the_largest_crash_the_games_support(monkeypatch):
    choice = pd.DataFrame({"offense": [1] * 5, "player_id": range(5)})
    probabilities = {0: .10, 1: .20, 2: .30, 3: .36, 4: .42, 5: .47}

    def assignment(_choice, _surface, _time, crashers=0, selected_player_ids=None, retreat_player_ids=(), require_rebound_area=False):
        selected = set(selected_player_ids if selected_player_ids is not None else range(crashers))
        return pd.DataFrame({"player_id": range(5), "active": [i in selected for i in range(5)]})

    monkeypatch.setattr("beforethebounce.opportunities.assign_attacker_zones", assignment)
    monkeypatch.setattr("beforethebounce.opportunities.project_defender_positions", lambda *args: pd.DataFrame())
    monkeypatch.setattr(
        "beforethebounce.opportunities.simulated_offensive_rebound_probability",
        lambda _surface, recommendation, _defenders: probabilities[int(recommendation.active.sum())],
    )
    monkeypatch.setattr(
        "beforethebounce.opportunities.team_heatmap_coverage",
        lambda *args: {"attack": .2, "defence": .1},
    )
    _, _, detail = recommend_model_plan(choice, pd.DataFrame(), 1.7)
    assert detail["selectedRebounders"] == 3
    assert detail["evidenceCap"] == 3
    assert detail["evidenceCapApplied"] is True
    # Larger plans are still evaluated and offered, only not chosen automatically.
    assert [item["withinEvidence"] for item in detail["candidates"]] == [True, True, True, True, False, False]
    assert detail["candidates"][5]["expectedOffensiveRebound"] == pytest.approx(.47)

    _, _, free = recommend_model_plan(choice, pd.DataFrame(), 1.7, evidence_cap=5)
    assert free["selectedRebounders"] == 5
    assert free["evidenceCapApplied"] is False


def test_plan_points_price_rebound_gain_against_transition():
    from beforethebounce.opportunities import plan_points
    grid = [{"crashers": "2", "back": "1", "quick_points": 0.3, "shots": 100}]
    points = plan_points(0.4, 2, 1, grid, 1.1)
    assert points["gainedPerMiss"] == pytest.approx(0.44)
    assert points["transitionPointsPerMiss"] == pytest.approx(0.18)
    assert points["netPerMiss"] == pytest.approx(0.26)


def test_each_crasher_gets_the_observed_lift_anchored_at_two():
    from beforethebounce.opportunities import crasher_lift, lifted_chance

    flat = [(1, 0.3), (2, 0.3), (3, 0.3)]
    lift = crasher_lift(flat, 0.468)
    assert lift == pytest.approx(0.468)
    assert lifted_chance(0.3, 2, lift) == pytest.approx(0.3)
    assert lifted_chance(0.3, 3, lift) > 0.3 > lifted_chance(0.3, 1, lift)
    # Past three the data stops: a fourth crasher adds nothing on top of the contest.
    assert lifted_chance(0.3, 4, lift) == pytest.approx(lifted_chance(0.3, 3, lift))
    assert crasher_lift(flat, None) == 0.0


def test_shooter_rules_follow_the_tracking():
    from beforethebounce.landing import SHOOTER_STEP_M, shooter_can_get_back

    assert SHOOTER_STEP_M == 2.0
    assert shooter_can_get_back("middle three", 7.2)
    assert not shooter_can_get_back("left wing three", 7.2)
    assert not shooter_can_get_back("right corner three", 6.8)


def test_players_inside_the_crash_line_at_release_count_as_rebounders(monkeypatch):
    from beforethebounce.landing import HOOP_X_M

    attackers = pd.DataFrame({
        "offense": [1] * 5, "player_id": range(5), "player": [f"A{i}" for i in range(5)],
        "x_m": [HOOP_X_M + 1.5, HOOP_X_M + 3.0, HOOP_X_M + 6.0, HOOP_X_M + 7.0, HOOP_X_M + 8.0], "y_m": [0.0] * 5,
    })
    defenders = pd.DataFrame({"offense": [0] * 5, "player_id": range(5, 10), "player": [f"D{i}" for i in range(5)],
                              "x_m": [HOOP_X_M + 1.0] * 5, "y_m": [0.0] * 5})
    choice = pd.concat([attackers, defenders], ignore_index=True)

    def assignment(_choice, _surface, _time, crashers=0, selected_player_ids=None, retreat_player_ids=(), require_rebound_area=False):
        selected = set(selected_player_ids if selected_player_ids is not None else range(4, 4 - crashers, -1))
        return pd.DataFrame({"player_id": range(5), "active": [i in selected for i in range(5)]})

    monkeypatch.setattr("beforethebounce.opportunities.assign_attacker_zones", assignment)
    monkeypatch.setattr("beforethebounce.opportunities.project_defender_positions", lambda *args: pd.DataFrame())
    monkeypatch.setattr("beforethebounce.opportunities.simulated_offensive_rebound_probability", lambda *args: 0.3)
    monkeypatch.setattr("beforethebounce.opportunities.team_heatmap_coverage", lambda *args: {"attack": .2, "defence": .1})
    _, _, detail = recommend_model_plan(choice, pd.DataFrame(), 1.7)
    counts = [item["rebounders"] for item in detail["candidates"]]
    assert min(counts) == 2
    assert all({0, 1} <= set(item["rebounderIds"]) for item in detail["candidates"])
