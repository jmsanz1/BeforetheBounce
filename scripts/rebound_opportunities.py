"""Reproducible held-out-game analysis of observed defensive rebounds."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.main import _choices
from beforethebounce.landing import estimate_landing_surface_at, recommend_strategy_profile, project_defender_positions
from beforethebounce.opportunities import defensive_rebound_shots, conversion_estimate, summarize_opportunities


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["aggressive", "balanced", "defensive"], default="balanced")
    parser.add_argument("--limit", type=int, help="Smoke test only; omit for the complete cohort.")
    parser.add_argument("--summary", action="store_true", help="Omit per-shot rows from stdout.")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    choices = _choices()
    cohort = defensive_rebound_shots(choices).sort_values(["game_id", "shot_id"])
    rows = []
    for shot in cohort.head(args.limit).itertuples() if args.limit else cohort.itertuples():
        surface, _, duration, _ = estimate_landing_surface_at(
            choices, str(shot.shot_id), float(shot.shot_x_m), float(shot.shot_y_m),
            bool(shot.three), str(shot.shot_type), str(shot.region), exclude_game_id=int(shot.game_id),
        )
        state = choices[choices.shot_id == shot.shot_id]
        plan = recommend_strategy_profile(state, surface, duration, args.profile)
        defenders = project_defender_positions(state, plan, surface)
        rows.append({"shot_id": str(shot.shot_id), "game_id": int(shot.game_id),
                     **conversion_estimate(state, surface, duration, plan, defenders)})
        if len(rows) % 25 == 0 or len(rows) == len(cohort):
            print(f"Evaluated {len(rows)}/{len(cohort)}", file=sys.stderr, flush=True)
    print(json.dumps({"profile": args.profile, "method": "leave-one-game-out landing reference",
                      "complete": len(rows) == len(cohort), "eligible": len(cohort),
                      **summarize_opportunities(rows), **({} if args.summary else {"shots": rows})}, indent=2))


if __name__ == "__main__":
    main()
