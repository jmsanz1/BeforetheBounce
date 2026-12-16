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

from .data import FT_TO_M, HOOP_X_FT, is_offensive_rebound, validate_data_root

HOOP_FT = np.array([HOOP_X_FT, 0.0])
NEAR_RIM_M = 3.0
CRASH_RADIUS_M = 4.0
INSIDE_MARGIN_M = 0.35
CENTRAL_BAND_M = 0.3
LONG_REBOUND_M = 4.0
BOOTSTRAP_DRAWS = 2000
FPS = 25.0
# An attacker is "back" when they are beyond the top of the three-point arc,
# measured along the court from the hoop towards midcourt.
BACK_DEPTH_M = 6.75
PUTBACK_S = 2.0
UNCONTESTED_M = 2.0
SECOND_CHANCE_STARTS = ("FGORB",)
CLOSE_SHOT_M = 3.0
SHOT_CLASSES = ("close", "mid", "three")
# The rebounding zone depends on the shot: the radius around the rim that holds
# three in four secured rebounds of that type in these games (close shots
# 1.8 m, mid-range twos 3.0 m, threes 3.0 m), rounded to the metre.
ZONE_RADIUS_M = {"close": 2.0, "mid": 3.0, "three": 3.0}
DEPTH_BANDS_M = (BACK_DEPTH_M, 9.0)


def _rim_distance_m(location) -> float:
    if location is None:
        return np.nan
    return float(np.hypot(location[0] - HOOP_FT[0], location[1] - HOOP_FT[1]) * FT_TO_M)


def _gap_m(location, x_ft: float, y_ft: float) -> float:
    if location is None or not np.isfinite(x_ft):
        return np.nan
    return float(np.hypot(location[0] - x_ft, location[1] - y_ft) * FT_TO_M)


def _game_minute(chance: dict) -> float | None:
    """Minutes of play elapsed when the chance starts (quarters of 10, overtimes of 5)."""
    clock = chance.get("startGameClock")
    if clock is None:
        return None
    period = int(chance["period"])
    elapsed = 600 * min(period - 1, 4) + 300 * max(period - 5, 0)
    length = 600 if period <= 4 else 300
    return (elapsed + length - float(clock)) / 60


def _stint_minutes(chances: list[dict]) -> dict[tuple[str, int], float]:
    """Minutes each player has been on court without a break, at the start of each chance.

    A stint starts at the first chance a player appears in after missing one.
    Chances without a game clock are skipped. Dead-ball time is not counted,
    so a stint is measured in minutes of play.
    """
    started: dict[int, float | None] = {}
    out: dict[tuple[str, int], float] = {}
    for chance in sorted(chances, key=lambda item: item["startFrame"]):
        minute = _game_minute(chance)
        if minute is None:
            continue
        on_court = {int(pid) for pid in [*chance.get("offPlayerIds", []), *chance.get("defPlayerIds", [])]}
        for pid in list(started):
            if pid not in on_court:
                started[pid] = None
        for pid in on_court:
            if started.get(pid) is None:
                started[pid] = minute
            out[(chance["id"], pid)] = minute - started[pid]
    return out


def _score_margin(chance: dict, team_id: int, home_id: int) -> float:
    home, away = chance.get("homeStartScore"), chance.get("awayStartScore")
    if home is None or away is None:
        return np.nan
    return float(home - away) if team_id == home_id else float(away - home)


def _game_context_columns(sample: pd.DataFrame) -> list[np.ndarray]:
    """Quarter (overtime counted with the fourth) and score state, as indicator columns."""
    if "period" not in sample or "score_margin" not in sample:
        return []
    quarter = sample["period"].clip(upper=4).to_numpy()
    margin = sample["score_margin"].to_numpy(dtype=float)
    return [*((quarter == q).astype(float) for q in (2, 3, 4)), (margin <= -6).astype(float), (margin >= 6).astype(float)]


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


def _opponent_next_possession_points(events: dict, points: dict[str, int]) -> dict[str, float]:
    """For every possession, the points of the opponent's next possession.

    Winning or losing a rebound both end with the opponent getting the ball:
    straight away after a defensive rebound, after the extra possession after
    an offensive one. Charging the opponent's next possession in both branches
    is what keeps the value of a rebound from counting the opponent's
    possession twice.
    """
    possession_points: dict[str, int] = defaultdict(int)
    for chance in events["chances"]:
        possession_points[chance["possessionId"]] += points[chance["id"]]
    ordered = sorted(events["possessions"], key=lambda item: (item["period"], item["startFrame"]))
    out: dict[str, float] = {}
    for index, possession in enumerate(ordered):
        for later in ordered[index + 1:]:
            if later["period"] != possession["period"]:
                break
            if int(later["offTeamId"]) != int(possession["offTeamId"]):
                out[possession["id"]] = float(possession_points[later["id"]])
                break
    return out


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
        home_id = int(game["homeTeam"]["teamId"])
        chances = {chance["id"]: chance for chance in events["chances"]}
        stints = _stint_minutes(events["chances"])
        points = _chance_points(events)
        remaining = _rest_of_possession_points(events, points)
        on_court: dict[str, list[dict]] = defaultdict(list)
        for player in events["chance_players"]:
            on_court[player["chanceId"]].append(player)
        rebounds = {rebound["shotId"]: rebound for rebound in events["rebounds"] if rebound.get("fgReb")}
        opponent_next = _opponent_next_possession_points(events, points)
        first_shot: dict[str, dict] = {}
        for attempt in sorted(events["shots"], key=lambda item: item["startFrame"]):
            first_shot.setdefault(attempt["chanceId"], attempt)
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
            offensive = is_offensive_rebound(rebound, shot)
            following = chances.get(rebound.get("nextChanceId"))
            # The next chance must belong to the team that got the ball; a
            # handful of `nextChanceId` links point at the wrong chance.
            if following is not None and (int(following["offTeamId"]) == int(shot["offTeamId"])) != offensive:
                following = None
            next_shot = first_shot.get(following["id"]) if following else None
            delay = (next_shot["startFrame"] - rebound["frame"]) / FPS if next_shot and rebound.get("frame") is not None else np.nan
            if not np.isfinite(delay) or delay < 0:
                delay, next_shot = np.nan, None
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
                    "offensive_rebound": offensive,
                    "player_rebound": bool(rebound.get("rebounded")),
                    # Seconds from the ball reaching the rim (the shot's end
                    # frame) to the rebound being secured.
                    "catch_s": (rebound["frame"] - shot["endFrame"]) / FPS
                    if rebound.get("frame") is not None and shot.get("endFrame") is not None
                    else np.nan,
                    "rebounder_id": int(rebound["rebounderId"]) if rebound.get("rebounderId") is not None else -1,
                    "rebound_x_ft": float(rebound_xy[0]),
                    "rebound_y_ft": float(rebound_xy[1]),
                    "next_transition": bool(following["transition"]) if following else np.nan,
                    "next_possession_points": float(remaining[following["id"]]) if following else np.nan,
                    "next_chance_points": float(points[following["id"]]) if following else np.nan,
                    "next_shot_delay_s": float(delay),
                    "next_shot_region": next_shot.get("region") if next_shot else None,
                    "opponent_next_possession_points": opponent_next.get(shot["possessionId"], np.nan),
                    "period": int(shot["period"]),
                    # Shooting team's lead when the chance started (negative when trailing).
                    "score_margin": _score_margin(chance, int(shot["offTeamId"]), home_id),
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
                        "rim_depth_m": (float(player["rimLoc"][0]) - HOOP_X_FT) * FT_TO_M,
                        "at_rebound_to_rebound_m": _gap_m(player.get("reboundLoc"), *rebound_xy),
                        "stint_min": stints.get((shot["chanceId"], int(player["playerId"])), np.nan),
                    }
                )
    shot_frame = pd.DataFrame(shots)
    player_frame = pd.DataFrame(players)
    return _add_shot_features(shot_frame, player_frame), player_frame


def load_game_context(data_root: str | Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return one row per chance and one row per team-game, from every chance.

    This is the denominator the rebound cohort sits in: how much of the game
    ends in a miss, what a second chance is worth next to an ordinary one, and
    how second-chance points compare with the final margin. Points come from
    `shots` and `free_throws`, as the data's known-issues note recommends.
    """
    root = validate_data_root(data_root)
    chance_rows: list[dict] = []
    team_rows: list[dict] = []
    for game_dir in sorted((root / "matches").iterdir()):
        if not game_dir.is_dir() or not game_dir.name.isdigit():
            continue
        game_id = int(game_dir.name)
        with (game_dir / f"{game_id}_dynamic_events.json").open(encoding="utf-8") as handle:
            events = json.load(handle)
        game_file = game_dir / f"{game_id}_game_data.json"
        game = json.loads(game_file.read_text(encoding="utf-8")) if game_file.exists() else {}
        team_names = {int(game[side]["teamId"]): game[side]["teamName"] for side in ("homeTeam", "awayTeam") if side in game}
        points = _chance_points(events)
        shooting_fouls = {foul["chanceId"] for foul in events["fouls"] if foul.get("shooting")}
        for chance in events["chances"]:
            chance_rows.append(
                {
                    "game_id": game_id,
                    "team_id": int(chance["offTeamId"]),
                    "possession_id": chance["possessionId"],
                    "start_frame": int(chance["startFrame"]),
                    "start": chance["startType"],
                    "outcome": chance["outcome"],
                    "transition": bool(chance["transition"]),
                    "usable": int(chance["qualityIndex"]) >= 3,
                    "points": int(points[chance["id"]]),
                    "duration_s": (chance["endFrame"] - chance["startFrame"]) / FPS,
                    "shooting_foul": chance["id"] in shooting_fouls,
                }
            )
        shot_by_id = {shot["id"]: shot for shot in events["shots"]}
        totals: dict[int, dict] = defaultdict(lambda: {"points": 0, "misses": 0, "offensive_rebounds": 0, "second_chance_points": 0})
        for shot in events["shots"]:
            if shot.get("outcome"):
                totals[int(shot["offTeamId"])]["points"] += 3 if shot.get("three") else 2
        for free_throw in events["free_throws"]:
            if free_throw.get("outcome"):
                totals[int(free_throw["offTeamId"])]["points"] += 1
        for rebound in events["rebounds"]:
            shot = shot_by_id.get(rebound["shotId"])
            if not rebound.get("fgReb") or shot is None:
                continue
            team = totals[int(shot["offTeamId"])]
            team["misses"] += 1
            team["offensive_rebounds"] += int(is_offensive_rebound(rebound, shot))
        for chance in events["chances"]:
            if chance["startType"] in SECOND_CHANCE_STARTS:
                totals[int(chance["offTeamId"])]["second_chance_points"] += int(points[chance["id"]])
        home_id = int(game["homeTeam"]["teamId"]) if "homeTeam" in game else None
        team_rows.extend(
            {"game_id": game_id, "team_id": team_id, "team": team_names.get(team_id, str(team_id)), "home": team_id == home_id, "date": str(game.get("date", ""))[:10], **values}
            for team_id, values in totals.items()
        )
    return pd.DataFrame(chance_rows), pd.DataFrame(team_rows)


def _add_shot_features(shots: pd.DataFrame, players: pd.DataFrame) -> pd.DataFrame:
    out = shots.set_index("shot_id")
    attackers = players[players["offense"]]
    defenders = players[~players["offense"]]
    out["attackers_near_rim_at_release"] = attackers[attackers["release_rim_m"] < CRASH_RADIUS_M].groupby("shot_id").size()
    out["attackers_near_rim_at_rim"] = attackers[attackers["rim_rim_m"] < NEAR_RIM_M].groupby("shot_id").size()
    out["defenders_near_rim_at_rim"] = defenders[defenders["rim_rim_m"] < NEAR_RIM_M].groupby("shot_id").size()
    out["crashers"] = attackers[attackers["rim_rim_m"] < CRASH_RADIUS_M].groupby("shot_id").size()
    out["attackers_in_zone_at_release"] = attackers[attackers["release_rim_m"] < NEAR_RIM_M].groupby("shot_id").size()
    out["defenders_in_zone_at_release"] = defenders[defenders["release_rim_m"] < NEAR_RIM_M].groupby("shot_id").size()
    if {"three", "shot_distance_m", "shooter_id"} <= set(out.columns):
        out["shot_class"] = np.where(out["three"], "three", np.where(out["shot_distance_m"] < CLOSE_SHOT_M, "close", "mid"))
        shooter = attackers["shot_id"].map(out["shooter_id"])
        radius = attackers["shot_id"].map(out["shot_class"].map(ZONE_RADIUS_M))
        # Teammates of the shooter in the shot type's rebounding zone when the
        # ball reaches the rim. The shooter is left out: on a missed layup they
        # are under the rim whether or not anyone decided to crash.
        helpers = attackers[(attackers["player_id"] != shooter) & (attackers["rim_rim_m"] < radius)]
        out["helpers_in_zone"] = helpers.groupby("shot_id").size()
        if "rim_depth_m" in players:
            back = attackers[attackers["rim_depth_m"] > BACK_DEPTH_M]
            out["shooter_back"] = back[back["player_id"] == shooter.loc[back.index]].groupby("shot_id").size().reindex(out.index, fill_value=0) > 0
    if "rim_depth_m" in players:
        out["attackers_back"] = attackers[attackers["rim_depth_m"] > BACK_DEPTH_M].groupby("shot_id").size()
        out["defenders_back"] = defenders[defenders["rim_depth_m"] > BACK_DEPTH_M].groupby("shot_id").size()
        out["deepest_attacker_m"] = attackers.groupby("shot_id")["rim_depth_m"].max()
    if "at_rebound_to_rebound_m" in players:
        # Distance from the secured rebound to the nearest player of each team
        # at that moment. For the team that lost the rebound this is how close
        # they came to it; the rebounder's own team is never the one compared.
        out["nearest_attacker_at_rebound_m"] = attackers.groupby("shot_id")["at_rebound_to_rebound_m"].min()
        out["nearest_defender_at_rebound_m"] = defenders.groupby("shot_id")["at_rebound_to_rebound_m"].min()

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
        "attackers_in_zone_at_release",
        "defenders_in_zone_at_release",
    ]
    count_columns += [column for column in ("attackers_back", "defenders_back", "helpers_in_zone") if column in out]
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


def _log_rate_slope(x: np.ndarray, y: np.ndarray, controls: np.ndarray | None = None) -> float:
    """Coefficient of `x` in a Poisson regression of a 0/1 outcome on a log link.

    exp() of it is the ratio of probabilities per unit of `x` (a risk ratio),
    easier to read than an odds ratio when the outcome is not rare.
    """
    columns = [np.ones_like(x, dtype=float), x.astype(float)]
    if controls is not None:
        columns.extend(np.atleast_2d(controls.T).astype(float))
    design = np.column_stack(columns)
    beta = np.zeros(design.shape[1])
    beta[0] = np.log(max(y.mean(), 1e-6))
    for _ in range(100):
        mu = np.exp(design @ beta)
        step = np.linalg.solve(design.T @ (design * mu[:, None]) + 1e-6 * np.eye(len(beta)), design.T @ (y - mu))
        beta += step
        if np.abs(step).max() < 1e-9:
            break
    return float(beta[1])


def _log_rate_coefficients(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Coefficients (intercept dropped) of a Poisson log-link regression of a 0/1 outcome on the columns of `x`."""
    design = np.column_stack([np.ones(len(y)), x.astype(float)])
    beta = np.zeros(design.shape[1])
    beta[0] = np.log(max(y.mean(), 1e-6))
    for _ in range(100):
        mu = np.exp(design @ beta)
        step = np.linalg.solve(design.T @ (design * mu[:, None]) + 1e-6 * np.eye(len(beta)), design.T @ (y - mu))
        beta += step
        if np.abs(step).max() < 1e-9:
            break
    return beta[1:]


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


def _net_points(sample: pd.DataFrame) -> np.ndarray:
    """Points for the shooting team, minus the opponent's next possession.

    Both outcomes end with the opponent getting the ball, so both are charged
    the opponent's next possession: straight away after a defensive rebound,
    after the extra possession after an offensive one. Charging it only on the
    defensive branch would count the opponent's possession twice.
    """
    own = np.where(sample["offensive_rebound"], sample["next_possession_points"], 0.0)
    return own - sample["opponent_next_possession_points"].to_numpy(dtype=float)


def _value_points(sample: pd.DataFrame) -> float:
    frame = sample.assign(net=_net_points(sample)).dropna(subset=["net"])
    return float(frame.loc[frame["offensive_rebound"], "net"].mean() - frame.loc[~frame["offensive_rebound"], "net"].mean())


def finding_value_of_offensive_rebound(shots: pd.DataFrame) -> dict:
    won = shots[shots["offensive_rebound"]]
    lost = shots[~shots["offensive_rebound"]]
    value = _value_points(shots)
    misses_per_team_game = len(shots) / (2 * shots["game_id"].nunique())
    return {
        "id": "value",
        "points_after_offensive_rebound": float(won["next_possession_points"].mean()),
        "opponent_points_after_extra_possession": float(won["opponent_next_possession_points"].mean()),
        "points_after_defensive_rebound": float(lost["opponent_next_possession_points"].mean()),
        "value_points": value,
        "value_ci": _cluster_bootstrap(shots, _value_points),
        "value_stable_games": _leave_one_game_out(shots, lambda s: _value_points(s) > 0),
        "offensive_rebound_rate": float(shots["offensive_rebound"].mean()),
        "offensive_rebound_rate_ci": _cluster_bootstrap(shots, lambda s: s["offensive_rebound"].mean()),
        "misses_per_team_game": float(misses_per_team_game),
        "points_per_team_game_per_10pp": float(0.10 * misses_per_team_game * value),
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
        # Points per miss net of the opponent's next possession (`_net_points`).
        frame = sample.assign(net=_net_points(sample)).dropna(subset=["net"])
        return _linear_slope(frame["crashers"].clip(upper=3).to_numpy(dtype=float), frame["net"].to_numpy(dtype=float))

    def adjusted_net_slope(sample: pd.DataFrame) -> float:
        frame = sample.assign(net=_net_points(sample)).dropna(subset=["net"])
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


# ------------------------------------------------- why the rebound matters


def finding_frequency(chances: pd.DataFrame, team_games: pd.DataFrame) -> dict:
    """How much of the game is a rebound, and how its points compare with the margin."""
    missed = chances.assign(missed=chances["outcome"].isin(["FGX", "FGX3"]).astype(float))
    games = []
    for game_id, pair in team_games.groupby("game_id"):
        if len(pair) != 2:
            continue
        ordered = pair.sort_values("points")
        loser, winner = ordered.iloc[0], ordered.iloc[1]
        venue = {}
        if "home" in pair and int(pair["home"].sum()) == 1:
            home, away = pair[pair["home"]].iloc[0], pair[~pair["home"]].iloc[0]
            venue = {"home": str(home["team"]), "away": str(away["team"]), "home_points": int(home["points"]), "away_points": int(away["points"])}
        games.append(
            {
                **venue,
                "game_id": int(game_id),
                "margin": int(winner["points"] - loser["points"]),
                "winner": str(winner.get("team", "")),
                "loser": str(loser.get("team", "")),
                "date": str(winner.get("date", "")),
                "winner_points": int(winner["points"]),
                "loser_points": int(loser["points"]),
                "second_chance_points": int(pair["second_chance_points"].sum()),
                "winner_second_chance_points": int(winner["second_chance_points"]),
                "loser_second_chance_points": int(loser["second_chance_points"]),
                "winner_rate": float(winner["offensive_rebounds"] / winner["misses"]),
                "loser_rate": float(loser["offensive_rebounds"] / loser["misses"]),
            }
        )
    game_frame = pd.DataFrame(games)
    return {
        "id": "frequency",
        "chances": int(len(chances)),
        "missed_field_goal_share_of_chances": float(missed["missed"].mean()),
        "missed_field_goal_share_ci": _cluster_bootstrap(missed, lambda s: s["missed"].mean()),
        "rebound_opportunities_per_game": float(team_games.groupby("game_id")["misses"].sum().mean()),
        "second_chance_points_per_team_game": float(team_games["second_chance_points"].mean()),
        "second_chance_share_of_points": float(team_games["second_chance_points"].sum() / team_games["points"].sum()),
        "second_chance_share_ci": _cluster_bootstrap(team_games, lambda s: s["second_chance_points"].sum() / s["points"].sum()),
        "median_margin": float(game_frame["margin"].median()),
        "mean_margin": float(game_frame["margin"].mean()),
        "mean_winner_points": float(game_frame["winner_points"].mean()),
        "mean_loser_points": float(game_frame["loser_points"].mean()),
        "mean_winner_second_chance_points": float(game_frame["winner_second_chance_points"].mean()),
        "mean_loser_second_chance_points": float(game_frame["loser_second_chance_points"].mean()),
        "games_second_chance_points_exceed_margin": (
            int((game_frame["second_chance_points"] > game_frame["margin"]).sum()),
            int(len(game_frame)),
        ),
        "games_higher_rate_team_won": (int((game_frame["winner_rate"] > game_frame["loser_rate"]).sum()), int(len(game_frame))),
        "games": games,
    }


def _chance_kind(chances: pd.DataFrame) -> pd.Series:
    second = chances["start"].isin(SECOND_CHANCE_STARTS)
    return pd.Series(np.where(second, "second_chance", np.where(chances["transition"], "transition", "half_court")), index=chances.index)


def finding_second_chance(chances: pd.DataFrame, shots: pd.DataFrame) -> dict:
    """What a chance that starts with an offensive rebound is worth, and how fast it comes."""
    usable = chances[chances["usable"]].assign(kind=lambda frame: _chance_kind(frame))
    by_kind = {
        kind: {
            "points_per_chance": float(group["points"].mean()),
            "median_duration_s": float(group["duration_s"].median()),
            "shooting_foul_rate": float(group["shooting_foul"].mean()),
            "chances": int(len(group)),
        }
        for kind, group in usable.groupby("kind")
    }

    def gap(sample: pd.DataFrame) -> float:
        means = sample.groupby("kind")["points"].mean()
        return means.get("second_chance", np.nan) - means.get("half_court", np.nan)

    won = shots[shots["offensive_rebound"]]
    took_shot = won.dropna(subset=["next_shot_delay_s"])
    putback = took_shot[took_shot["next_shot_delay_s"] <= PUTBACK_S]
    # Possession-level points, to see whether a defensive rebound hands the
    # opponent a better possession than an ordinary one.
    first = chances.sort_values("start_frame").groupby(["game_id", "possession_id"])
    possessions = pd.DataFrame({"start": first["start"].first(), "points": first["points"].sum()})
    after_dreb = possessions[possessions["start"] == "FGDRB"]["points"]
    return {
        "id": "second_chance",
        "points_per_possession": float(possessions["points"].mean()),
        "points_per_possession_after_defensive_rebound": float(after_dreb.mean()),
        "possessions": int(len(possessions)),
        "by_kind": by_kind,
        "second_chance_minus_half_court": float(gap(usable)),
        "second_chance_minus_half_court_ci": _cluster_bootstrap(usable, gap),
        "putback_window_s": PUTBACK_S,
        "putback_share_of_offensive_rebounds": float(len(putback) / len(won)),
        "putback_points_per_chance": float(putback["next_chance_points"].mean()),
        "median_delay_to_shot_s": float(took_shot["next_shot_delay_s"].median()),
        "restricted_area_share_of_shots": float((took_shot["next_shot_region"] == "ra").mean()),
        "offensive_rebounds": int(len(won)),
    }


def finding_zone_presence(shots: pd.DataFrame) -> dict:
    """Who is in the rebounding zone, at release and when the ball arrives."""
    balance = shots["attackers_near_rim_at_rim"] - shots["defenders_near_rim_at_rim"]
    frame = shots.assign(balance=balance)

    def slope(sample: pd.DataFrame) -> float:
        return _logistic_slope(sample["balance"].to_numpy(), sample["offensive_rebound"].to_numpy(dtype=float), _controls(sample))

    low, high = _cluster_bootstrap(frame, slope)
    levels = frame.assign(level=frame["balance"].clip(lower=-3, upper=1)).groupby("level")["offensive_rebound"]
    labels = {-3: "3+ fewer", -2: "2 fewer", -1: "1 fewer", 0: "level", 1: "more"}
    return {
        "id": "presence",
        "radius_m": NEAR_RIM_M,
        "attackers_at_release": float(shots["attackers_in_zone_at_release"].mean()),
        "attackers_at_rim": float(shots["attackers_near_rim_at_rim"].mean()),
        "defenders_at_release": float(shots["defenders_in_zone_at_release"].mean()),
        "defenders_at_rim": float(shots["defenders_near_rim_at_rim"].mean()),
        "attacker_distribution": [
            {"label": row["label"], "share": row["shots"] / len(shots), "shots": row["shots"]}
            for row in _rates(shots, "attackers_near_rim_at_rim", 3)
        ],
        "outnumbered_share": float((balance < 0).mean()),
        "outnumbered_share_ci": _cluster_bootstrap(frame, lambda s: (s["balance"] < 0).mean()),
        "by_balance": [
            {"label": labels[int(level)], "rate": float(group.mean()), "shots": int(len(group))} for level, group in levels
        ],
        "odds_ratio_per_body_of_balance": float(np.exp(slope(frame))),
        "odds_ratio_ci": (float(np.exp(low)), float(np.exp(high))),
        "stable_games": _leave_one_game_out(frame, lambda s: slope(s) > 0),
    }


def finding_potential(shots: pd.DataFrame) -> dict:
    """Per team and game: the misses, what the offense won, and how the rest was lost."""
    team_games = 2 * shots["game_id"].nunique()
    lost = shots[~shots["offensive_rebound"]]
    by_player = lost[lost["player_rebound"]]
    free = by_player["nearest_attacker_at_rebound_m"] > UNCONTESTED_M
    counts = {
        "won": int(shots["offensive_rebound"].sum()),
        "lost_contested": int((~free).sum()),
        "lost_uncontested": int(free.sum()),
        "lost_out_of_play": int((~lost["player_rebound"]).sum()),
    }

    def contested_win_rate(sample: pd.DataFrame) -> float:
        """Share of rebounds secured by a player under contest that the offense wins.

        Contested means an opponent within the uncontested radius of the
        player who secures the ball, from either side.
        """
        taken = sample[sample["player_rebound"]]
        offensive = taken["offensive_rebound"].astype(bool)
        won = (offensive & (taken["nearest_defender_at_rebound_m"] <= UNCONTESTED_M)).sum()
        lost = (~offensive & (taken["nearest_attacker_at_rebound_m"] <= UNCONTESTED_M)).sum()
        return float(won / (won + lost)) if won + lost else np.nan

    misses_per_team_game = len(shots) / team_games
    won_by_player = shots[shots["offensive_rebound"] & shots["player_rebound"]]
    won_free = int((won_by_player["nearest_defender_at_rebound_m"] > UNCONTESTED_M).sum())

    def recoverable(sample: pd.DataFrame) -> float:
        """Given-away rebounds per team and game times the contested win rate.

        The given-away share is taken per miss and scaled by the full sample's
        misses per team and game: a game-cluster bootstrap repeats game ids,
        so counting games in a resample would understate the denominator.
        """
        lost_sample = sample[~sample["offensive_rebound"] & sample["player_rebound"]]
        free_share = (lost_sample["nearest_attacker_at_rebound_m"] > UNCONTESTED_M).sum() / len(sample)
        return float(free_share * misses_per_team_game * contested_win_rate(sample))

    return {
        "id": "potential",
        "radius_m": UNCONTESTED_M,
        "team_games": int(team_games),
        "misses_per_team_game": float(len(shots) / team_games),
        "per_team_game": {key: float(value / team_games) for key, value in counts.items()},
        "counts": counts,
        # Every rebound of the team's misses by side and by contest: an
        # offensive rebound is unchallenged when no defender is within the
        # radius of the player who secures it. Team offensive rebounds have no
        # such player and count as contested.
        "by_contest_per_team_game": {
            key: float(value / team_games) for key, value in {
                "offensive_contested": counts["won"] - won_free,
                "offensive_uncontested": won_free,
                "defensive_contested": counts["lost_contested"],
                "defensive_uncontested": counts["lost_uncontested"],
            }.items()
        },
        # A ceiling, not a forecast: what the given-away rebounds would yield
        # if each were contested and won as often as contested rebounds are.
        "contested_win_rate": contested_win_rate(shots),
        "recoverable_per_team_game": recoverable(shots),
        "recoverable_ci": _cluster_bootstrap(shots, recoverable),
    }


def finding_helpers_in_zone(shots: pd.DataFrame) -> dict:
    """Each teammate of the shooter in the shot type's rebounding zone, in percentage points."""
    frame = shots.dropna(subset=["helpers_in_zone", "shot_class"])

    def class_controls(sample: pd.DataFrame) -> np.ndarray:
        return np.column_stack([(sample["shot_class"] == name).to_numpy(dtype=float) for name in SHOT_CLASSES[1:]])

    def slope(sample: pd.DataFrame) -> float:
        return _adjusted_linear_slope(
            sample["helpers_in_zone"].clip(upper=3).to_numpy(dtype=float), sample["offensive_rebound"].to_numpy(dtype=float), class_controls(sample)
        )

    secured = shots[shots["offensive_rebound"] & shots["player_rebound"]]
    by_class = []
    for name in SHOT_CLASSES:
        group = frame[frame["shot_class"] == name]
        own = secured[secured["shot_class"] == name]
        by_class.append(
            {
                "label": name,
                "radius_m": ZONE_RADIUS_M[name],
                "rebound_p75_m": float(group["rebound_rim_m"].quantile(0.75)),
                "rates": _rates(group, "helpers_in_zone", 2),
                "pp_per_helper": float(100 * _linear_slope(group["helpers_in_zone"].clip(upper=3).to_numpy(dtype=float), group["offensive_rebound"].to_numpy(dtype=float))),
                "shooter_share_of_offensive_rebounds": float((own["rebounder_id"] == own["shooter_id"]).mean()) if len(own) else np.nan,
                "shots": int(len(group)),
            }
        )
    return {
        "id": "helpers",
        "zone_radius_m": dict(ZONE_RADIUS_M),
        "close_shot_m": CLOSE_SHOT_M,
        "rates": _rates(frame, "helpers_in_zone", 2),
        "pp_per_helper": float(100 * slope(frame)),
        "pp_per_helper_ci": tuple(100 * v for v in _cluster_bootstrap(frame, slope)),
        "stable_games": _leave_one_game_out(frame, lambda s: slope(s) > 0),
        "by_class": by_class,
    }


def _after_defensive_rebound(shots: pd.DataFrame) -> pd.DataFrame:
    """Defensive rebounds a defender secured, and whether the rival then ran.

    A "quick" chance is one SkillCorner tags as transition. The data dictionary
    does not define the tag; on these rebounds its first shot comes at a median
    6.2 s and 90% within 9 s, and a fixed 8 s window agrees with it on 89% of
    chances. The tag is preferred because it leaves out quick shots against a
    defense that is already set and keeps slower breaks. Team rebounds (ball
    out of bounds, inbounded by the rival) are left out: play restarts and
    the rival almost never runs.
    """
    lost = shots[~shots["offensive_rebound"] & shots["player_rebound"].astype(bool)].dropna(subset=["next_chance_points", "next_transition"])
    quick_shot = lost["next_transition"].astype(bool)
    return lost.assign(
        quick_shot=quick_shot.astype(float),
        quick_score=(quick_shot & (lost["next_chance_points"] > 0)).astype(float),
        quick_points=np.where(quick_shot, lost["next_chance_points"], 0.0),
        crash_level=lost["crashers"].clip(lower=1, upper=3),
        back_level=lost["attackers_back"].clip(upper=2),
    )


def _joint_slopes(sample: pd.DataFrame, outcome: str) -> np.ndarray:
    """Coefficients of crashers and of attackers back, each holding the other fixed."""
    design = np.column_stack(
        [np.ones(len(sample)), sample["crash_level"].to_numpy(dtype=float), sample["back_level"].to_numpy(dtype=float)]
    )
    coefficients, *_ = np.linalg.lstsq(design, sample[outcome].to_numpy(dtype=float), rcond=None)
    return coefficients[1:]


def finding_quick_strike(shots: pd.DataFrame) -> dict:
    """After a defensive rebound, what exposes the offense to a quick basket?"""
    lost = _after_defensive_rebound(shots)

    def table(column: str, labels: dict[int, str]) -> list[dict]:
        return [
            {
                "label": labels[int(level)],
                "opponent_transition_rate": float(group["next_transition"].astype(float).mean()),
                "quick_shot_rate": float(group["quick_shot"].mean()),
                "quick_score_rate": float(group["quick_score"].mean()),
                "quick_points": float(group["quick_points"].mean()),
                "shots": int(len(group)),
            }
            for level, group in lost.groupby(column)
        ]

    def crash_slope(sample: pd.DataFrame) -> float:
        return _joint_slopes(_after_defensive_rebound(sample), "quick_score")[0]

    def back_slope(sample: pd.DataFrame) -> float:
        return _joint_slopes(_after_defensive_rebound(sample), "quick_score")[1]

    def rate(group: pd.DataFrame, label: str) -> dict:
        return {"label": label, "quick_score_rate": float(group["quick_score"].mean()), "quick_points": float(group["quick_points"].mean()), "shots": int(len(group))}

    # Same crashers, different cover: the grid separates the two choices.
    grid = [
        {"crashers": {1: "0-1", 2: "2", 3: "3+"}[int(crash)], "back": {0: "0", 1: "1", 2: "2+"}[int(back_level)], **rate(group, "")}
        for (crash, back_level), group in lost.groupby(["crash_level", "back_level"])
    ]
    # Cover counted against the defenders already beyond the arc.
    surplus = (lost["attackers_back"] - lost["defenders_back"]).clip(lower=0, upper=2)
    by_surplus = [rate(group, {0: "level or fewer", 1: "one more", 2: "two or more"}[int(level)]) for level, group in lost.groupby(surplus)]
    # When exactly one player is back, does it matter who it is?
    one_back = lost[lost["attackers_back"] == 1]
    by_who = [rate(one_back[one_back["shooter_back"] == flag], label) for flag, label in ((False, "another player"), (True, "the shooter"))]
    # How deep the deepest attacker is, in bands along the court.
    bands = pd.cut(lost["deepest_attacker_m"], [-np.inf, *DEPTH_BANDS_M, np.inf], labels=["inside the arc", "arc to 9 m", "beyond 9 m"])
    by_depth = [rate(group, str(label)) for label, group in lost.groupby(bands, observed=True)]

    crash, back = _joint_slopes(lost, "quick_score")
    return {
        "id": "quick_strike",
        "grid": grid,
        "by_surplus_over_defenders_back": by_surplus,
        "one_back_by_who": by_who,
        "by_deepest_attacker": by_depth,
        "depth_bands_m": DEPTH_BANDS_M,
        "definition": "transition tag",
        "tag_shot_delay_median_s": float(lost.loc[lost["quick_shot"] > 0, "next_shot_delay_s"].median()),
        "tag_shot_delay_p90_s": float(lost.loc[lost["quick_shot"] > 0, "next_shot_delay_s"].quantile(0.9)),
        "back_depth_m": BACK_DEPTH_M,
        "quick_score_rate": float(lost["quick_score"].mean()),
        "by_crashers": table("crash_level", {1: "0-1", 2: "2", 3: "3+"}),
        "by_attackers_back": table("back_level", {0: "0", 1: "1", 2: "2+"}),
        "quick_score_pp_per_crasher": float(crash * 100),
        "quick_score_pp_per_crasher_ci": tuple(v * 100 for v in _cluster_bootstrap(shots, crash_slope)),
        "quick_score_pp_per_attacker_back": float(back * 100),
        "quick_score_pp_per_attacker_back_ci": tuple(v * 100 for v in _cluster_bootstrap(shots, back_slope)),
        "attacker_back_stable_games": _leave_one_game_out(shots, lambda s: back_slope(s) < 0),
        "defensive_rebounds": int(len(lost)),
    }


def finding_uncontested(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """How many rebounds the defense takes with no attacker near, and how much attackers move."""
    secured = shots[shots["player_rebound"]]
    defensive = secured[~secured["offensive_rebound"]].dropna(subset=["nearest_attacker_at_rebound_m"])
    offensive = secured[secured["offensive_rebound"]].dropna(subset=["nearest_defender_at_rebound_m"])
    free = defensive.assign(free=(defensive["nearest_attacker_at_rebound_m"] > UNCONTESTED_M).astype(float))

    attackers = players[players["offense"]].merge(shots[["shot_id", "shooter_id"]], on="shot_id")
    closed = attackers["release_rim_m"] - attackers["rim_rim_m"]
    in_range = attackers[(attackers["release_rim_m"] >= NEAR_RIM_M) & (attackers["release_rim_m"] < 2 * NEAR_RIM_M)]
    in_range = in_range[in_range["player_id"] != in_range["shooter_id"]]
    lengths = pd.cut(free["rebound_rim_m"], [-np.inf, 1.5, 3.0, 5.0, np.inf], labels=["under 1.5 m", "1.5-3 m", "3-5 m", "over 5 m"])
    return {
        "id": "uncontested",
        "by_shot_class": [
            {"label": name, "share": float(group["free"].mean()), "shots": int(len(group))}
            for name, group in ((name, free[free["shot_class"] == name]) for name in SHOT_CLASSES)
        ] if "shot_class" in free else [],
        "by_rebound_length": [
            {"label": str(label), "share": float(group["free"].mean()), "shots": int(len(group))}
            for label, group in free.groupby(lengths, observed=True)
        ],
        # Short (under 3 m) against long rebounds, within each shot type: on
        # twos the crashers all go under the rim, so a long ball finds nobody.
        "by_shot_class_and_length": [
            {"shot_class": name, "length": length, "share": float(group["free"].mean()), "shots": int(len(group))}
            for name in SHOT_CLASSES if "shot_class" in free
            for length, group in (
                ("short", free[(free["shot_class"] == name) & (free["rebound_rim_m"] < 3.0)]),
                ("long", free[(free["shot_class"] == name) & (free["rebound_rim_m"] >= 3.0)]),
            )
        ],
        "radius_m": UNCONTESTED_M,
        "uncontested_defensive_share": float(free["free"].mean()),
        "uncontested_defensive_ci": _cluster_bootstrap(free, lambda s: s["free"].mean()),
        "uncontested_offensive_share": float((offensive["nearest_defender_at_rebound_m"] > UNCONTESTED_M).mean()),
        "defensive_rebounds": int(len(defensive)),
        "offensive_rebounds": int(len(offensive)),
        "attackers_closing_under_half_metre": float((closed < 0.5).mean()),
        "attackers_closing_over_one_metre": float((closed > 1.0).mean()),
        "in_range_band_m": (NEAR_RIM_M, 2 * NEAR_RIM_M),
        "in_range_attackers_per_miss": float(len(in_range) / len(shots)),
        "in_range_reached_zone": float((in_range["rim_rim_m"] < NEAR_RIM_M).mean()),
    }


# Hot zone of a miss: the smallest set of 0.5 m cells holding this share of
# the rebounds of the same shot type and side, taken from the other games.
HOT_ZONE_SHARE = 0.75
HOT_ZONE_CELL_M = 0.5
HOT_ZONE_BANDWIDTH_M = 0.8
SIDE_SPLIT_FT = 8.0


def _hot_zone_cells(points: np.ndarray, hoop_m: np.ndarray, share: float = HOT_ZONE_SHARE) -> np.ndarray:
    """Cells, around the rim, that hold `share` of a kernel density of rebound spots."""
    xs = np.arange(hoop_m[0] - 7.0, hoop_m[0] + 7.0 + 1e-9, HOT_ZONE_CELL_M)
    ys = np.arange(-7.0, 7.0 + 1e-9, HOT_ZONE_CELL_M)
    grid = np.array([(x, y) for x in xs for y in ys])
    if len(points) == 0:
        return grid[:0]
    squared = ((grid[:, None, :] - points[None, :, :]) ** 2).sum(-1)
    density = np.exp(-squared / (2 * HOT_ZONE_BANDWIDTH_M ** 2)).sum(1)
    order = np.argsort(-density)
    cumulative = np.cumsum(density[order]) / density.sum()
    return grid[order[: int(np.searchsorted(cumulative, share)) + 1]]


def _in_cells(points: np.ndarray, cells: np.ndarray) -> np.ndarray:
    if len(points) == 0 or len(cells) == 0:
        return np.zeros(len(points), dtype=bool)
    half = HOT_ZONE_CELL_M / 2
    return ((np.abs(points[:, None, 0] - cells[None, :, 0]) <= half) & (np.abs(points[:, None, 1] - cells[None, :, 1]) <= half)).any(1)


def _held_out_auc(x: np.ndarray, y: np.ndarray, controls: np.ndarray, games: np.ndarray) -> float:
    """AUC of a one-variable logistic model, each game scored by a fit without it."""
    score = np.zeros(len(y))
    for game in np.unique(games):
        train, test = games != game, games == game
        design = np.column_stack([np.ones(train.sum()), x[train], controls[train]])
        beta = np.zeros(design.shape[1])
        for _ in range(50):
            p = 1 / (1 + np.exp(-design @ beta))
            beta += np.linalg.solve(design.T @ (design * (p * (1 - p))[:, None]) + 1e-4 * np.eye(len(beta)), design.T @ (y[train] - p))
        score[test] = np.column_stack([np.ones(test.sum()), x[test], controls[test]]) @ beta
    ranks = pd.Series(score).rank().to_numpy()
    positive = y == 1
    return float((ranks[positive].sum() - positive.sum() * (positive.sum() + 1) / 2) / (positive.sum() * (~positive).sum()))


def _hot_zone_counts(shots: pd.DataFrame, players: pd.DataFrame) -> pd.DataFrame:
    """Attackers and defenders in each miss's hot zone when the ball reaches the rim.

    The hot zone is built from the rebounds of the same shot type and side in
    the other games only, so a miss never shapes its own zone.
    """
    frame = shots.dropna(subset=["shot_class"]).set_index("shot_id")
    hoop = HOOP_FT * FT_TO_M
    side = np.select([frame["shot_y_ft"] < -SIDE_SPLIT_FT, frame["shot_y_ft"] > SIDE_SPLIT_FT], ["left", "right"], "centre")
    frame = frame.assign(side=side, rx=frame["rebound_x_ft"] * FT_TO_M, ry=frame["rebound_y_ft"] * FT_TO_M)
    by_shot = {shot_id: court for shot_id, court in players.groupby("shot_id")}
    zones: dict[tuple, np.ndarray] = {}
    rows = {}
    for shot_id, shot in frame.iterrows():
        court = by_shot.get(shot_id)
        if court is None:
            continue
        key = (shot["game_id"], shot["shot_class"], shot["side"])
        if key not in zones:
            reference = frame[(frame["game_id"] != shot["game_id"]) & (frame["shot_class"] == shot["shot_class"]) & (frame["side"] == shot["side"])]
            zones[key] = _hot_zone_cells(reference[["rx", "ry"]].dropna().to_numpy(), hoop)
        offence = court["offense"].astype(bool).to_numpy()
        inside = _in_cells(court[["rim_x_m", "rim_y_m"]].to_numpy(dtype=float), zones[key])
        rows[shot_id] = (int((inside & offence).sum()), int((inside & ~offence).sum()))
    return pd.DataFrame.from_dict(rows, orient="index", columns=["hot_attackers", "hot_defenders"])


def finding_crash_splits(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """How the five attackers split between the rebound, the back line and in between.

    Crashers are attackers within the crash radius of the rim when the ball
    arrives, shooter included; back is beyond the top of the arc; the rest are
    in between. For each split: the offensive-rebound rate, the rival's
    transition points per defensive rebound a defender secured, and the bodies
    of each side in the hot zone.
    """
    frame = shots.set_index("shot_id").join(_hot_zone_counts(shots, players)).reset_index()
    frame = frame.assign(crash=frame["crashers"].clip(lower=1, upper=3), back=frame["attackers_back"].clip(upper=2))
    transition = _after_defensive_rebound(frame).groupby(["crash", "back"])["quick_points"].agg(["mean", "size"])
    rows = []
    for (crash, back), group in frame.groupby(["crash", "back"]):
        cost = transition.loc[(crash, back)] if (crash, back) in transition.index else None
        rows.append({
            "crashers": {1: "0-1", 2: "2", 3: "3+"}[int(crash)],
            "back": {0: "0", 1: "1", 2: "2+"}[int(back)],
            "in_between": float((5 - group["crashers"].clip(upper=5) - group["attackers_back"]).clip(lower=0).mean()),
            "offensive_rebound_rate": float(group["offensive_rebound"].mean()),
            "transition_points": float(cost["mean"]) if cost is not None else None,
            "defensive_rebounds": int(cost["size"]) if cost is not None else 0,
            "hot_attackers": float(group["hot_attackers"].mean()),
            "hot_defenders": float(group["hot_defenders"].mean()),
            "shots": int(len(group)),
        })
    cover = frame.assign(cover=np.where(frame["attackers_back"] >= 1, "1+", "0"))
    cover_transition = _after_defensive_rebound(cover).groupby(["crash", "cover"])["quick_points"].agg(["mean", "size"])
    by_cover = []
    for (crash, back), group in cover.groupby(["crash", "cover"]):
        cost = cover_transition.loc[(crash, back)] if (crash, back) in cover_transition.index else None
        by_cover.append({
            "crashers": {1: "0-1", 2: "2", 3: "3+"}[int(crash)],
            "back": back,
            "offensive_rebound_rate": float(group["offensive_rebound"].mean()),
            "transition_points": float(cost["mean"]) if cost is not None else None,
            "defensive_rebounds": int(cost["size"]) if cost is not None else 0,
            "shots": int(len(group)),
        })
    return {
        "id": "crash_splits",
        "by_cover": by_cover,
        "crash_radius_m": CRASH_RADIUS_M,
        "back_depth_m": BACK_DEPTH_M,
        "hot_attackers_mean": float(frame["hot_attackers"].mean()),
        "hot_defenders_mean": float(frame["hot_defenders"].mean()),
        "outnumbered_share": float((frame["hot_attackers"] < frame["hot_defenders"]).mean()),
        "outnumbering_shots": int((frame["hot_attackers"] > frame["hot_defenders"]).sum()),
        "splits": rows,
    }


def finding_zone_options(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """Four ways to count bodies near the rebound, compared on the same misses.

    Provisional: it decides which measure the evidence screen leads with.
    Every count is taken when the ball reaches the rim. Each measure reports
    the offensive-rebound rate by level, the odds ratio per extra body with
    shot type held fixed, and a leave-one-game-out AUC.
    """
    frame = shots.dropna(subset=["shot_class"]).set_index("shot_id").join(_hot_zone_counts(shots, players))
    frame["hot_net"] = frame["hot_attackers"] - frame["hot_defenders"]
    frame = frame.dropna(subset=["hot_attackers"])
    y = frame["offensive_rebound"].to_numpy(dtype=float)
    controls = np.column_stack([(frame["shot_class"] == name).to_numpy(dtype=float) for name in SHOT_CLASSES[1:]])
    games = frame["game_id"].to_numpy()

    def measure(key: str, column: str, title: str, definition: str, low: int, high: int) -> dict:
        x = frame[column].to_numpy(dtype=float)
        level = frame[column].clip(lower=low, upper=high).astype(int)
        rows = []
        for value, group in frame.groupby(level)["offensive_rebound"]:
            label = f"{value:+d}" if low < 0 and value != 0 else str(value)
            if value == high:
                label += "+" if low >= 0 else " or more"
            if low < 0 and value == low:
                label = f"{value} or fewer"
            rows.append({"label": label, "rate": float(group.mean()), "shots": int(len(group))})
        return {
            "id": key,
            "title": title,
            "definition": definition,
            "rates": rows,
            "odds_ratio": float(np.exp(_logistic_slope(x, y, controls))),
            "risk_ratio": float(np.exp(_log_rate_slope(x, y, controls))),
            "risk_ratio_ci": tuple(float(np.exp(v)) for v in _cluster_bootstrap(
                frame, lambda s: _log_rate_slope(s[column].to_numpy(dtype=float), s["offensive_rebound"].to_numpy(dtype=float),
                                                 np.column_stack([(s["shot_class"] == n).to_numpy(dtype=float) for n in SHOT_CLASSES[1:]])))),
            "held_out_auc": _held_out_auc(x, y, controls, games),
        }

    def joint(sample: pd.DataFrame) -> np.ndarray:
        # Hot-zone balance and attackers inside their defender in one model,
        # shot type held fixed: each term is a risk ratio net of the other.
        x = np.column_stack([sample["hot_net"].to_numpy(dtype=float), sample["attackers_owning_inside"].to_numpy(dtype=float)])
        shot = np.column_stack([(sample["shot_class"] == name).to_numpy(dtype=float) for name in SHOT_CLASSES[1:]])
        return _log_rate_coefficients(np.column_stack([x, shot]), sample["offensive_rebound"].to_numpy(dtype=float))[:2]

    net_beta, inside_beta = joint(frame)
    both_low, both_high = _cluster_bootstrap(frame, lambda s: float(joint(s).sum()))
    return {
        "id": "zone_options",
        "hot_zone_share": HOT_ZONE_SHARE,
        "joint": {
            "hot_net_risk_ratio": float(np.exp(net_beta)),
            "inside_risk_ratio": float(np.exp(inside_beta)),
            "both_risk_ratio": float(np.exp(net_beta + inside_beta)),
            "both_risk_ratio_ci": (float(np.exp(both_low)), float(np.exp(both_high))),
        },
        "shots": int(len(frame)),
        "baseline_auc": _held_out_auc(np.zeros(len(y)), y, controls, games),
        "measures": [
            measure("inside", "attackers_owning_inside", "Attackers inside their own defender",
                    f"Nearer the rim than the defender guarding them by {INSIDE_MARGIN_M} m, within 3.5 m of it", 0, 2),
            measure("circle", "helpers_in_zone", "Teammates of the shooter in the shot-type circle",
                    "Within 2 m of the rim on close shots, 3 m otherwise; the shooter is not counted", 0, 3),
            measure("hot", "hot_attackers", "Attackers in the hot zone",
                    f"The area where {round(100 * HOT_ZONE_SHARE)}% of rebounds of that shot type and side land, from the other games", 0, 3),
            measure("hot_net", "hot_net", "Attackers minus defenders in the hot zone",
                    "Same hot zone; positive means the attack outnumbers the defense there", -3, 1),
        ],
    }


def _match_one_back_predictions(sample: pd.DataFrame, game_context: bool = False) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Observed outcome, fitted chance now and chance with the hot zone even and one back, per miss.

    A logistic model of the offensive rebound on attackers minus defenders in
    the hot zone (-3 to +1), attackers back (0 to 2) and shot type, fitted on
    `sample`, predicts each miss as it was and with the attack level with the
    defense in the hot zone and one attacker back.
    """
    balance = (sample["hot_attackers"] - sample["hot_defenders"]).clip(lower=-3, upper=1).to_numpy(dtype=float)
    back = sample["attackers_back"].clip(upper=2).to_numpy(dtype=float)
    shot = [(sample["shot_class"] == name).to_numpy(dtype=float) for name in SHOT_CLASSES[1:]]
    context = _game_context_columns(sample) if game_context else []
    design = np.column_stack([np.ones(len(sample)), balance, back, *shot, *context])
    y = sample["offensive_rebound"].to_numpy(dtype=float)
    beta = np.zeros(design.shape[1])
    for _ in range(60):
        p = 1.0 / (1.0 + np.exp(-design @ beta))
        step = np.linalg.solve(design.T @ (design * (p * (1 - p))[:, None]) + 1e-6 * np.eye(len(beta)), design.T @ (y - p))
        beta += step
        if np.abs(step).max() < 1e-9:
            break
    target = design.copy()
    target[:, 1], target[:, 2] = 0.0, 1.0
    return y, 1.0 / (1.0 + np.exp(-design @ beta)), 1.0 / (1.0 + np.exp(-target @ beta))


def _match_one_back_gain(sample: pd.DataFrame, game_context: bool = False) -> tuple[float, float]:
    """Offensive-rebound rate now and with every miss even in the hot zone and one back."""
    y, _, planned = _match_one_back_predictions(sample, game_context)
    return float(y.mean()), float(planned.mean())


# Where the headline gain comes from, by the hot zone as the ball reaches the rim.
MATCH_SPLIT_GROUPS = (
    ("outnumbered", "The attack is there but outnumbered"),
    ("nobody", "Nobody from the attack is there"),
    ("level", "The attack is already level or ahead"),
)


def _match_split_masks(sample: pd.DataFrame) -> dict[str, np.ndarray]:
    attackers = sample["hot_attackers"].to_numpy(dtype=float)
    balance = attackers - sample["hot_defenders"].to_numpy(dtype=float)
    return {
        "outnumbered": (attackers >= 1) & (balance < 0),
        "nobody": (attackers == 0) & (balance < 0),
        "level": balance >= 0,
    }


def _match_split_gain(sample: pd.DataFrame, group: str) -> float:
    """Extra offensive rebounds per miss of `sample` that come from one group of misses.

    The groups add up to the headline gain: each miss contributes the change in
    its modeled chance, and the fitted chances average to the observed rate.
    """
    _, now, planned = _match_one_back_predictions(sample)
    return float((planned - now)[_match_split_masks(sample)[group]].sum() / len(sample))


def finding_match_one_back(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """The headline: offensive rebounds and points a game when the attack matches
    the defense in the hot zone and keeps one player back.

    Uses the same hot zone as the evidence card on how rebounds are won. It is
    a controlled estimate from these games, not an experiment: plays where the
    attack is level may already favour it, which the shot-type and cover terms
    only partly absorb. Points use the net value of an offensive rebound.
    """
    frame = shots.set_index("shot_id").join(_hot_zone_counts(shots, players)).reset_index()
    frame = frame.dropna(subset=["shot_class", "hot_attackers"])
    misses = len(frame) / (2 * frame["game_id"].nunique())
    now, planned = _match_one_back_gain(frame)
    low, high = _cluster_bootstrap(frame, lambda s: np.subtract(*_match_one_back_gain(s)[::-1]))
    value = _value_points(shots)
    # Robustness: the same estimate with quarter and score state as controls.
    context_now, context_planned = _match_one_back_gain(frame.dropna(subset=["score_margin"]), game_context=True)
    return {
        "id": "match_one_back",
        "extra_offensive_rebounds_with_game_context": float((context_planned - context_now) * misses),
        "misses_per_team_game": float(misses),
        "offensive_rebound_rate_now": now,
        "offensive_rebounds_now_per_game": float(now * misses),
        "hot_attackers_mean": float(frame["hot_attackers"].mean()),
        "hot_defenders_mean": float(frame["hot_defenders"].mean()),
        "offensive_rebound_rate_target": planned,
        "extra_offensive_rebounds_per_game": float((planned - now) * misses),
        "extra_offensive_rebounds_ci": (float(low * misses), float(high * misses)),
        "value_points": value,
        "extra_points_per_game": float((planned - now) * misses * value),
        "split": [
            {
                "id": group,
                "label": label,
                "misses_per_team_game": float(_match_split_masks(frame)[group].sum() / (2 * frame["game_id"].nunique())),
                "extra_offensive_rebounds_per_game": float(_match_split_gain(frame, group) * misses),
                "extra_offensive_rebounds_ci": tuple(float(v * misses) for v in _cluster_bootstrap(frame, lambda s, g=group: _match_split_gain(s, g))),
            }
            for group, label in MATCH_SPLIT_GROUPS
        ],
    }

def finding_by_quarter(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """Offensive-rebound rate and hot-zone attackers by quarter, overtime on its own.

    `expected_rate` is what a model of the hot-zone balance and shot type alone,
    fitted on all misses, predicts for that quarter's misses: when it tracks the
    observed rate, the change is explained by how many bodies teams send.
    """
    frame = shots.set_index("shot_id").join(_hot_zone_counts(shots, players)).reset_index()
    frame = frame.dropna(subset=["shot_class", "hot_attackers"]).assign(quarter=lambda f: f["period"].clip(upper=5))
    y = frame["offensive_rebound"].to_numpy(dtype=float)
    balance = (frame["hot_attackers"] - frame["hot_defenders"]).to_numpy(dtype=float)
    shot = np.column_stack([(frame["shot_class"] == name).to_numpy(dtype=float) for name in SHOT_CLASSES[1:]])
    design = np.column_stack([np.ones(len(frame)), balance, shot])
    beta = np.zeros(design.shape[1])
    for _ in range(60):
        p = 1.0 / (1.0 + np.exp(-design @ beta))
        beta += np.linalg.solve(design.T @ (design * (p * (1 - p))[:, None]) + 1e-6 * np.eye(len(beta)), design.T @ (y - p))
    frame["expected"] = 1.0 / (1.0 + np.exp(-design @ beta))
    rows = [
        {
            "label": f"Q{quarter}" if quarter <= 4 else "OT",
            "offensive_rebound_rate": float(group["offensive_rebound"].mean()),
            "expected_rate": float(group["expected"].mean()),
            "hot_attackers_mean": float(group["hot_attackers"].mean()),
            "shots": int(len(group)),
        }
        for quarter, group in frame.groupby("quarter")
    ]

    def last_minus_first(sample: pd.DataFrame) -> float | None:
        first, last = sample[sample["quarter"] == 1], sample[sample["quarter"] == 4]
        if first.empty or last.empty:
            return None
        return float(last["offensive_rebound"].mean() - first["offensive_rebound"].mean())

    return {
        "id": "by_quarter",
        "rows": rows,
        "fourth_minus_first": last_minus_first(frame),
        "fourth_minus_first_ci": _cluster_bootstrap(frame, last_minus_first),
    }


STINT_BANDS = ((0, 2, "0-2"), (2, 4, "2-4"), (4, 6, "4-6"), (6, 8, "6-8"), (8, np.inf, "8+"))
MARGIN_BANDS = ((-np.inf, -8, "trail 8+"), (-7, -3, "trail 3-7"), (-2, 2, "within 2"), (3, 7, "lead 3-7"), (8, np.inf, "lead 8+"))


def finding_fatigue_and_score(shots: pd.DataFrame, players: pd.DataFrame) -> dict:
    """Do players crash less as a stint goes on, or more when the game is close?

    Crash = an attacker other than the shooter within the crash radius when the
    ball reaches the rim. `within_player_rate` removes each player's own average
    (and adds back the overall one), so a band full of guards does not look tired.
    The score uses the shooting team's lead when the chance started.
    """
    if "stint_min" not in players:
        return {"id": "fatigue_score", "stint": [], "margin": []}
    attackers = players[players["offense"]].merge(shots[["shot_id", "game_id", "shooter_id"]], on="shot_id")
    attackers = attackers[(attackers["player_id"] != attackers["shooter_id"]) & attackers["stint_min"].notna()]
    attackers = attackers.assign(crash=(attackers["rim_rim_m"] < CRASH_RADIUS_M).astype(float))
    overall = float(attackers["crash"].mean())
    attackers = attackers.assign(within=attackers["crash"] - attackers.groupby("player_id")["crash"].transform("mean") + overall)

    stint = []
    for low, high, label in STINT_BANDS:
        group = attackers[(attackers["stint_min"] >= low) & (attackers["stint_min"] < high)]
        stint.append({
            "label": label,
            "rate": float(group["crash"].mean()),
            "within_player_rate": float(group["within"].mean()),
            "attackers": int(len(group)),
            "players": int(group["player_id"].nunique()),
        })

    def within_slope(sample: pd.DataFrame) -> float:
        y = sample["crash"] - sample.groupby("player_id")["crash"].transform("mean")
        x = sample["stint_min"] - sample.groupby("player_id")["stint_min"].transform("mean")
        return float((x * y).sum() / (x * x).sum()) if (x * x).sum() > 0 else np.nan

    margin_frame = shots.dropna(subset=["score_margin"])
    margin = []
    for low, high, label in MARGIN_BANDS:
        group = margin_frame[(margin_frame["score_margin"] >= low) & (margin_frame["score_margin"] <= high)]
        margin.append({
            "label": label,
            "crashers": float(group["crashers"].mean()),
            "offensive_rebound_rate": float(group["offensive_rebound"].mean()),
            "shots": int(len(group)),
        })

    def closeness_slope(sample: pd.DataFrame) -> float:
        return _linear_slope(sample["score_margin"].abs().clip(upper=20).to_numpy(dtype=float), sample["crashers"].to_numpy(dtype=float))

    return {
        "id": "fatigue_score",
        "crash_radius_m": CRASH_RADIUS_M,
        "crash_rate": overall,
        "stint": stint,
        "within_pp_per_minute": float(100 * within_slope(attackers)),
        "within_pp_per_minute_ci": tuple(100 * v for v in _cluster_bootstrap(attackers, within_slope)),
        "margin": margin,
        "spots": _stint_by_spot(attackers),
        "crashers_per_point_of_margin": float(closeness_slope(margin_frame)),
        "crashers_per_point_of_margin_ci": _cluster_bootstrap(margin_frame, closeness_slope),
    }


def _stint_by_spot(attackers: pd.DataFrame) -> list[dict]:
    """Who plays long stints, by where they usually stand at the shot.

    The data has no positions, so players are split into thirds by their own
    average distance from the rim at release: inside, middle and outside.
    """
    per_player = attackers.groupby("player_id")["release_rim_m"].mean()
    if len(per_player) < 3:
        return []
    spot = pd.qcut(per_player, 3, labels=["inside", "middle", "outside"])
    frame = attackers.assign(spot=attackers["player_id"].map(spot).astype(str))
    long = frame["stint_min"] >= 8
    rows = []
    for label in ("inside", "middle", "outside"):
        group = frame[frame["spot"] == label]
        rows.append({
            "label": label,
            "players": int(group["player_id"].nunique()),
            "release_rim_m": float(group.groupby("player_id")["release_rim_m"].mean().mean()),
            "crash_rate": float(group["crash"].mean()),
            "share_of_chances": float(len(group) / len(frame)),
            "share_of_long_stints": float((group["stint_min"] >= 8).sum() / max(1, long.sum())),
        })
    return rows


SAFETY_BANDS = ((-np.inf, BACK_DEPTH_M, "inside the arc"), (BACK_DEPTH_M, 9.0, "6.75-9m"), (9.0, np.inf, "beyond 9m"))


def finding_safety_depth(shots: pd.DataFrame) -> dict:
    """The rival's transition after a defensive rebound, by how deep our deepest attacker is.

    Depth is measured along the court from the rim, when the ball reaches it.
    """
    if "deepest_attacker_m" not in shots:
        return {"id": "safety_depth", "rows": []}
    lost = _after_defensive_rebound(shots).dropna(subset=["deepest_attacker_m"])
    rows = []
    for low, high, label in SAFETY_BANDS:
        group = lost[(lost["deepest_attacker_m"] > low) & (lost["deepest_attacker_m"] <= high)]
        rows.append({
            "label": label,
            "transition_rate": float(group["quick_shot"].mean()),
            "transition_points": float(group["quick_points"].mean()),
            "defensive_rebounds": int(len(group)),
        })

    def deep_minus_shallow(sample: pd.DataFrame) -> float | None:
        d = _after_defensive_rebound(sample).dropna(subset=["deepest_attacker_m"])
        deep, shallow = d[d["deepest_attacker_m"] > 9.0], d[d["deepest_attacker_m"] <= BACK_DEPTH_M]
        if deep.empty or shallow.empty:
            return None
        return float(deep["quick_points"].mean() - shallow["quick_points"].mean())

    return {
        "id": "safety_depth",
        "rows": rows,
        "deep_minus_shallow": deep_minus_shallow(shots),
        "deep_minus_shallow_ci": _cluster_bootstrap(shots, deep_minus_shallow),
    }


def all_findings(
    shots: pd.DataFrame, players: pd.DataFrame, chances: pd.DataFrame | None = None, team_games: pd.DataFrame | None = None
) -> dict:
    importance = [
        finding_potential(shots),
        finding_helpers_in_zone(shots),
        finding_zone_presence(shots),
        finding_quick_strike(shots),
        finding_uncontested(shots, players),
        finding_zone_options(shots, players),
        finding_crash_splits(shots, players),
        finding_match_one_back(shots, players),
        finding_by_quarter(shots, players),
        finding_fatigue_and_score(shots, players),
        finding_safety_depth(shots),
    ]
    if chances is not None and team_games is not None:
        importance = [finding_frequency(chances, team_games), finding_second_chance(chances, shots), *importance]
    return {
        "importance": importance,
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
