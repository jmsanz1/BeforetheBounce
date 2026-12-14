from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from beforethebounce.designer import (
    apply_manual_positions,
    classify_shot,
    expected_points,
    linked_defender_pairs,
    move_shooter_with_matched_defender,
    positions_with_following_defenders,
    proportion_support_interval,
)


def _choice_set() -> pd.DataFrame:
    rows = []
    attack = [(-10.0, 4.0), (-11.0, 1.0), (-9.0, -2.0), (-7.0, 5.0), (-8.0, -5.0)]
    defence = [(-10.6, 3.6), (-11.4, 0.8), (-9.5, -2.3), (-7.5, 4.7), (-8.5, -4.6)]
    for index, (x_m, y_m) in enumerate([*attack, *defence], start=1):
        offensive = index <= 5
        rows.append(
            {
                "option_id": str(index),
                "player_id": index,
                "player": f"Player {index}",
                "offense": float(offensive),
                "shooter": float(index == 1),
                "matchup_id": index + 5 if offensive else index - 5,
                "x_m": x_m,
                "y_m": y_m,
                "shot_x_m": -10.0,
                "shot_y_m": 4.0,
                "shot_distance_m": 7.0,
                "three": 1.0,
                "region": "left wing three",
                "shot_clock": 8.0,
                "contest_score": 1.0,
            }
        )
    return pd.DataFrame(rows)


def test_classify_shot_uses_fiba_arc_and_corner_line() -> None:
    assert classify_shot(-13.8, 6.9)["three"] is True
    assert classify_shot(-12.7, 0.0)["three"] is False
    assert classify_shot(-5.8, 0.0)["three"] is True


def test_closeout_uses_nearest_defender_and_preserves_gap_and_rim_geometry() -> None:
    choice = _choice_set()
    choice.index = range(100, 110)
    choice.loc[choice["player_id"] == 1, "matchup_id"] = 7
    moved, metadata = move_shooter_with_matched_defender(choice, -7.5, -1.5)

    assert metadata["defender_id"] == 6
    assert metadata["selection"] == "nearest_at_release"
    assert metadata["distance_after_m"] == pytest.approx(metadata["target_distance_m"], abs=0.04)
    assert metadata["hoop_distance_after_m"] == pytest.approx(metadata["target_hoop_distance_m"], abs=0.04)


def test_untouched_release_preserves_both_closeout_distances() -> None:
    choice = _choice_set()
    moved, metadata = move_shooter_with_matched_defender(choice, -10.0, 4.0)
    defender = moved.loc[moved["player_id"] == metadata["defender_id"]].iloc[0]
    assert metadata["distance_after_m"] == pytest.approx(metadata["preserved_distance_m"], abs=0.01)
    assert metadata["hoop_distance_after_m"] == pytest.approx(metadata["hoop_distance_m"], abs=0.01)
    assert -7.62 < defender["y_m"] < 7.62


def test_close_shot_scales_the_entire_closeout_triangle_proportionally() -> None:
    choice = _choice_set()
    hoop = np.array([-41.75 * 0.3048, 0.0])
    shooter = choice.loc[choice["player_id"] == 1, ["x_m", "y_m"]].iloc[0].to_numpy(float)
    target = hoop + 0.5 * (shooter - hoop)
    _, metadata = move_shooter_with_matched_defender(choice, float(target[0]), float(target[1]))

    assert metadata["relative_scale"] == pytest.approx(0.5)
    assert metadata["target_distance_m"] == pytest.approx(metadata["preserved_distance_m"] * 0.5)
    assert metadata["target_hoop_distance_m"] == pytest.approx(metadata["hoop_distance_m"] * 0.5)
    assert metadata["distance_after_m"] == pytest.approx(metadata["target_distance_m"], abs=0.02)
    assert metadata["hoop_distance_after_m"] == pytest.approx(metadata["target_hoop_distance_m"], abs=0.02)


def test_central_shot_centres_a_lateral_closeout() -> None:
    choice = _choice_set()
    hoop = np.array([-41.75 * 0.3048, 0.0])
    shooter = choice.loc[choice["player_id"] == 1, ["x_m", "y_m"]].iloc[0].to_numpy(float)
    target = np.array([hoop[0] + np.linalg.norm(shooter - hoop), 0.0])
    moved, metadata = move_shooter_with_matched_defender(choice, float(target[0]), float(target[1]))
    defender = moved.loc[moved["player_id"] == metadata["defender_id"]].iloc[0]

    assert metadata["lateral_factor"] == pytest.approx(0.0)
    assert defender["y_m"] == pytest.approx(0.0, abs=0.01)
    assert metadata["distance_after_m"] == pytest.approx(metadata["target_distance_m"], abs=0.04)
    assert metadata["hoop_distance_after_m"] == pytest.approx(metadata["target_hoop_distance_m"], abs=0.04)


def test_opposite_corner_mirrors_the_closeout_side() -> None:
    choice = _choice_set()
    moved, metadata = move_shooter_with_matched_defender(choice, -10.0, -4.0)
    defender = moved.loc[moved["player_id"] == metadata["defender_id"]].iloc[0]

    assert metadata["lateral_factor"] == pytest.approx(-1.0)
    assert defender["x_m"] == pytest.approx(-10.6, abs=0.01)
    assert defender["y_m"] == pytest.approx(-3.6, abs=0.01)
    assert metadata["distance_after_m"] == pytest.approx(metadata["target_distance_m"], abs=0.01)
    assert metadata["hoop_distance_after_m"] == pytest.approx(metadata["target_hoop_distance_m"], abs=0.01)


def test_closeout_defender_stays_inside_court_near_sideline() -> None:
    choice = _choice_set()
    moved, metadata = move_shooter_with_matched_defender(choice, -10.0, 7.60)
    defender = moved.loc[moved["player_id"] == metadata["defender_id"]].iloc[0]
    assert -14.325 < defender["x_m"] < 0.0
    assert -7.62 < defender["y_m"] < 7.62
    assert metadata["distance_after_m"] > 0


def test_manual_player_positions_rebuild_release_geometry() -> None:
    choice = _choice_set()
    moved = apply_manual_positions(choice, ((2, -8.0, 2.0), (7, -9.0, 1.5)), locked_player_ids=(1,))
    attacker = moved.loc[moved["player_id"] == 2].iloc[0]
    defender = moved.loc[moved["player_id"] == 7].iloc[0]

    assert (attacker["x_m"], attacker["y_m"]) == pytest.approx((-8.0, 2.0))
    assert (defender["x_m"], defender["y_m"]) == pytest.approx((-9.0, 1.5))
    assert attacker["nearest_opponent_m"] == pytest.approx(np.hypot(1.0, 0.5))


def test_manual_positions_reject_shooter_and_out_of_bounds_edits() -> None:
    choice = _choice_set()
    with pytest.raises(ValueError, match="shooter position"):
        apply_manual_positions(choice, ((1, -8.0, 0.0),), locked_player_ids=(1,))
    with pytest.raises(ValueError, match="media pista"):
        apply_manual_positions(choice, ((2, 0.5, 0.0),), locked_player_ids=(1,))


def test_primary_defender_follows_a_manually_moved_attacker() -> None:
    choice = _choice_set()
    choice.loc[len(choice)] = {"player_id": np.nan, "offense": 0.0, "shooter": 0.0}
    expanded, pairs, automatic = positions_with_following_defenders(
        choice,
        ((2, -8.0, 2.0),),
        reserved_defender_ids=(6,),
    )
    positions = {player_id: (x_m, y_m) for player_id, x_m, y_m in expanded}

    assert dict(pairs)[2] == 7
    assert positions[2] == pytest.approx((-8.0, 2.0))
    assert automatic == (7,)
    hoop = np.array([-41.75 * 0.3048, 0.0])
    target_attacker = np.array(positions[2])
    target_defender = np.array(positions[7])
    # Goal-side, at a guarding cushion, close to the attacker-rim line.
    assert np.linalg.norm(target_defender - hoop) < np.linalg.norm(target_attacker - hoop)
    assert 0.5 <= np.linalg.norm(target_defender - target_attacker) <= 3.0
    to_rim = (hoop - target_attacker) / np.linalg.norm(hoop - target_attacker)
    to_defender = (target_defender - target_attacker) / np.linalg.norm(target_defender - target_attacker)
    assert np.degrees(np.arccos(np.clip(to_rim @ to_defender, -1, 1))) <= 20.0 + 1e-6


def test_a_help_defender_does_not_stay_in_the_middle_when_the_attacker_moves_to_the_wing() -> None:
    from beforethebounce.designer import following_defender_position
    hoop = np.array([-41.75 * 0.3048, 0.0])
    # Help defender sagging into the lane, 4m off an attacker in the corner.
    attacker, defender = np.array([-13.5, 6.8]), np.array([-11.5, 2.0])
    wing = np.array([-8.5, 4.5])
    moved = following_defender_position(attacker, defender, wing)
    to_rim = (hoop - wing) / np.linalg.norm(hoop - wing)
    offset = moved - wing
    assert np.linalg.norm(offset) <= 3.0 + 1e-6
    assert np.degrees(np.arccos(np.clip(to_rim @ offset / np.linalg.norm(offset), -1, 1))) <= 20.0 + 1e-6
    # At the top of the key the defender stands square, on the line to the rim.
    top = following_defender_position(attacker, defender, np.array([-5.5, 0.0]))
    assert abs(top[1]) < 1e-6 and top[0] < -5.5


def test_primary_defender_mirrors_its_shade_when_attacker_crosses_court() -> None:
    choice = _choice_set()
    expanded, _, automatic = positions_with_following_defenders(
        choice,
        ((2, -11.0, -1.0),),
        reserved_defender_ids=(6,),
    )
    positions = {player_id: (x_m, y_m) for player_id, x_m, y_m in expanded}

    assert automatic == (7,)
    from beforethebounce.designer import following_defender_position
    same_side = following_defender_position(np.array([-11.0, 1.0]), np.array([-11.4, 0.8]), np.array([-11.0, 1.0]))
    assert positions[7] == pytest.approx((same_side[0], -same_side[1]), abs=0.02)


def test_manual_defender_position_overrides_automatic_following() -> None:
    choice = _choice_set()
    expanded, pairs, automatic = positions_with_following_defenders(
        choice,
        ((2, -8.0, 2.0), (7, -9.0, 1.5)),
        reserved_defender_ids=(6,),
    )
    positions = {player_id: (x_m, y_m) for player_id, x_m, y_m in expanded}

    assert linked_defender_pairs(choice, reserved_defender_ids=(6,)) == pairs
    assert positions[7] == pytest.approx((-9.0, 1.5))
    assert automatic == ()


def test_expected_points_adds_only_missed_shot_second_chance_value() -> None:
    first, total = expected_points(0.40, 3, 0.30, 1.10)
    assert first == pytest.approx(1.20)
    assert total == pytest.approx(1.20 + 0.60 * 0.30 * 1.10)
    assert total > first


def test_support_interval_tightens_with_more_effective_samples() -> None:
    low_small, high_small = proportion_support_interval(0.40, 20)
    low_large, high_large = proportion_support_interval(0.40, 200)

    assert low_small < 0.40 < high_small
    assert low_large < 0.40 < high_large
    assert high_large - low_large < high_small - low_small
