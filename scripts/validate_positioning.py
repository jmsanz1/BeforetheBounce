"""Out-of-game check that the positioning layer predicts real rebound outcomes.

The choice-model validation (`scripts/validate.py`) scores who wins from
release-time features. This scores the two layers the recommendation is built
on, the landing surface and the fitted contest, against what actually
happened, with every game held out from both:

1. For every miss, build the landing surface from the other nine games.
2. Fit the contest on the other nine games.
3. Put the ten real players where they actually were when the ball reached
   the rim, integrate the contest over the held-out surface, and compare the
   predicted offensive-rebound probability with the real outcome.
4. Do the same with the interface's headline measure, attack heatmap
   coverage, to see whether covering more of the predicted landing mass is
   associated with winning more rebounds.

The real landing spot is never used for the prediction, only for scoring it.
This is a correlational check of the measures the app optimises, not a causal
test of the recommendation.

    python scripts/validate_positioning.py          # summary
    python scripts/validate_positioning.py --json   # machine-readable
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from backend.main import _choices  # noqa: E402
from beforethebounce.contest import (  # noqa: E402
    contest_data,
    contest_features,
    fit_contest,
    with_catch_time,
    win_probabilities,
)
from beforethebounce.data import default_data_root  # noqa: E402
from beforethebounce.insights import _cluster_bootstrap, _logistic_slope, load_rebound_events  # noqa: E402
from beforethebounce.landing import COVERAGE_RADIUS_M, estimate_landing_surface_at  # noqa: E402


def _auc(score: np.ndarray, outcome: np.ndarray) -> float:
    positive, negative = score[outcome == 1], score[outcome == 0]
    if not len(positive) or not len(negative):
        return float("nan")
    ranks = pd.Series(np.r_[positive, negative]).rank().to_numpy()
    return float((ranks[: len(positive)].sum() - len(positive) * (len(positive) + 1) / 2) / (len(positive) * len(negative)))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    shots, players = load_rebound_events(default_data_root(PROJECT_ROOT))
    choices = _choices()
    shooters = choices[choices["shooter"] == 1].set_index("shot_id")
    data = contest_data(shots, players)
    coefficients = {game: fit_contest(data, data.games != game) for game in np.unique(data.games)}
    by_shot = {shot_id: frame.sort_values("player_id") for shot_id, frame in players.groupby("shot_id")}
    rows = []
    for shot in shots.itertuples():
        if shot.shot_id not in shooters.index:
            continue
        context = shooters.loc[shot.shot_id]
        surface, _, _, _ = estimate_landing_surface_at(
            choices, shot.shot_id, float(context["shot_x_m"]), float(context["shot_y_m"]),
            bool(context["three"]), str(context["shot_type"]), str(context["region"]),
            exclude_game_id=int(shot.game_id),
        )
        court = by_shot[shot.shot_id]
        cells = surface[["x_m", "y_m"]].to_numpy(dtype=float)
        mass = surface["mass"].to_numpy(dtype=float)
        mass = mass / mass.sum()
        start = court[["release_x_m", "release_y_m"]].to_numpy(dtype=float)
        rim = court[["rim_x_m", "rim_y_m"]].to_numpy(dtype=float)
        offence = court["offense"].astype(bool).to_numpy()
        c = coefficients[shot.game_id]
        catch = with_catch_time(surface, float(context["shot_distance_m"]), c)["catch_s"].to_numpy(dtype=float)
        share = win_probabilities(
            contest_features(start, rim, (~offence).astype(float), cells, catch_s=catch), c
        )
        attack = float(mass @ share[offence].sum(axis=0))
        near = np.linalg.norm(cells[:, None, :] - rim[None, offence, :], axis=2) <= COVERAGE_RADIUS_M
        coverage = float(mass[near.any(axis=1)].sum())
        defence_near = np.linalg.norm(cells[:, None, :] - rim[None, ~offence, :], axis=2) <= COVERAGE_RADIUS_M
        rows.append({
            "game_id": int(shot.game_id),
            "offensive_rebound": float(shot.offensive_rebound),
            "predicted": attack,
            "attack_coverage": coverage,
            "defence_coverage": float(mass[defence_near.any(axis=1)].sum()),
        })
    frame = pd.DataFrame(rows)
    outcome = frame["offensive_rebound"].to_numpy()
    predicted = frame["predicted"].to_numpy()
    prevalence = np.array([frame.loc[frame["game_id"] != g, "offensive_rebound"].mean() for g in frame["game_id"]])
    frame["coverage_10pp"] = frame["attack_coverage"] * 10

    def coverage_slope(sample: pd.DataFrame) -> float:
        return _logistic_slope(sample["coverage_10pp"].to_numpy(), sample["offensive_rebound"].to_numpy())

    edges = np.quantile(predicted, np.linspace(0, 1, 6))
    calibration = []
    for low, high in zip(edges[:-1], edges[1:]):
        mask = (predicted >= low) & (predicted <= high)
        calibration.append({"predicted": float(predicted[mask].mean()), "observed": float(outcome[mask].mean()), "shots": int(mask.sum())})
    coverage_bins = []
    quartile = pd.qcut(frame["attack_coverage"], 4, labels=False)
    for level in range(4):
        sample = frame[quartile == level]
        coverage_bins.append({
            "coverage": float(sample["attack_coverage"].mean()),
            "offensive_rebound_rate": float(sample["offensive_rebound"].mean()),
            "shots": int(len(sample)),
        })
    report = {
        "shots": int(len(frame)),
        "games": int(frame["game_id"].nunique()),
        "method": "landing surface and contest both fitted without the shot's game; real rim-time positions",
        "contest_on_held_out_surface": {
            "brier": float(((predicted - outcome) ** 2).mean()),
            "prevalence_brier": float(((prevalence - outcome) ** 2).mean()),
            "auc": _auc(predicted, outcome),
            "mean_predicted": float(predicted.mean()),
            "observed_rate": float(outcome.mean()),
            "calibration": calibration,
        },
        "attack_coverage": {
            "auc": _auc(frame["attack_coverage"].to_numpy(), outcome),
            "odds_ratio_per_10pp": float(np.exp(coverage_slope(frame))),
            "odds_ratio_ci": tuple(float(np.exp(v)) for v in _cluster_bootstrap(frame, coverage_slope)),
            "by_quartile": coverage_bins,
        },
    }
    if args.json:
        print(json.dumps(report, indent=2))
        return
    c, a = report["contest_on_held_out_surface"], report["attack_coverage"]
    print(f"{report['shots']} misses, {report['games']} games, {report['method']}.")
    print(f"Contest on held-out surface: Brier {c['brier']:.3f} vs prevalence {c['prevalence_brier']:.3f}, AUC {c['auc']:.3f},"
          f" mean predicted {c['mean_predicted']:.3f} vs observed {c['observed_rate']:.3f}")
    for row in c["calibration"]:
        print(f"  predicted {row['predicted']:.3f}  observed {row['observed']:.3f}  n={row['shots']}")
    print(f"Attack coverage: AUC {a['auc']:.3f}, odds ratio per 10 pp {a['odds_ratio_per_10pp']:.2f}"
          f" [{a['odds_ratio_ci'][0]:.2f}, {a['odds_ratio_ci'][1]:.2f}]")
    for row in a["by_quartile"]:
        print(f"  coverage {row['coverage']:.2f}  OREB {row['offensive_rebound_rate']:.3f}  n={row['shots']}")


if __name__ == "__main__":
    main()
