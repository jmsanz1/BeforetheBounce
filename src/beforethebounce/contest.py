"""Fitted rebound contest: who wins a ball that comes down at a given spot.

This replaces the hand-set rebound race (distance / 0.82, a flat +0.32 for
defenders, three state offsets and a 0.48 temperature) with a conditional logit
estimated on the ten public games. For every player-rebound miss, the ten
players on court are the options, the spot where the rebound was secured is
the cell, and the label is who secured it. Features, all measured relative to
the cell:

- `distance_m`: distance from the player's position when the ball reaches the
  rim (SkillCorner `rimLoc`) to the cell;
- `defender`: 1 for the defending team, so the home-glass advantage is
  estimated rather than asserted;
- `approach_m`: how much nearer the cell the player got between release and
  the rim. It is the fitted replacement for the old "attacking / holding /
  covering transition" offsets: a crasher approaches, a hold player does not,
  and a player running back moves away;
- `hoop_side`: 1 when the player is nearer the rim than the cell is, i.e. the
  ball is coming down over their head or behind them.

In the app the same features are evaluated at each plan's projected endpoint,
with `approach_m` measured from release to that endpoint. Route friction is the
one input that cannot be fitted from observed positions, because it describes a
planned route, so it stays an explicit assumption: each metre of friction adds
`FRICTION_DISTANCE_M` metres of effective distance.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from .data import FT_TO_M, HOOP_X_FT

HOOP_X_M = HOOP_X_FT * FT_TO_M
FEATURES = ("distance_m", "defender", "approach_m", "hoop_side")
# Same exchange rate as the former hand-set race: 0.4 score units per metre of
# friction against 1/0.82 per metre of distance.
FRICTION_DISTANCE_M = 0.33
COEFFICIENTS_PATH = Path(__file__).with_name("contest_coefficients.json")


@dataclass(frozen=True)
class ContestCoefficients:
    distance_m: float
    defender: float
    approach_m: float
    hoop_side: float
    friction_distance_m: float = FRICTION_DISTANCE_M

    def vector(self) -> np.ndarray:
        return np.array([getattr(self, name) for name in FEATURES], dtype=float)

    def to_payload(self) -> dict[str, float]:
        """Camel-cased coefficients for the browser, which runs the same race."""
        return {
            "distance": self.distance_m,
            "defender": self.defender,
            "approach": self.approach_m,
            "hoopSide": self.hoop_side,
            "frictionDistance": self.friction_distance_m,
        }


def contest_features(
    start: np.ndarray,
    end: np.ndarray,
    defender: np.ndarray,
    cells: np.ndarray,
    friction_m: np.ndarray | None = None,
    friction_distance_m: float = FRICTION_DISTANCE_M,
) -> np.ndarray:
    """Feature tensor of shape (players, cells, features).

    `start` is each player's release position, `end` their position when the
    contest is decided (observed rim position when fitting, plan endpoint in
    the app). Friction, when given, lengthens the effective distance only.
    """
    start = np.asarray(start, dtype=float)
    end = np.asarray(end, dtype=float)
    cells = np.asarray(cells, dtype=float)
    distance = np.linalg.norm(end[:, None, :] - cells[None, :, :], axis=2)
    from_start = np.linalg.norm(start[:, None, :] - cells[None, :, :], axis=2)
    approach = from_start - distance
    hoop = np.array([HOOP_X_M, 0.0])
    player_rim = np.linalg.norm(end - hoop, axis=1)
    cell_rim = np.linalg.norm(cells - hoop, axis=1)
    hoop_side = (player_rim[:, None] < cell_rim[None, :]).astype(float)
    if friction_m is not None:
        distance = distance + friction_distance_m * np.nan_to_num(np.asarray(friction_m, dtype=float))[:, None]
    defender_column = np.broadcast_to(np.asarray(defender, dtype=float)[:, None], distance.shape)
    return np.stack([distance, defender_column, approach, hoop_side], axis=2)


def win_probabilities(
    features: np.ndarray,
    coefficients: ContestCoefficients,
    out_of_contest: np.ndarray | None = None,
) -> np.ndarray:
    """Softmax over players for every cell: shape (players, cells).

    `out_of_contest` marks players who take no part at all, such as an attacker
    who has turned to run back in transition.
    """
    utility = features @ coefficients.vector()
    if out_of_contest is not None:
        utility = np.where(np.asarray(out_of_contest, dtype=bool)[:, None], -np.inf, utility)
    utility -= utility.max(axis=0, keepdims=True)
    weights = np.exp(np.clip(utility, -40, 40)) * np.isfinite(utility)
    return weights / weights.sum(axis=0, keepdims=True)


# --------------------------------------------------------------------- fitting


def training_tensor(shots: pd.DataFrame, players: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Return (X, y, game ids, offence mask) from `insights.load_rebound_events`.

    Only rebounds secured by a player at a known spot are used: a team rebound
    has no winner among the ten.
    """
    usable = shots[shots["player_rebound"] & shots["rebound_x_ft"].notna()]
    by_shot = {shot_id: frame for shot_id, frame in players.groupby("shot_id")}
    xs, ys, games, offence = [], [], [], []
    for shot in usable.itertuples():
        court = by_shot.get(shot.shot_id)
        if court is None or len(court) != 10:
            continue
        court = court.sort_values("player_id")
        won = (court["player_id"].to_numpy() == shot.rebounder_id).astype(float)
        if won.sum() != 1:
            continue
        cell = np.array([[shot.rebound_x_ft * FT_TO_M, shot.rebound_y_ft * FT_TO_M]])
        features = contest_features(
            court[["release_x_m", "release_y_m"]].to_numpy(),
            court[["rim_x_m", "rim_y_m"]].to_numpy(),
            (~court["offense"].astype(bool)).to_numpy(dtype=float),
            cell,
        )[:, 0, :]
        xs.append(features)
        ys.append(won)
        games.append(shot.game_id)
        offence.append(court["offense"].astype(bool).to_numpy())
    return np.array(xs), np.array(ys), np.array(games), np.array(offence)


def fit_conditional_logit(x: np.ndarray, y: np.ndarray, l2: float = 1e-3, iterations: int = 100) -> np.ndarray:
    """Newton-Raphson for a conditional logit with a small ridge penalty."""
    observations, _, features = x.shape
    beta = np.zeros(features)
    for _ in range(iterations):
        utility = x @ beta
        utility -= utility.max(axis=1, keepdims=True)
        p = np.exp(utility)
        p /= p.sum(axis=1, keepdims=True)
        gradient = ((y - p)[..., None] * x).sum(axis=(0, 1)) - l2 * observations * beta
        mean_x = (p[..., None] * x).sum(axis=1)
        hessian = (
            np.einsum("no,nok,nol->kl", p, x, x)
            - np.einsum("nk,nl->kl", mean_x, mean_x)
            + l2 * observations * np.eye(features)
        )
        step = np.linalg.solve(hessian, gradient)
        beta += step
        if np.abs(step).max() < 1e-10:
            break
    return beta


def _probabilities(x: np.ndarray, beta: np.ndarray) -> np.ndarray:
    utility = x @ beta
    utility -= utility.max(axis=1, keepdims=True)
    p = np.exp(utility)
    return p / p.sum(axis=1, keepdims=True)


def handset_utility(x: np.ndarray) -> np.ndarray:
    """The former hand-set race on the same inputs, for comparison only.

    Its state offsets are mapped from approach: more than 0.5 m nearer is
    attacking the rebound, more than 1 m farther is covering transition.
    """
    distance, defender, approach = x[..., 0], x[..., 1], x[..., 2]
    state = np.where(approach > 0.5, 0.10, np.where(approach < -1.0, -2.50, -0.25))
    state = np.where(defender == 1, 0.32, state)
    return (-distance / 0.82 + state) / 0.48


def evaluate(x: np.ndarray, y: np.ndarray, games: np.ndarray, offence: np.ndarray) -> dict:
    """Leave-one-game-out comparison of the fitted race with the hand-set one."""
    fitted = np.zeros_like(y)
    for game in np.unique(games):
        train, test = games != game, games == game
        fitted[test] = _probabilities(x[test], fit_conditional_logit(x[train], y[train]))
    handset = handset_utility(x)
    handset = np.exp(handset - handset.max(axis=1, keepdims=True))
    handset /= handset.sum(axis=1, keepdims=True)
    actual_offence = (y * offence).sum(axis=1)

    def metrics(p: np.ndarray) -> dict[str, float]:
        team = (p * offence).sum(axis=1)
        return {
            "log_loss": float(-np.log(np.clip((p * y).sum(axis=1), 1e-12, 1)).mean()),
            "top_one": float((p.argmax(axis=1) == y.argmax(axis=1)).mean()),
            "team_brier": float(((team - actual_offence) ** 2).mean()),
            "mean_offence_probability": float(team.mean()),
        }

    return {
        "shots": int(len(y)),
        "games": int(len(np.unique(games))),
        "observed_offence_share": float(actual_offence.mean()),
        "fitted_leave_one_game_out": metrics(fitted),
        "handset": metrics(handset),
        "uniform_log_loss": float(np.log(y.shape[1])),
        "prevalence_team_brier": float(((actual_offence - actual_offence.mean()) ** 2).mean()),
    }


def calibration_table(x: np.ndarray, y: np.ndarray, games: np.ndarray, offence: np.ndarray, bins: int = 5) -> list[dict]:
    """Held-out team probability against the observed offensive share, by quantile."""
    held = np.zeros_like(y)
    for game in np.unique(games):
        train, test = games != game, games == game
        held[test] = _probabilities(x[test], fit_conditional_logit(x[train], y[train]))
    predicted = (held * offence).sum(axis=1)
    actual = (y * offence).sum(axis=1)
    edges = np.quantile(predicted, np.linspace(0, 1, bins + 1))
    rows = []
    for low, high in zip(edges[:-1], edges[1:]):
        mask = (predicted >= low) & (predicted <= high)
        rows.append({"predicted": float(predicted[mask].mean()), "observed": float(actual[mask].mean()), "shots": int(mask.sum())})
    return rows


def save_coefficients(beta: np.ndarray, report: dict, path: Path = COEFFICIENTS_PATH) -> None:
    coefficients = ContestCoefficients(*map(float, beta))
    path.write_text(json.dumps({"coefficients": asdict(coefficients), "evaluation": report}, indent=2) + "\n", encoding="utf-8")


@lru_cache(maxsize=4)
def load_coefficients(path: Path = COEFFICIENTS_PATH) -> ContestCoefficients:
    """Coefficients written by `scripts/fit_contest.py`, shipped with the package."""
    stored = json.loads(path.read_text(encoding="utf-8"))["coefficients"]
    return ContestCoefficients(**stored)
