"""Release-position advice: what one step before the shot is worth.

A coach cannot steer a player once the ball is in the air; they control where
the player stands when it leaves the hand. This module holds a plan's roles
fixed, moves one planned rebounder at a time a short step from their release
position, lets the matched defender follow, and reports how the plan's modelled
offensive-rebound probability changes. Players the plan keeps back are left
alone: moving them only shifts the rebound through the defender they drag
along, which is not something to coach.

Everything here is a modelled counterfactual on release-time inputs. Nothing
reads the observed landing, the observed winner or any post-release tracking.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .designer import (
    BASELINE_M,
    COURT_MARGIN_M,
    HALF_WIDTH_M,
    HOOP_X_M,
    apply_manual_positions,
    positions_with_following_defenders,
    simulated_offensive_rebound_probability,
)
from .landing import (
    RIM_KEEP_OUT_M,
    ROLE_TRANSITION,
    assign_attacker_zones,
    leaking_defenders,
    project_defender_positions,
)

STEP_M = 1.0
# Same materiality as plan selection: under a percentage point is not advice.
MIN_GAIN = 0.01


def _direction_label(origin: np.ndarray, step: np.ndarray, kind: str) -> str:
    """Name a step the way it would be said on a court."""
    if kind == "rim":
        return "towards the rim"
    if kind == "away":
        return "away from the rim"
    if abs(step[0]) >= abs(step[1]):
        return "towards the baseline" if step[0] < 0 else "towards half court"
    return "towards the middle" if abs(origin[1] + step[1]) < abs(origin[1]) else "towards the sideline"


def _candidate_steps(origin: np.ndarray, step_m: float) -> list[tuple[str, np.ndarray]]:
    """Four steps: at the rim, away from it, and either way around it."""
    radial = np.array([HOOP_X_M, 0.0]) - origin
    length = float(np.hypot(*radial))
    if length < 1e-6:
        return []
    unit = radial / length
    around = np.array([-unit[1], unit[0]])
    return [
        ("rim", step_m * unit),
        ("away", -step_m * unit),
        ("around", step_m * around),
        ("around", -step_m * around),
    ]


def _inside_the_floor(point: np.ndarray) -> bool:
    return (
        BASELINE_M + COURT_MARGIN_M <= point[0] <= -COURT_MARGIN_M
        and abs(point[1]) <= HALF_WIDTH_M - COURT_MARGIN_M
        and float(np.hypot(point[0] - HOOP_X_M, point[1])) >= RIM_KEEP_OUT_M
    )


def _shift(choice_set: pd.DataFrame, player_id: int, target: np.ndarray, shooter_id: int | None) -> pd.DataFrame:
    """Move one attacker, with their matched defender following.

    Release velocities are kept, unlike a Play Designer drag: the question is
    the same movement started from a different spot, so the difference is the
    position alone.
    """
    positions, _, _ = positions_with_following_defenders(
        choice_set, ((int(player_id), float(target[0]), float(target[1])),)
    )
    locked = (shooter_id,) if shooter_id is not None else ()
    moved = apply_manual_positions(choice_set, positions, locked_player_ids=locked)
    if {"vx_m_s", "vy_m_s"} <= set(choice_set.columns):
        moved[["vx_m_s", "vy_m_s"]] = choice_set[["vx_m_s", "vy_m_s"]].to_numpy()
    return moved


def _unattended(choice_set: pd.DataFrame, recommendation: pd.DataFrame) -> int:
    """Running defenders nobody gets goal-side of, as in plan selection."""
    running = leaking_defenders(choice_set)
    if running.empty or "player" not in running.columns:
        return 0
    if not {"role", "transition_threat", "transition_margin_m"} <= set(recommendation.columns):
        return 0
    cover = recommendation[recommendation["role"] == ROLE_TRANSITION]
    attended = {
        str(row.transition_threat)
        for row in cover.itertuples()
        if row.transition_threat is not None
        and not pd.isna(row.transition_margin_m)
        and float(row.transition_margin_m) >= 0.0
    }
    return sum(1 for name in running["player"] if str(name) not in attended)


def release_position_advice(
    choice_set: pd.DataFrame,
    surface: pd.DataFrame,
    available_time_s: float,
    recommendation: pd.DataFrame,
    plan_probability: float,
    step_m: float = STEP_M,
    min_gain: float = MIN_GAIN,
) -> dict:
    """Best single step per planned rebounder under the plan's own roles.

    The shooter is never moved: their release position is the shot. A step is
    discarded when it leaves the floor, enters the rim keep-out, makes the
    plan's roles infeasible, or leaves more running defenders unattended than
    the plan already does.
    """
    rebounders = tuple(sorted(recommendation.loc[recommendation["active"], "player_id"].astype(int)))
    retreaters = tuple(sorted(
        recommendation.loc[recommendation["role"] == ROLE_TRANSITION, "player_id"].astype(int)
    ))
    attackers = choice_set[(choice_set["offense"] == 1) & choice_set["player_id"].notna()]
    shooter_rows = attackers[attackers["shooter"] == 1]
    shooter_id = int(shooter_rows["player_id"].iloc[0]) if len(shooter_rows) else None
    base_unattended = _unattended(choice_set, recommendation)

    players = []
    for attacker in attackers.sort_values("player").itertuples():
        player_id = int(attacker.player_id)
        if player_id == shooter_id or player_id not in rebounders:
            continue
        origin = np.array([float(attacker.x_m), float(attacker.y_m)])
        best = None
        for kind, step in _candidate_steps(origin, step_m):
            target = origin + step
            if not _inside_the_floor(target):
                continue
            try:
                moved = _shift(choice_set, player_id, target, shooter_id)
                plan = assign_attacker_zones(
                    moved, surface, available_time_s,
                    selected_player_ids=rebounders, retreat_player_ids=retreaters,
                )
                defenders = project_defender_positions(moved, plan, surface)
            except ValueError:
                continue
            if _unattended(moved, plan) > base_unattended:
                continue
            probability = float(simulated_offensive_rebound_probability(surface, plan, defenders))
            if best is None or probability > best["probability"]:
                best = {
                    "direction": _direction_label(origin, step, kind),
                    "to": [float(target[0]), float(target[1])],
                    "probability": probability,
                }
        if best is None:
            continue
        gain = best["probability"] - float(plan_probability)
        players.append({
            "playerId": player_id,
            "player": str(attacker.player),
            "from": [float(origin[0]), float(origin[1])],
            "to": best["to"],
            "direction": best["direction"],
            "probability": best["probability"],
            "gain": gain,
            "material": bool(gain >= min_gain),
        })
    players.sort(key=lambda item: item["gain"], reverse=True)
    return {
        "stepM": float(step_m),
        "minGain": float(min_gain),
        "planProbability": float(plan_probability),
        "players": players,
        "best": players[0] if players and players[0]["material"] else None,
    }
