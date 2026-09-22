"""Precompute compact web assets without redistributing the raw tracking files."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import (  # noqa: E402
    build_choice_dataset,
    default_data_root,
    load_pre_shot_tracking_windows,
)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-root", type=Path, default=default_data_root(PROJECT_ROOT))
    parser.add_argument("--output", type=Path, default=PROJECT_ROOT / "prepared_data")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)

    choices = build_choice_dataset(args.data_root)
    choices.to_pickle(args.output / "choices.pkl.gz", compression="gzip")
    for game_id in sorted(choices["game_id"].astype(int).unique()):
        frames = tuple(sorted(choices.loc[choices["game_id"] == game_id, "frame"].astype(int).unique()))
        tracking = load_pre_shot_tracking_windows(
            args.data_root,
            int(game_id),
            frames,
            seconds_after=6.0,
        )
        tracking.to_pickle(args.output / f"tracking_{game_id}.pkl.gz", compression="gzip")
        print(f"Prepared game {game_id}: {len(tracking):,} player frames")


if __name__ == "__main__":
    main()
