"""Constrained local positioning search for non-shooting attackers."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .data import HOOP_X_FT, recompute_geometric_features
from .model import ReboundChoiceModel, team_offensive_rebound_probability

HOOP_X_M = HOOP_X_FT * 0.3048
COURT_X_MIN_M = -14.325
COURT_X_MAX_M = 0.0
COURT_Y_LIMIT_M = 7.55


@dataclass
class OptimizationResult:
    observed: pd.DataFrame
    optimized: pd.DataFrame
    observed_probability: float
    optimized_probability: float
    moves: pd.DataFrame
    safety_player: str

    @property
    def lift(self) -> float:
        return self.optimized_probability - self.observed_probability


def _valid_position(state: pd.DataFrame, row_index: int, x_m: float, y_m: float, min_spacing_m: float) -> bool:
    if not (COURT_X_MIN_M <= x_m <= COURT_X_MAX_M and abs(y_m) <= COURT_Y_LIMIT_M):
        return False
    teammates = state[(state["offense"] == 1) & (state.index != row_index) & state["player_id"].notna()]
    if teammates.empty:
        return True
    separation = np.hypot(teammates["x_m"] - x_m, teammates["y_m"] - y_m)
    return bool((separation >= min_spacing_m).all())


def optimize_offense(
    choice_set: pd.DataFrame,
    model: ReboundChoiceModel,
    max_move_m: float = 1.0,
    min_spacing_m: float = 0.9,
    movement_penalty: float = 0.004,
    passes: int = 1,
) -> OptimizationResult:
    """Improve predicted team ORB probability through a conservative coordinate search.

    The shooter and the farthest non-shooting attacker remain fixed. Defenders remain
    fixed in this MVP, so the result is a model-estimated scenario, not a causal effect.
    """
    state = recompute_geometric_features(choice_set).reset_index(drop=True)
    observed = model.predict_choice_set(state)
    observed_probability = team_offensive_rebound_probability(observed)
    original_xy = state.set_index("option_id")[["x_m", "y_m"]].copy()

    attackers = state[(state["offense"] == 1) & (state["shooter"] == 0)].copy()
    if attackers.empty:
        raise ValueError("There are no attackers available to optimize.")
    safety_index = int(attackers["distance_to_hoop_m"].idxmax())
    movable = [int(index) for index in attackers.index if int(index) != safety_index]
    safety_player = str(state.loc[safety_index, "player"])

    angles = np.linspace(0, 2 * np.pi, 8, endpoint=False)
    offsets = [(0.0, 0.0)] + [
        (max_move_m * np.cos(angle), max_move_m * np.sin(angle))
        for angle in angles
    ]

    def objective(candidate: pd.DataFrame) -> tuple[float, float]:
        prediction = model.predict_choice_set(recompute_geometric_features(candidate))
        probability = team_offensive_rebound_probability(prediction)
        current = candidate.set_index("option_id")[["x_m", "y_m"]]
        common = current.index.intersection(original_xy.index)
        moved = np.hypot(
            current.loc[common, "x_m"] - original_xy.loc[common, "x_m"],
            current.loc[common, "y_m"] - original_xy.loc[common, "y_m"],
        ).sum()
        return probability - movement_penalty * float(moved), probability

    best_score, _ = objective(state)
    for _ in range(passes):
        for index in movable:
            anchor_x = float(state.loc[index, "x_m"])
            anchor_y = float(state.loc[index, "y_m"])
            local_best = state
            local_score = best_score
            for dx, dy in offsets:
                x_m, y_m = anchor_x + dx, anchor_y + dy
                if not _valid_position(state, index, x_m, y_m, min_spacing_m):
                    continue
                candidate = state.copy()
                candidate.loc[index, ["x_m", "y_m"]] = [x_m, y_m]
                score, _ = objective(candidate)
                if score > local_score + 1e-10:
                    local_best, local_score = candidate, score
            state, best_score = local_best, local_score

    optimized_state = recompute_geometric_features(state)
    optimized = model.predict_choice_set(optimized_state)
    optimized_probability = team_offensive_rebound_probability(optimized)
    final_xy = optimized.set_index("option_id")[["x_m", "y_m"]]
    move_rows = []
    for option_id in original_xy.index:
        if option_id.startswith("offensive_team") or option_id.startswith("defensive_team"):
            continue
        row = optimized[optimized["option_id"] == option_id].iloc[0]
        if row["offense"] != 1:
            continue
        dx = float(final_xy.loc[option_id, "x_m"] - original_xy.loc[option_id, "x_m"])
        dy = float(final_xy.loc[option_id, "y_m"] - original_xy.loc[option_id, "y_m"])
        move_rows.append(
            {
                "player": row["player"],
                "role": "shooter" if row["shooter"] else "balance" if row["player"] == safety_player else "rebound",
                "move_m": float(np.hypot(dx, dy)),
                "dx_m": dx,
                "dy_m": dy,
            }
        )
    moves = pd.DataFrame(move_rows).sort_values(["role", "move_m"], ascending=[True, False]).reset_index(drop=True)
    return OptimizationResult(
        observed=observed,
        optimized=optimized,
        observed_probability=observed_probability,
        optimized_probability=optimized_probability,
        moves=moves,
        safety_player=safety_player,
    )
