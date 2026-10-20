"""Measure how realistic the projected defensive response is.

Reproduces the evidence in `docs/MODEL_REVIEW.md`:

1. how late a defender starts moving after release,
2. how much separation attackers really win between release and the rim,
3. the same separation statistic on the model's own projected plan.

Steps 1 and 2 read the prepared caches. Step 3 needs the API running, so it is
skipped unless `--api` is given.

    python scripts/measure_defence_realism.py
    python scripts/measure_defence_realism.py --api http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

PREPARED_ROOT = PROJECT_ROOT / "prepared_data"
RAW_FPS = 25.0
ONSET_THRESHOLD_M_S = 0.5
RIM_HORIZON_S = 1.4


def _describe(label: str, values: list[float]) -> None:
    array = np.asarray(values, dtype=float)
    if not array.size:
        print(f"  {label:32s} no samples")
        return
    print(
        f"  {label:32s} n={array.size:5d}  mean={array.mean():+6.3f}  "
        f"median={np.median(array):+6.3f}  sd={array.std():6.3f}  "
        f"p10={np.percentile(array, 10):+6.3f}  p90={np.percentile(array, 90):+6.3f}"
    )


def _shot_windows(choices: pd.DataFrame):
    """Yield (shot frame, per-player tracking, offence flags, matchups)."""
    players = choices[choices["player_id"].notna()].copy()
    players["player_id"] = players["player_id"].astype(int)
    for game_id, group in players.groupby("game_id"):
        cache = PREPARED_ROOT / f"tracking_full_{int(game_id)}.pkl.gz"
        if not cache.is_file():
            continue
        tracking = pd.read_pickle(cache)
        for (shot_frame,), rows in group.groupby(["frame"]):
            window = tracking[tracking["shot_frame"] == shot_frame]
            if window.empty:
                continue
            yield (
                int(shot_frame),
                window,
                dict(zip(rows["player_id"], rows["offense"])),
                dict(zip(rows["player_id"], rows["matchup_id"])),
            )


def _sample_seconds(window: pd.DataFrame) -> float:
    frames = np.sort(window["frame"].unique())
    step = float(np.median(np.diff(frames))) if frames.size > 1 else 2.0
    return step / RAW_FPS


def measure_onsets_and_separation(choices: pd.DataFrame) -> None:
    onsets: dict[str, list[float]] = {"attack": [], "defence": []}
    release_speed: dict[str, list[float]] = {"attack": [], "defence": []}
    lags: list[float] = []
    separation: list[tuple[float, float]] = []

    for shot_frame, window, offence, matchup in _shot_windows(choices):
        dt = _sample_seconds(window)
        horizon_frame = shot_frame + RIM_HORIZON_S * RAW_FPS
        onset_by_player: dict[int, float] = {}
        start: dict[int, np.ndarray] = {}
        end: dict[int, np.ndarray] = {}
        for player_id, rows in window.groupby("player_id"):
            player_id = int(player_id)
            if player_id not in offence:
                continue
            rows = rows.sort_values("frame")
            post = rows[rows["frame"] >= shot_frame]
            if post.empty:
                continue
            start[player_id] = post.iloc[0][["x_m", "y_m"]].to_numpy(dtype=float)
            reached = rows[rows["frame"] >= horizon_frame]
            end[player_id] = (reached.iloc[0] if len(reached) else rows.iloc[-1])[
                ["x_m", "y_m"]
            ].to_numpy(dtype=float)
            if len(post) < 5:
                continue
            speed = np.linalg.norm(np.diff(post[["x_m", "y_m"]].to_numpy(dtype=float), axis=0), axis=1) / dt
            if speed.size < 4:
                continue
            side = "attack" if offence[player_id] == 1 else "defence"
            release_speed[side].append(float(speed[0]))
            exceeded = np.nonzero(speed > speed[0] + ONSET_THRESHOLD_M_S)[0]
            if exceeded.size:
                onset_by_player[player_id] = float(exceeded[0]) * dt
                onsets[side].append(onset_by_player[player_id])

        for player_id, offensive in offence.items():
            player_id = int(player_id)
            if offensive != 1 or pd.isna(matchup.get(player_id)):
                continue
            mate = int(matchup[player_id])
            if player_id in onset_by_player and mate in onset_by_player:
                lags.append(onset_by_player[mate] - onset_by_player[player_id])
            if {player_id, mate} <= start.keys() and {player_id, mate} <= end.keys():
                separation.append((
                    float(np.linalg.norm(start[player_id] - start[mate])),
                    float(np.linalg.norm(end[player_id] - end[mate])),
                ))

    print("Nobody starts at rest: the reach envelope and the defender pursuit start from these release velocities.")
    print(f"Speed at release (m/s)")
    _describe("attackers", release_speed["attack"])
    _describe("defenders", release_speed["defence"])
    print()
    print(f"Seconds until speed rises {ONSET_THRESHOLD_M_S} m/s above its release value")
    _describe("attackers", onsets["attack"])
    _describe("defenders", onsets["defence"])
    _describe("defender lag per matchup", lags)
    if lags:
        later = 100.0 * float((np.asarray(lags) > 0).mean())
        print(f"  the defender starts later in {later:.1f}% of matchups")
    print()
    changes = [after - before for before, after in separation]
    print(f"Observed separation change, release to {RIM_HORIZON_S:.1f} s (m)")
    _report_separation(changes)


def _report_separation(changes: list[float]) -> None:
    array = np.asarray(changes, dtype=float)
    _describe("separation change", changes)
    if not array.size:
        return
    print(f"  attacker gains >= 1.0 m in {100 * float((array > 1.0).mean()):5.1f}% of matchups")
    print(f"  attacker gains >= 0.5 m in {100 * float((array > 0.5).mean()):5.1f}% of matchups")
    print(f"  defender closes >= 0.5 m in {100 * float((array < -0.5).mean()):4.1f}% of matchups")
    print(f"  changes by < 0.25 m in     {100 * float((np.abs(array) < 0.25).mean()):5.1f}% of matchups")


def measure_model_separation(api: str, limit: int) -> None:
    def fetch(path: str):
        with urllib.request.urlopen(f"{api.rstrip('/')}{path}", timeout=120) as response:
            return json.load(response)

    try:
        catalog = fetch("/api/catalog")["shots"]
    except (urllib.error.URLError, TimeoutError) as error:
        print(f"Model plan skipped: {api} is not reachable ({error}).")
        return
    changes: list[float] = []
    for shot in catalog[:limit]:
        try:
            payload = fetch(f"/api/analysis/{shot['shotId']}")
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError):
            continue
        attackers = {player["name"]: player for player in payload["attackers"]}
        for defender in payload["defenders"]:
            attacker = attackers.get(defender["matchup"])
            if not attacker:
                continue
            changes.append(
                math.dist(attacker["end"], defender["end"])
                - math.dist(attacker["start"], defender["start"])
            )
    print()
    print(f"Modelled separation change on the projected plan, first {limit} shots (m)")
    _report_separation(changes)
    print()
    print("A realistic defence should reproduce the spread of the observed")
    print("distribution, not only its mean. See docs/MODEL_REVIEW.md.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=None, help="base URL of a running API, to also measure the model plan")
    parser.add_argument("--limit", type=int, default=24, help="shots to read from the API (default: 24)")
    args = parser.parse_args()

    cache = PREPARED_ROOT / "choices.pkl.gz"
    if not cache.is_file():
        raise SystemExit(
            f"{cache} is missing. Run `python run.py --setup-only` to build the caches first."
        )
    measure_onsets_and_separation(pd.read_pickle(cache))
    if args.api:
        measure_model_separation(args.api, args.limit)


if __name__ == "__main__":
    main()
