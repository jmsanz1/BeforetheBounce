"""Summarise the automatic plan over the first catalogue shots, without the API.

Prints the figures that docs/PROJECT_STATE.md tracks between model changes:
the rebounder-count distribution, the accumulation curve (expected offensive
rebound by number of rebounders), and the inside position each matched pair
gains or loses between release and the plan's endpoints.

The separation check is like for like. Real tracking: attackers who closed more
than 1 m on the rim between release and the ball reaching it, against their
own matchup (SkillCorner `shotLoc` and `rimLoc`). Model: planned rebounders
who close more than 1 m on the rim, against their projected defender. Inside
gain is the change in (defender's rim distance minus attacker's rim distance).

    python scripts/plan_diagnostics.py --shots 60
    python scripts/plan_diagnostics.py --shots 60 > before.json
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from backend.main import _choices  # noqa: E402
from beforethebounce.data import default_data_root, shot_catalog  # noqa: E402
from beforethebounce.insights import load_rebound_events  # noqa: E402
from beforethebounce.landing import HOOP_X_M, estimate_landing_surface  # noqa: E402
from beforethebounce.opportunities import defensive_rebound_shots, recommend_model_plan  # noqa: E402


def _inside_advantage(attacker: np.ndarray, defender: np.ndarray) -> float:
    hoop = np.array([HOOP_X_M, 0.0])
    return float(np.linalg.norm(defender - hoop) - np.linalg.norm(attacker - hoop))


CRASH_M = 1.0


def _summary(values: list[float]) -> dict:
    array = np.asarray(values, dtype=float)
    return {
        "pairs": int(array.size),
        "mean": float(array.mean()) if array.size else None,
        "sd": float(array.std()) if array.size else None,
        "share_gain_1m": float((array >= 1.0).mean()) if array.size else None,
        "share_lose_1m": float((array <= -1.0).mean()) if array.size else None,
    }


def observed_crashing_pairs() -> list[float]:
    _, players = load_rebound_events(default_data_root(PROJECT_ROOT))
    rim = players.set_index(["shot_id", "player_id"])
    gains = []
    for row in players[players["offense"]].itertuples():
        if row.release_rim_m - row.rim_rim_m <= CRASH_M or row.matchup_id is None or np.isnan(row.matchup_id):
            continue
        key = (row.shot_id, int(row.matchup_id))
        if key not in rim.index:
            continue
        mate = rim.loc[key]
        gains.append((mate["rim_rim_m"] - row.rim_rim_m) - (mate["release_rim_m"] - row.release_rim_m))
    return gains


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shots", type=int, default=60)
    args = parser.parse_args()
    choices = _choices()
    catalog = shot_catalog(defensive_rebound_shots(choices)).head(args.shots)
    counts: Counter[int] = Counter()
    curve: dict[int, list[float]] = {k: [] for k in range(6)}
    gains: list[float] = []
    rebounder_gains: list[float] = []
    probabilities: list[float] = []
    for shot_id in catalog["shot_id"].astype(str):
        choice_set = choices[choices["shot_id"].astype(str) == shot_id].copy()
        surface, _, available_time_s = estimate_landing_surface(choices, shot_id)
        recommendation, defenders, detail = recommend_model_plan(choice_set, surface, available_time_s)
        counts[detail["selectedRebounders"]] += 1
        probabilities.append(detail["expectedOffensiveRebound"])
        for candidate in detail["candidates"]:
            curve[candidate["rebounders"]].append(candidate["expectedOffensiveRebound"])
        by_matchup = defenders.set_index("matchup")
        for row in recommendation.itertuples():
            if row.player not in by_matchup.index:
                continue
            defender = by_matchup.loc[row.player]
            before = _inside_advantage(np.array([row.x_current, row.y_current]), np.array([defender.x_current, defender.y_current]))
            after = _inside_advantage(np.array([row.x_target, row.y_target]), np.array([defender.x_target, defender.y_target]))
            gains.append(after - before)
            hoop = np.array([HOOP_X_M, 0.0])
            closed = np.linalg.norm(np.array([row.x_current, row.y_current]) - hoop) - np.linalg.norm(np.array([row.x_target, row.y_target]) - hoop)
            if row.active and closed > CRASH_M:
                rebounder_gains.append(after - before)
    gains_array = np.array(gains)
    report = {
        "shots": int(len(catalog)),
        "rebounder_counts": {str(k): counts.get(k, 0) for k in range(6)},
        "mean_expected_oreb": float(np.mean(probabilities)),
        "accumulation_curve": {str(k): float(np.mean(v)) for k, v in curve.items() if v},
        "inside_gain_all": {
            "mean": float(gains_array.mean()),
            "sd": float(gains_array.std()),
            "share_gain_1m": float((gains_array >= 1.0).mean()),
        },
        "crashing_pairs_model": _summary(rebounder_gains),
        "crashing_pairs_observed": _summary(observed_crashing_pairs()),
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
