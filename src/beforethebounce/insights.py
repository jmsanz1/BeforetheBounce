"""Descriptive findings about observed rebounds, from SkillCorner Dynamic Events.

Everything here describes what happened in the ten public games. Nothing is a
model output and nothing is causal: the findings are associations, reported
with game-cluster bootstrap intervals and a leave-one-game-out stability count
so a reader can judge how much weight each one bears.

The inputs are the event tables only (`shots`, `rebounds`, `chances`,
`chance_players`, `free_throws`). `chance_players` carries every player's
position at release (`shotLoc`) and when the ball reaches the rim (`rimLoc`),
which is what makes the rim-time findings possible without parsing tracking.
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from .data import FT_TO_M, HOOP_X_FT, validate_data_root

HOOP_FT = np.array([HOOP_X_FT, 0.0])
NEAR_RIM_M = 3.0
CRASH_RADIUS_M = 4.0
INSIDE_MARGIN_M = 0.35
CENTRAL_BAND_M = 0.3
LONG_REBOUND_M = 4.0
BOOTSTRAP_DRAWS = 2000


def _rim_distance_m(location) -> float:
    if location is None:
        return np.nan
    return float(np.hypot(location[0] - HOOP_FT[0], location[1] - HOOP_FT[1]) * FT_TO_M)


def _gap_m(location, x_ft: float, y_ft: float) -> float:
    if location is None or not np.isfinite(x_ft):
        return np.nan
    return float(np.hypot(location[0] - x_ft, location[1] - y_ft) * FT_TO_M)


def _chance_points(events: dict) -> dict[str, int]:
    points: dict[str, int] = defaultdict(int)
    for shot in events["shots"]:
        if shot.get("outcome"):
            points[shot["chanceId"]] += 3 if shot.get("three") else 2
    for free_throw in events["free_throws"]:
        if free_throw.get("outcome"):
            points[free_throw["chanceId"]] += 1
    return points


def _rest_of_possession_points(events: dict, points: dict[str, int]) -> dict[str, int]:
    """Points from a chance to the end of its possession, second chances included."""
    by_possession: dict[str, list[dict]] = defaultdict(list)
    for chance in events["chances"]:
        by_possession[chance["possessionId"]].append(chance)
    remaining: dict[str, int] = {}
    for chances in by_possession.values():
        chances.sort(key=lambda chance: chance["startFrame"])
        for index, chance in enumerate(chances):
            remaining[chance["id"]] = sum(points[later["id"]] for later in chances[index:])
    return remaining


def load_rebound_events(data_root: str | Path, min_quality: int = 3) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return one row per missed field goal and one row per player on court.

    The shot cohort matches the choice model's: missed, non-fouled field goals
    with a rebound record, a shot location, ten tracked players and a chance
    quality index of at least `min_quality`.
    """
    root = validate_data_root(data_root)
    shots: list[dict] = []
    players: list[dict] = []
    for game_dir in sorted((root / "matches").iterdir()):
        if not game_dir.is_dir() or not game_dir.name.isdigit():
            continue
        game_id = int(game_dir.name)
        with (game_dir / f"{game_id}_dynamic_events.json").open(encoding="utf-8") as handle:
            events = json.load(handle)
        with (game_dir / f"{game_id}_game_data.json").open(encoding="utf-8") as handle:
            game = json.load(handle)
        team_names = {int(game[side]["teamId"]): game[side]["teamName"] for side in ("homeTeam", "awayTeam")}
        chances = {chance["id"]: chance for chance in events["chances"]}
        points = _chance_points(events)
        remaining = _rest_of_possession_points(events, points)
        on_court: dict[str, list[dict]] = defaultdict(list)
        for player in events["chance_players"]:
            on_court[player["chanceId"]].append(player)
        rebounds = {rebound["shotId"]: rebound for rebound in events["rebounds"] if rebound.get("fgReb")}
        for shot in events["shots"]:
            rebound = rebounds.get(shot["id"])
            chance = chances.get(shot["chanceId"])
            court = on_court.get(shot["chanceId"], [])
            if (
                shot.get("outcome")
                or shot.get("fouled")
                or rebound is None
                or chance is None
                or not shot.get("location")
                or int(chance["qualityIndex"]) < min_quality
                or len(court) != 10
                or any(player.get("shotLoc") is None or player.get("rimLoc") is None for player in court)
            ):
                continue
            following = chances.get(rebound.get("nextChanceId"))
            rebound_xy = rebound.get("location") or [np.nan, np.nan]
            shots.append(
                {
                    "game_id": game_id,
                    "shot_id": shot["id"],
                    "team": team_names.get(int(shot["offTeamId"]), str(shot["offTeamId"])),
                    "shooter_id": int(shot["shooterId"]),
                    "three": bool(shot["three"]),
                    "region": shot.get("region") or "unknown",
                    "shot_x_ft": float(shot["location"][0]),
                    "shot_y_ft": float(shot["location"][1]),
                    "shot_distance_m": float(shot["distance"]) * FT_TO_M,
                    "offensive_rebound": not bool(rebound["defensive"]),
                    "player_rebound": bool(rebound.get("rebounded")),
                    "rebounder_id": int(rebound["rebounderId"]) if rebound.get("rebounderId") is not None else -1,
                    "rebound_x_ft": float(rebound_xy[0]),
                    "rebound_y_ft": float(rebound_xy[1]),
                    "next_transition": bool(following["transition"]) if following else np.nan,
                    "next_possession_points": float(remaining[following["id"]]) if following else np.nan,
                }
            )
            for player in court:
                players.append(
                    {
                        "shot_id": shot["id"],
                        "player_id": int(player["playerId"]),
                        "offense": bool(player["offense"]),
                        "matchup_id": player.get("endMatchupId") or player.get("startMatchupId"),
                        "release_x_m": float(player["shotLoc"][0]) * FT_TO_M,
                        "release_y_m": float(player["shotLoc"][1]) * FT_TO_M,
                        "rim_x_m": float(player["rimLoc"][0]) * FT_TO_M,
                        "rim_y_m": float(player["rimLoc"][1]) * FT_TO_M,
                        "release_rim_m": _rim_distance_m(player["shotLoc"]),
                        "rim_rim_m": _rim_distance_m(player["rimLoc"]),
                        "release_to_rebound_m": _gap_m(player["shotLoc"], *rebound_xy),
                        "rim_to_rebound_m": _gap_m(player["rimLoc"], *rebound_xy),
                    }
                )
    shot_frame = pd.DataFrame(shots)
    player_frame = pd.DataFrame(players)
    return _add_shot_features(shot_frame, player_frame), player_frame


def _add_shot_features(shots: pd.DataFrame, players: pd.DataFrame) -> pd.DataFrame:
    out = shots.set_index("shot_id")
    attackers = players[players["offense"]]
    defenders = players[~players["offense"]]
    out["attackers_near_rim_at_release"] = attackers[attackers["release_rim_m"] < CRASH_RADIUS_M].groupby("shot_id").size()
    out["attackers_near_rim_at_rim"] = attackers[attackers["rim_rim_m"] < NEAR_RIM_M].groupby("shot_id").size()
    out["defenders_near_rim_at_rim"] = defenders[defenders["rim_rim_m"] < NEAR_RIM_M].groupby("shot_id").size()
    out["crashers"] = attackers[attackers["rim_rim_m"] < CRASH_RADIUS_M].groupby("shot_id").size()

    rim_distance = players.set_index(["shot_id", "player_id"])["rim_rim_m"]
    matchup_distance = [
        rim_distance.get((shot_id, int(matchup)), np.nan) if pd.notna(matchup) else np.nan
        for shot_id, matchup in zip(attackers["shot_id"], attackers["matchup_id"])
    ]
    owns_inside = (np.asarray(matchup_distance) - attackers["rim_rim_m"].to_numpy() > INSIDE_MARGIN_M) & (
        attackers["rim_rim_m"].to_numpy() < CRASH_RADIUS_M - 0.5
    )
    out["attackers_owning_inside"] = attackers.loc[owns_inside, "shot_id"].value_counts()

    count_columns = [
        "attackers_near_rim_at_release",
        "attackers_near_rim_at_rim",
        "defenders_near_rim_at_rim",
        "crashers",
        "attackers_owning_inside",
    ]
    out[count_columns] = out[count_columns].fillna(0).astype(int)
    out["rebound_rim_m"] = np.hypot(out["rebound_x_ft"] - HOOP_FT[0], out["rebound_y_ft"]) * FT_TO_M
    return out.reset_index()


# ---------------------------------------------------------------- statistics


def _cluster_bootstrap(shots: pd.DataFrame, statistic, draws: int = BOOTSTRAP_DRAWS, seed: int = 7) -> tuple[float, float]:
    """95% percentile interval, resampling whole games to respect clustering."""
    rng = np.random.default_rng(seed)
    games = shots["game_id"].unique()
    groups = {game: frame for game, frame in shots.groupby("game_id")}
    values = []
    for _ in range(draws):
        sample = pd.concat([groups[game] for game in rng.choice(games, size=len(games), replace=True)])
        value = statistic(sample)
        if value is not None and np.isfinite(value):
            values.append(value)
    low, high = np.percentile(values, [2.5, 97.5])
    return float(low), float(high)


def _leave_one_game_out(shots: pd.DataFrame, holds) -> tuple[int, int]:
    games = sorted(shots["game_id"].unique())
    held = sum(bool(holds(shots[shots["game_id"] != game])) for game in games)
    return held, len(games)


def _rates(shots: pd.DataFrame, column: str, cap: int, outcome: str = "offensive_rebound") -> list[dict]:
    grouped = shots.assign(level=shots[column].clip(upper=cap)).groupby("level")[outcome]
    return [
        {"level": int(level), "label": f"{int(level)}{'+' if int(level) == cap else ''}", "rate": float(group.mean()), "shots": int(len(group))}
        for level, group in grouped
    ]


def _logistic_slope(x: np.ndarray, y: np.ndarray, controls: np.ndarray | None = None) -> float:
    """Coefficient of `x` in a ridge-stabilised logistic regression (IRLS)."""
    columns = [np.ones_like(x, dtype=float), x.astype(float)]
    if controls is not None:
        columns.extend(np.atleast_2d(controls.T).astype(float))
    design = np.column_stack(columns)
    beta = np.zeros(design.shape[1])
    ridge = 1e-4 * np.eye(design.shape[1])
    ridge[0, 0] = 0.0
    for _ in range(50):
        p = 1.0 / (1.0 + np.exp(-design @ beta))
        weight = p * (1 - p)
        hessian = design.T @ (design * weight[:, None]) + ridge
        step = np.linalg.solve(hessian, design.T @ (y - p) - ridge @ beta)
        beta += step
        if np.abs(step).max() < 1e-8:
            break
    return float(beta[1])


def _controls(shots: pd.DataFrame) -> np.ndarray:
    return np.column_stack([shots["three"].astype(float), shots["shot_distance_m"].to_numpy(dtype=float)])


def _linear_slope(x: np.ndarray, y: np.ndarray) -> float:
    if np.var(x) == 0:
        return np.nan
    return float(np.cov(x, y, bias=True)[0, 1] / np.var(x))


def _adjusted_linear_slope(x: np.ndarray, y: np.ndarray, controls: np.ndarray) -> float:
    """Least-squares coefficient of `x` holding the shot controls fixed."""
    design = np.column_stack([np.ones_like(x, dtype=float), x.astype(float), controls])
    coefficients, *_ = np.linalg.lstsq(design, y.astype(float), rcond=None)
    return float(coefficients[1])


# ------------------------------------------------------------------ findings


def finding_value_of_offensive_rebound(shots: pd.DataFrame) -> dict:
    after_oreb = shots[shots["offensive_rebound"]]["next_possession_points"].dropna()
    after_dreb = shots[~shots["offensive_rebound"]]["next_possession_points"].dropna()

    def swing(sample: pd.DataFrame) -> float:
        own = sample[sample["offensive_rebound"]]["next_possession_points"].mean()
        other = sample[~sample["offensive_rebound"]]["next_possession_points"].mean()
        return own + other

    misses_per_team_game = len(shots) / (2 * shots["game_id"].nunique())
    oreb_rate = float(shots["offensive_rebound"].mean())
    return {
        "id": "value",
        "points_after_offensive_rebound": float(after_oreb.mean()),
        "points_after_defensive_rebound": float(after_dreb.mean()),
        "swing_points": float(after_oreb.mean() + after_dreb.mean()),
        "swing_ci": _cluster_bootstrap(shots, swing),
        "offensive_rebound_rate": oreb_rate,
        "offensive_rebound_rate_ci": _cluster_bootstrap(shots, lambda s: s["offensive_rebound"].mean()),
        "misses_per_team_game": float(misses_per_team_game),
        "points_per_team_game_per_10pp": float(0.10 * misses_per_team_game * (after_oreb.mean() + after_dreb.mean())),
        "shots": int(len(shots)),
    }


def finding_bodies_at_the_rim(shots: pd.DataFrame) -> dict:
    x = shots["attackers_near_rim_at_rim"].to_numpy()
    y = shots["offensive_rebound"].to_numpy(dtype=float)
    rates = _rates(shots, "attackers_near_rim_at_rim", 3)

    def slope(sample: pd.DataFrame) -> float:
        return _logistic_slope(
            sample["attackers_near_rim_at_rim"].to_numpy(), sample["offensive_rebound"].to_numpy(dtype=float), _controls(sample)
        )

    beta = slope(shots)
    low, high = _cluster_bootstrap(shots, slope)
    return {
        "id": "bodies",
        "radius_m": NEAR_RIM_M,
        "rates": rates,
        "odds_ratio_per_attacker": float(np.exp(beta)),
        "odds_ratio_ci": (float(np.exp(low)), float(np.exp(high))),
        "controls": ["three", "shot_distance_m"],
        "stable_games": _leave_one_game_out(shots, lambda s: slope(s) > 0),
        "release_rates": _rates(shots, "attackers_near_rim_at_release", 3),
        "release_odds_ratio_per_attacker": float(
            np.exp(_logistic_slope(shots["attackers_near_rim_at_release"].to_numpy(), y, _controls(shots)))
        ),
        "release_radius_m": CRASH_RADIUS_M,
        "unadjusted_slope_pp": float(_linear_slope(x, y) * 100),
    }


def finding_crash_cost(shots: pd.DataFrame) -> dict:
    """Crashing more raises the opponent's transition rate; does it raise their points?"""
    defensive = shots[~shots["offensive_rebound"]].dropna(subset=["next_possession_points"])
    defensive = defensive.assign(next_transition=defensive["next_transition"].astype(float))

    def points_slope(sample: pd.DataFrame) -> float:
        d = sample[~sample["offensive_rebound"]].dropna(subset=["next_possession_points"])
        return _linear_slope(d["crashers"].clip(upper=3).to_numpy(dtype=float), d["next_possession_points"].to_numpy(dtype=float))

    def transition_slope(sample: pd.DataFrame) -> float:
        d = sample[~sample["offensive_rebound"]].dropna(subset=["next_transition"])
        return _linear_slope(d["crashers"].clip(upper=3).to_numpy(dtype=float), d["next_transition"].astype(float).to_numpy())

    def oreb_slope(sample: pd.DataFrame) -> float:
        return _linear_slope(sample["crashers"].clip(upper=3).to_numpy(dtype=float), sample["offensive_rebound"].to_numpy(dtype=float))

    def net_slope(sample: pd.DataFrame) -> float:
        # Expected points per miss: an offensive rebound earns the rest of the
        # possession, a defensive one concedes the opponent's next possession.
        values = np.where(sample["offensive_rebound"], sample["next_possession_points"], -sample["next_possession_points"])
        frame = sample.assign(net=values).dropna(subset=["net"])
        return _linear_slope(frame["crashers"].clip(upper=3).to_numpy(dtype=float), frame["net"].to_numpy(dtype=float))

    def adjusted_net_slope(sample: pd.DataFrame) -> float:
        values = np.where(sample["offensive_rebound"], sample["next_possession_points"], -sample["next_possession_points"])
        frame = sample.assign(net=values).dropna(subset=["net"])
        return _adjusted_linear_slope(
            frame["crashers"].clip(upper=3).to_numpy(dtype=float), frame["net"].to_numpy(dtype=float), _controls(frame)
        )

    by_level = []
    for level, group in shots.assign(level=shots["crashers"].clip(lower=1, upper=3)).groupby("level"):
        d = group[~group["offensive_rebound"]].dropna(subset=["next_possession_points"])
        by_level.append(
            {
                "label": {1: "0-1", 2: "2", 3: "3+"}[int(level)],
                "offensive_rebound_rate": float(group["offensive_rebound"].mean()),
                "opponent_transition_rate": float(d["next_transition"].astype(float).mean()),
                "opponent_points": float(d["next_possession_points"].mean()),
                "shots": int(len(group)),
            }
        )
    return {
        "id": "crash_cost",
        "radius_m": CRASH_RADIUS_M,
        "by_crashers": by_level,
        "transition_pp_per_crasher": float(transition_slope(shots) * 100),
        "transition_ci_pp": tuple(v * 100 for v in _cluster_bootstrap(shots, transition_slope)),
        "opponent_points_per_crasher": float(points_slope(shots)),
        "opponent_points_ci": _cluster_bootstrap(shots, points_slope),
        "oreb_pp_per_crasher": float(oreb_slope(shots) * 100),
        "oreb_ci_pp": tuple(v * 100 for v in _cluster_bootstrap(shots, oreb_slope)),
        "net_points_per_miss_per_crasher": float(net_slope(shots)),
        "net_ci": _cluster_bootstrap(shots, net_slope),
        "net_stable_games": _leave_one_game_out(shots, lambda s: net_slope(s) > 0),
        "adjusted_net_points_per_miss_per_crasher": float(adjusted_net_slope(shots)),
        "adjusted_net_ci": _cluster_bootstrap(shots, adjusted_net_slope),
        "adjusted_net_stable_games": _leave_one_game_out(shots, lambda s: adjusted_net_slope(s) > 0),
        "defensive_rebounds": int(len(defensive)),
    }


def finding_inside_position(shots: pd.DataFrame) -> dict:
    def slope(sample: pd.DataFrame) -> float:
        return _logistic_slope(
            sample["attackers_owning_inside"].to_numpy(), sample["offensive_rebound"].to_numpy(dtype=float), _controls(sample)
        )

    beta = slope(shots)
    low, high = _cluster_bootstrap(shots, slope)
    return {
        "id": "inside",
        "margin_m": INSIDE_MARGIN_M,
        "rates": _rates(shots, "attackers_owning_inside", 2),
        "odds_ratio_per_attacker": float(np.exp(beta)),
        "odds_ratio_ci": (float(np.exp(low)), float(np.exp(high))),
        "stable_games": _leave_one_game_out(shots, lambda s: slope(s) > 0),
    }


def finding_decided_in_flight(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """How often the team of the player nearest the rebound spot wins it."""
    won = shots[shots["player_rebound"]].set_index("shot_id")
    result = {"id": "flight"}
    for moment, column in (("release", "release_to_rebound_m"), ("rim", "rim_to_rebound_m")):
        valid = players.dropna(subset=[column])
        nearest = valid.loc[valid.groupby("shot_id")[column].idxmin()].set_index("shot_id")
        joined = won.join(nearest[["offense", "player_id"]], how="inner")
        team_hit = joined["offense"] == joined["offensive_rebound"]
        player_hit = joined["player_id"] == joined["rebounder_id"]
        frame = joined.assign(team_hit=team_hit.astype(float))
        result[moment] = {
            "nearest_team_wins": float(team_hit.mean()),
            "nearest_team_ci": _cluster_bootstrap(frame.reset_index(), lambda s: s["team_hit"].mean()),
            "nearest_player_wins": float(player_hit.mean()),
            "shots": int(len(joined)),
        }
    return result


def finding_weak_side(shots: pd.DataFrame) -> dict:
    """Do misses from the side come off to the opposite side, as the maxim says?"""
    side = shots[(shots["shot_y_ft"].abs() * FT_TO_M > 2.5) & shots["rebound_y_ft"].notna()].copy()
    side = side[side["rebound_y_ft"].abs() * FT_TO_M > CENTRAL_BAND_M]
    side["weak"] = (np.sign(side["rebound_y_ft"]) != np.sign(side["shot_y_ft"])).astype(float)

    def share(sample: pd.DataFrame) -> float:
        return sample["weak"].mean()

    corner = side[side["region"].str.contains("corner")]
    return {
        "id": "weak_side",
        "weak_side_share": float(side["weak"].mean()),
        "weak_side_ci": _cluster_bootstrap(side, share),
        "shots": int(len(side)),
        "three_weak_side_share": float(side[side["three"]]["weak"].mean()),
        "two_weak_side_share": float(side[~side["three"]]["weak"].mean()),
        "corner_weak_side_share": float(corner["weak"].mean()),
        "corner_shots": int(len(corner)),
        "central_band_m": CENTRAL_BAND_M,
    }


def finding_rebound_length(shots: pd.DataFrame) -> dict:
    located = shots.dropna(subset=["rebound_rim_m"])
    out = {"id": "length", "long_threshold_m": LONG_REBOUND_M}
    for label, mask in (("three", located["three"]), ("two", ~located["three"])):
        sample = located[mask]
        out[label] = {
            "median_m": float(sample["rebound_rim_m"].median()),
            "within_3m": float((sample["rebound_rim_m"] <= 3.0).mean()),
            "beyond_long": float((sample["rebound_rim_m"] > LONG_REBOUND_M).mean()),
            "shots": int(len(sample)),
        }
    long = located[located["rebound_rim_m"] > LONG_REBOUND_M]
    out["long_offensive_rate"] = float(long["offensive_rebound"].mean())
    out["long_shots"] = int(len(long))
    return out


def finding_shooter(shots: pd.DataFrame) -> dict:
    offensive = shots[shots["offensive_rebound"] & shots["player_rebound"]]
    return {
        "id": "shooter",
        "shooter_share_of_offensive_rebounds": float((offensive["rebounder_id"] == offensive["shooter_id"]).mean()),
        "offensive_rebounds": int(len(offensive)),
    }


def finding_team_style(shots: pd.DataFrame) -> dict:
    teams = shots.groupby("team").agg(
        offensive_rebound_rate=("offensive_rebound", "mean"),
        crashers=("crashers", "mean"),
        shots=("offensive_rebound", "size"),
    )
    correlation = float(np.corrcoef(teams["crashers"], teams["offensive_rebound_rate"])[0, 1])
    rng = np.random.default_rng(7)
    draws = []
    for _ in range(BOOTSTRAP_DRAWS):
        sample = teams.iloc[rng.integers(0, len(teams), len(teams))]
        if sample["crashers"].std() > 0:
            draws.append(np.corrcoef(sample["crashers"], sample["offensive_rebound_rate"])[0, 1])
    return {
        "id": "teams",
        "teams": int(len(teams)),
        "correlation": correlation,
        "correlation_ci": tuple(float(v) for v in np.percentile(draws, [2.5, 97.5])),
        "table": teams.sort_values("offensive_rebound_rate", ascending=False).reset_index().to_dict("records"),
    }


def all_findings(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    return {
        "scope": {
            "games": int(shots["game_id"].nunique()),
            "missed_field_goals": int(len(shots)),
            "source": "SkillCorner Liga Endesa ACB 2025/26 open data, Dynamic Events",
            "interval": f"95% percentile interval, {BOOTSTRAP_DRAWS} game-cluster bootstrap draws",
        },
        "findings": [
            finding_value_of_offensive_rebound(shots),
            finding_bodies_at_the_rim(shots),
            finding_crash_cost(shots),
            finding_inside_position(shots),
            finding_decided_in_flight(shots, players),
            finding_weak_side(shots),
            finding_rebound_length(shots),
            finding_shooter(shots),
            finding_team_style(shots),
        ],
    }
