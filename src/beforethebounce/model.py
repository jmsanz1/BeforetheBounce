"""A small, transparent conditional softmax model for rebound choice sets."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

FEATURE_COLUMNS = [
    "offense",
    "shooter",
    "team_offense_option",
    "team_defense_option",
    "distance_to_hoop_m",
    "angle_to_hoop",
    "shot_side_alignment",
    "distance_rank",
    "nearest_opponent_m",
    "matchup_gap_m",
    "inside_advantage_m",
    "local_crowding",
    "shot_distance_m",
    "three",
    "shot_clock",
    "contest_score",
    "offense_shot_distance",
    "offense_three",
    "offense_shot_clock",
    "offense_contest",
]


def _softmax(values: np.ndarray, axis: int = -1) -> np.ndarray:
    shifted = values - values.max(axis=axis, keepdims=True)
    exp = np.exp(np.clip(shifted, -40, 40))
    return exp / exp.sum(axis=axis, keepdims=True)


@dataclass
class TrainingSummary:
    observations: int
    options_per_observation: int
    iterations: int
    final_loss: float


class ReboundChoiceModel:
    """Regularised conditional choice model trained with full-batch Adam."""

    def __init__(self, l2: float = 0.08, learning_rate: float = 0.035, iterations: int = 900):
        self.l2 = float(l2)
        self.learning_rate = float(learning_rate)
        self.iterations = int(iterations)
        self.mean_: np.ndarray | None = None
        self.scale_: np.ndarray | None = None
        self.coef_: np.ndarray | None = None
        self.summary_: TrainingSummary | None = None

    @staticmethod
    def _ordered_frame(choices: pd.DataFrame) -> pd.DataFrame:
        return choices.sort_values(["shot_id", "option_id"]).reset_index(drop=True)

    @staticmethod
    def _validate_sets(choices: pd.DataFrame) -> int:
        sizes = choices.groupby("shot_id", sort=False).size()
        winners = choices.groupby("shot_id", sort=False)["won"].sum()
        if sizes.empty or sizes.nunique() != 1:
            raise ValueError("Todos los tiros deben tener el mismo número de opciones.")
        if not np.allclose(winners.to_numpy(), 1.0):
            raise ValueError("Cada tiro debe tener exactamente un resultado ganador.")
        return int(sizes.iloc[0])

    def fit(self, choices: pd.DataFrame) -> "ReboundChoiceModel":
        data = self._ordered_frame(choices)
        options = self._validate_sets(data)
        raw = data[FEATURE_COLUMNS].to_numpy(dtype=float)
        self.mean_ = raw.mean(axis=0)
        self.scale_ = raw.std(axis=0)
        self.scale_[self.scale_ < 1e-8] = 1.0
        x = ((raw - self.mean_) / self.scale_).reshape(-1, options, len(FEATURE_COLUMNS))
        y = data["won"].to_numpy(dtype=float).reshape(-1, options)

        weights = np.zeros(len(FEATURE_COLUMNS), dtype=float)
        first = np.zeros_like(weights)
        second = np.zeros_like(weights)
        beta1, beta2, epsilon = 0.9, 0.999, 1e-8
        loss = float("nan")
        for step in range(1, self.iterations + 1):
            probabilities = _softmax(np.einsum("nok,k->no", x, weights), axis=1)
            error = probabilities - y
            gradient = np.mean(np.sum(error[..., None] * x, axis=1), axis=0) + self.l2 * weights
            first = beta1 * first + (1 - beta1) * gradient
            second = beta2 * second + (1 - beta2) * gradient * gradient
            first_hat = first / (1 - beta1**step)
            second_hat = second / (1 - beta2**step)
            weights -= self.learning_rate * first_hat / (np.sqrt(second_hat) + epsilon)
            if step == self.iterations:
                chosen = np.clip((probabilities * y).sum(axis=1), 1e-12, 1.0)
                loss = float(-np.log(chosen).mean() + 0.5 * self.l2 * np.dot(weights, weights))

        self.coef_ = weights
        self.summary_ = TrainingSummary(len(y), options, self.iterations, loss)
        return self

    def _check_fitted(self) -> None:
        if self.coef_ is None or self.mean_ is None or self.scale_ is None:
            raise RuntimeError("El modelo todavía no está entrenado.")

    def predict_choice_set(self, choice_set: pd.DataFrame) -> pd.DataFrame:
        self._check_fitted()
        out = choice_set.copy().reset_index(drop=True)
        raw = out[FEATURE_COLUMNS].to_numpy(dtype=float)
        standardized = (raw - self.mean_) / self.scale_
        out["probability"] = _softmax(standardized @ self.coef_)
        return out

    def predict(self, choices: pd.DataFrame) -> pd.DataFrame:
        frames = [self.predict_choice_set(group) for _, group in choices.groupby("shot_id", sort=False)]
        return pd.concat(frames, ignore_index=True)

    def coefficients(self) -> pd.DataFrame:
        self._check_fitted()
        return pd.DataFrame({"feature": FEATURE_COLUMNS, "coefficient": self.coef_}).sort_values(
            "coefficient", ascending=False
        )


def team_offensive_rebound_probability(prediction: pd.DataFrame) -> float:
    mask = (prediction["offense"] == 1) | (prediction["team_offense_option"] == 1)
    return float(prediction.loc[mask, "probability"].sum())


def choice_metrics(prediction: pd.DataFrame) -> dict[str, float]:
    """Calculate proper choice loss, top-one accuracy and team-ORB Brier score."""
    chosen = prediction.loc[prediction["won"] == 1, ["shot_id", "option_id", "probability"]].set_index("shot_id")
    top = prediction.loc[prediction.groupby("shot_id")["probability"].idxmax(), ["shot_id", "option_id"]].set_index(
        "shot_id"
    )
    merged = chosen.join(top, lsuffix="_actual", rsuffix="_predicted")
    log_loss = float(-np.log(np.clip(merged["probability"], 1e-12, 1.0)).mean())
    top_one = float((merged["option_id_actual"] == merged["option_id_predicted"]).mean())

    grouped = []
    for shot_id, group in prediction.groupby("shot_id", sort=False):
        actual = float(group.loc[group["won"] == 1, "actual_offensive_rebound"].iloc[0])
        grouped.append((actual, team_offensive_rebound_probability(group)))
    brier = float(np.mean([(actual - probability) ** 2 for actual, probability in grouped]))
    return {"choice_log_loss": log_loss, "top_one_accuracy": top_one, "team_orb_brier": brier}
