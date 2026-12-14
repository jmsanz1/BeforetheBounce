import numpy as np
import pandas as pd
import pytest

from beforethebounce.data import is_offensive_rebound
from beforethebounce.insights import (
    _add_shot_features,
    _logistic_slope,
    _rest_of_possession_points,
    _value_points,
    finding_frequency,
    finding_potential,
    finding_quick_strike,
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


def test_offensive_rebound_follows_the_rebounding_team_not_the_flag():
    shot = {"offTeamId": 7}
    # A team rebound flagged `defensive: false` that went out to the defence.
    assert not is_offensive_rebound({"defensive": False, "teamId": 9}, shot)
    assert is_offensive_rebound({"defensive": False, "teamId": 7}, shot)
    assert is_offensive_rebound({"defensive": False, "teamId": None}, shot)


def _lost_miss(game, crashers, back, delay, points):
    return {"game_id": game, "offensive_rebound": False, "crashers": crashers, "attackers_back": back,
            "defenders_back": 0, "shooter_back": back == 1 and crashers == 2, "deepest_attacker_m": 4.0 + 3.0 * back,
            "next_shot_delay_s": delay, "next_chance_points": points, "next_transition": delay < 8,
            "player_rebound": True}


def test_quick_strike_counts_only_scores_in_tagged_transitions():
    shots = pd.DataFrame([
        _lost_miss(1, 3, 0, 4.0, 2.0),      # nobody back: transition basket
        _lost_miss(1, 3, 0, 5.0, 0.0),      # transition shot, missed
        _lost_miss(2, 2, 1, 15.0, 3.0),     # scored, but in the half court
        _lost_miss(2, 1, 2, np.nan, 0.0),   # no shot at all
        {**_lost_miss(2, 2, 1, 3.0, 2.0), "offensive_rebound": True},  # not a defensive rebound
        {**_lost_miss(2, 2, 1, 3.0, 2.0), "player_rebound": False},    # team rebound: restarts with an inbound
        {**_lost_miss(1, 2, 1, 6.5, 2.0), "next_transition": False},   # quick shot, but not tagged as transition
    ])
    result = finding_quick_strike(shots)
    assert result["defensive_rebounds"] == 5
    assert result["quick_score_rate"] == pytest.approx(0.2)
    nobody_back = result["by_attackers_back"][0]
    assert nobody_back["label"] == "0" and nobody_back["shots"] == 2
    assert nobody_back["quick_shot_rate"] == pytest.approx(1.0)
    assert nobody_back["quick_score_rate"] == pytest.approx(0.5)
    assert nobody_back["quick_points"] == pytest.approx(1.0)
    cell = next(row for row in result["grid"] if row["crashers"] == "3+" and row["back"] == "0")
    assert cell["shots"] == 2 and cell["quick_score_rate"] == pytest.approx(0.5)
    assert result["by_deepest_attacker"][0]["label"] == "inside the arc"
    assert [row["shots"] for row in result["one_back_by_who"]] == [0, 2]


def test_rebound_value_charges_the_opponents_next_possession_in_both_branches():
    shots = pd.DataFrame({
        "game_id": [1, 1, 2, 2],
        "offensive_rebound": [True, True, False, False],
        "next_possession_points": [2.0, 0.0, 2.0, 0.0],
        "opponent_next_possession_points": [1.0, 1.0, 2.0, 0.0],
    })
    # Won: (2 - 1 + 0 - 1) / 2 = 0. Lost: (-2 - 0) / 2 = -1. Value = 1, not the 2 a double count gives.
    assert _value_points(shots) == pytest.approx(1.0)


def test_potential_splits_lost_rebounds_by_how_they_were_lost():
    shots = pd.DataFrame({
        "game_id": [1, 1, 1, 1],
        "offensive_rebound": [True, False, False, False],
        "player_rebound": [True, True, True, False],
        "nearest_attacker_at_rebound_m": [0.5, 1.0, 3.5, np.nan],
        "nearest_defender_at_rebound_m": [1.0, 0.4, 0.4, np.nan],
    })
    result = finding_potential(shots)
    assert result["counts"] == {"won": 1, "lost_contested": 1, "lost_uncontested": 1, "lost_out_of_play": 1}
    assert result["per_team_game"]["won"] == pytest.approx(0.5)
    # One contested rebound won, one lost: half. Half a given-away rebound per
    # team and game, contested at that rate, is a quarter.
    assert result["contested_win_rate"] == pytest.approx(0.5)
    assert result["recoverable_per_team_game"] == pytest.approx(0.25)
    assert result["by_contest_per_team_game"] == pytest.approx({
        "offensive_contested": 0.5, "offensive_uncontested": 0.0,
        "defensive_contested": 0.5, "defensive_uncontested": 0.5,
    })


def test_frequency_compares_second_chance_points_with_the_margin():
    chances = pd.DataFrame({"game_id": [1, 1, 2, 2], "outcome": ["FGX", "FGM", "FGX3", "TO"]})
    team_games = pd.DataFrame([
        {"game_id": 1, "team_id": 1, "points": 80, "misses": 40, "offensive_rebounds": 16, "second_chance_points": 9},
        {"game_id": 1, "team_id": 2, "points": 76, "misses": 40, "offensive_rebounds": 8, "second_chance_points": 3},
        {"game_id": 2, "team_id": 3, "points": 90, "misses": 30, "offensive_rebounds": 6, "second_chance_points": 4},
        {"game_id": 2, "team_id": 4, "points": 70, "misses": 30, "offensive_rebounds": 12, "second_chance_points": 6},
    ])
    result = finding_frequency(chances, team_games)
    assert result["missed_field_goal_share_of_chances"] == pytest.approx(0.5)
    assert result["rebound_opportunities_per_game"] == pytest.approx(70.0)
    assert result["second_chance_share_of_points"] == pytest.approx(22 / 316)
    assert result["games_second_chance_points_exceed_margin"] == (1, 2)
    assert result["games_higher_rate_team_won"] == (1, 2)
    # The average final score: winners 85, losers 73, losers' second chances 4.5.
    assert result["mean_winner_points"] == pytest.approx(85.0)
    assert result["mean_loser_points"] == pytest.approx(73.0)
    assert result["mean_margin"] == pytest.approx(12.0)
    assert result["mean_loser_second_chance_points"] == pytest.approx(4.5)
    assert result["mean_winner_second_chance_points"] == pytest.approx(6.5)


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


def test_hot_zone_covers_where_rebounds_cluster():
    from beforethebounce.insights import _hot_zone_cells, _in_cells

    hoop = np.array([-12.7, 0.0])
    rebounds = np.array([[-11.0, 2.0]] * 20 + [[-14.0, -3.0]] * 2)
    cells = _hot_zone_cells(rebounds, hoop, share=0.5)
    # Half of the density sits on the cluster, nowhere near the two strays.
    assert _in_cells(np.array([[-11.0, 2.0]]), cells).all()
    assert not _in_cells(np.array([[-14.0, -3.0]]), cells).any()


def test_matching_the_defense_with_one_back_raises_the_rate_when_balance_helps():
    from beforethebounce.insights import _match_one_back_gain

    rng = np.random.default_rng(0)
    balance = rng.integers(-3, 2, 400)
    shots = pd.DataFrame({
        "hot_attackers": np.clip(balance + 2, 0, None),
        "hot_defenders": 2,
        "attackers_back": rng.integers(0, 3, 400),
        "shot_class": rng.choice(["close", "mid", "three"], 400),
    })
    # Offensive rebounds become likelier the more even the hot zone is.
    shots["offensive_rebound"] = rng.random(400) < 1 / (1 + np.exp(-(-0.4 + 0.6 * balance)))
    now, matched = _match_one_back_gain(shots)
    assert 0 < now < 1 and 0 < matched < 1
    assert matched > now  # most misses here are short in the hot zone


def test_score_margin_is_seen_from_the_shooting_team():
    from beforethebounce.insights import _score_margin

    chance = {"homeStartScore": 50, "awayStartScore": 44}
    assert _score_margin(chance, team_id=1, home_id=1) == 6
    assert _score_margin(chance, team_id=2, home_id=1) == -6
    assert np.isnan(_score_margin({"homeStartScore": None, "awayStartScore": 3}, 1, 1))


def test_match_one_back_split_adds_up_to_the_headline_gain():
    from beforethebounce.insights import MATCH_SPLIT_GROUPS, _match_one_back_gain, _match_split_gain, _match_split_masks

    rng = np.random.default_rng(1)
    balance = rng.integers(-3, 2, 400)
    shots = pd.DataFrame({
        "hot_attackers": np.clip(balance + 2, 0, None),
        "hot_defenders": 2,
        "attackers_back": rng.integers(0, 3, 400),
        "shot_class": rng.choice(["close", "mid", "three"], 400),
    })
    shots["offensive_rebound"] = rng.random(400) < 1 / (1 + np.exp(-(-0.4 + 0.6 * balance)))
    now, matched = _match_one_back_gain(shots)
    parts = [_match_split_gain(shots, group) for group, _ in MATCH_SPLIT_GROUPS]
    assert sum(parts) == pytest.approx(matched - now, abs=1e-6)
    masks = _match_split_masks(shots)
    assert sum(mask.astype(int) for mask in masks.values()).max() == 1  # every miss in exactly one group


def test_stint_minutes_restart_after_a_player_sits():
    from beforethebounce.insights import _stint_minutes

    def chance(index, clock, players):
        return {"id": f"c{index}", "period": 1, "startFrame": index, "startGameClock": clock, "offPlayerIds": players, "defPlayerIds": []}

    stints = _stint_minutes([chance(0, 600, [1, 2]), chance(1, 480, [1, 2]), chance(2, 360, [1]), chance(3, 240, [1, 2])])
    assert stints[("c1", 1)] == pytest.approx(2.0)
    assert stints[("c3", 1)] == pytest.approx(6.0)
    assert stints[("c3", 2)] == pytest.approx(0.0)


def test_frequency_keeps_the_home_team_first_whoever_won():
    chances = pd.DataFrame({"game_id": [1], "outcome": ["FGX"]})
    team_games = pd.DataFrame([
        {"game_id": 1, "team_id": 1, "team": "Hosts", "home": True, "points": 75, "misses": 40, "offensive_rebounds": 10, "second_chance_points": 5},
        {"game_id": 1, "team_id": 2, "team": "Visitors", "home": False, "points": 97, "misses": 40, "offensive_rebounds": 12, "second_chance_points": 7},
    ])
    game = finding_frequency(chances, team_games)["games"][0]
    assert (game["home"], game["home_points"], game["away_points"], game["away"]) == ("Hosts", 75, 97, "Visitors")
    assert game["winner"] == "Visitors"
