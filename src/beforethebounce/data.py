"""Load SkillCorner events and create leakage-safe rebound choice sets."""

from __future__ import annotations

import json
import os
import gzip
from bisect import bisect_left, bisect_right
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

FT_TO_M = 0.3048
HOOP_X_FT = -41.75
PLAYER_OPTIONS = 10
TEAM_OPTION_IDS = ("offensive_team_rebound", "defensive_team_rebound")
CONTEST_SCORE = {"open": 0.0, "light": 1.0, "average": 2.0, "plus": 3.0, "blocked": 4.0}


DATA_DIR_NAME = "data"
DATASET_DIR_NAME = "opendata-basketball"
DATASET_URL = "https://github.com/SkillCorner/opendata-basketball.git"


def default_data_root(project_root: Path | None = None) -> Path:
    """Return the data root: the environment override, else the in-repo clone.

    The competition dataset is never committed. `python run.py` clones it into
    `<project>/data/opendata-basketball`, which is ignored by Git, so a fresh
    checkout resolves to the same path without any machine-specific setup.
    """
    configured = os.environ.get("BEFORE_THE_BOUNCE_DATA")
    if configured:
        return Path(configured).expanduser().resolve()
    root = (project_root or Path.cwd()).resolve()
    return (root / DATA_DIR_NAME / DATASET_DIR_NAME / DATA_DIR_NAME).resolve()


def validate_data_root(data_root: str | Path) -> Path:
    root = Path(data_root).expanduser().resolve()
    if not (root / "matches.json").is_file() or not (root / "matches").is_dir():
        raise FileNotFoundError(
            f"SkillCorner basketball open data was not found in {root}. "
            "Run `python run.py` to clone it, or set BEFORE_THE_BOUNCE_DATA to a "
            f"path ending in {DATASET_DIR_NAME}/{DATA_DIR_NAME}."
        )
    return root


def load_pre_shot_tracking_windows(
    data_root: str | Path,
    game_id: int,
    shot_frames: tuple[int, ...],
    seconds_before: float = 3.2,
    seconds_after: float = 0.0,
    sample_every: int = 2,
) -> pd.DataFrame:
    """Load compact real tracking windows around every selected-game shot.

    The gzip file is scanned once per game and only frames required by the
    shot windows are retained. Sampling every other frame still gives a smooth
    12.5 fps animation while keeping the browser payload small.
    """
    root = validate_data_root(data_root)
    tracking_path = root / "matches" / str(game_id) / f"{game_id}_tracking_data.jsonl.gz"
    if not tracking_path.is_file():
        raise FileNotFoundError(f"Tracking data for game {game_id} was not found.")
    ordered_shots = tuple(sorted({int(frame) for frame in shot_frames}))
    if not ordered_shots:
        return pd.DataFrame()
    before_frames = int(round(seconds_before * 25))
    after_frames = int(round(seconds_after * 25))
    rows: list[dict] = []
    with gzip.open(tracking_path, "rt", encoding="utf-8") as handle:
        for line in handle:
            frame = json.loads(line)
            frame_index = int(frame["frameIdx"])
            if frame_index > ordered_shots[-1] + after_frames:
                break
            first_candidate = bisect_left(ordered_shots, frame_index - after_frames)
            last_candidate = bisect_right(ordered_shots, frame_index + before_frames)
            if first_candidate == last_candidate:
                continue
            if frame_index not in ordered_shots[first_candidate:last_candidate] and frame_index % sample_every:
                continue
            ball = frame.get("ball") or {}
            ball_xyz = ball.get("xyz") or [np.nan, np.nan, np.nan]
            for shot_frame in ordered_shots[first_candidate:last_candidate]:
                players = [*(frame.get("homePlayers") or []), *(frame.get("awayPlayers") or [])]
                for player in players:
                    xyz = player.get("xyz") or [np.nan, np.nan, 0.0]
                    rows.append(
                        {
                            "shot_frame": shot_frame,
                            "frame": frame_index,
                            "player_id": int(player["playerId"]),
                            "x_m": float(xyz[0]) * FT_TO_M,
                            "y_m": float(xyz[1]) * FT_TO_M,
                            "ball_x_m": float(ball_xyz[0]) * FT_TO_M,
                            "ball_y_m": float(ball_xyz[1]) * FT_TO_M,
                            "ball_z_m": float(ball_xyz[2]) * FT_TO_M,
                        }
                    )
    return pd.DataFrame(rows)


def _roster_map(game: dict) -> dict[int, dict]:
    players: dict[int, dict] = {}
    for side in ("homeTeam", "awayTeam"):
        team = game[side]
        for player in team["players"]:
            players[int(player["playerId"])] = {
                "player": f"{player['firstName']} {player['lastName']}".strip(),
                "team": team["teamName"],
                "side": "home" if side == "homeTeam" else "away",
            }
    return players


def is_offensive_rebound(rebound: dict, shot: dict) -> bool:
    """Who got the ball, from the rebounding team rather than the `defensive` flag.

    The flag is right on player rebounds and unreliable on team rebounds: 13 of
    the 655 cohort misses carry `defensive: false` although the ball went out
    to the defending team, which starts the next possession. `teamId` agrees
    with the possession change on every one of them.
    """
    if rebound.get("teamId") is None:
        return not bool(rebound["defensive"])
    return int(rebound["teamId"]) == int(shot["offTeamId"])


def _player_row(
    game_id: int,
    shot: dict,
    rebound: dict,
    chance: dict,
    player: dict,
    roster: dict[int, dict],
) -> dict:
    player_id = int(player["playerId"])
    location = player["shotLoc"]
    identity = roster.get(player_id, {})
    rebounder_id = rebound.get("rebounderId")
    rebound_location = rebound.get("location")
    won = bool(rebound.get("rebounded")) and rebounder_id is not None and int(rebounder_id) == player_id
    matchup_id = player.get("endMatchupId") or player.get("startMatchupId")
    return {
        "game_id": game_id,
        "shot_id": shot["id"],
        "chance_id": shot["chanceId"],
        "frame": int(shot["startFrame"]),
        "option_id": str(player_id),
        "player_id": player_id,
        "player": identity.get("player", str(player_id)),
        "team": identity.get("team", ""),
        "offense": float(bool(player["offense"])),
        "shooter": float(player_id == int(shot["shooterId"])),
        "team_offense_option": 0.0,
        "team_defense_option": 0.0,
        "matchup_id": int(matchup_id) if matchup_id is not None else np.nan,
        "x_m": float(location[0]) * FT_TO_M,
        "y_m": float(location[1]) * FT_TO_M,
        "shot_x_m": float(shot["location"][0]) * FT_TO_M,
        "shot_y_m": float(shot["location"][1]) * FT_TO_M,
        "shot_distance_m": float(shot["distance"]) * FT_TO_M,
        "three": float(bool(shot["three"])),
        "shot_clock": float(shot.get("shotClock") or 0.0),
        "contest_score": CONTEST_SCORE.get(shot.get("contestLevel"), 0.0),
        "region": shot.get("region") or "unknown",
        "shot_type": shot.get("complexShotType") or shot.get("shotType") or "unknown",
        "period": int(shot["period"]),
        "game_clock": float(shot["startGameClock"]),
        "quality_index": int(chance["qualityIndex"]),
        "won": float(won),
        "actual_rebounder": roster.get(int(rebounder_id), {}).get("player", "Rebote de equipo")
        if rebounder_id is not None
        else "Rebote de equipo",
        "actual_offensive_rebound": float(is_offensive_rebound(rebound, shot)),
        "rebound_time_s": (
            (int(rebound["frame"]) - int(shot["startFrame"])) / 25.0
            if rebound.get("frame") is not None
            else np.nan
        ),
        # Outcome-only coordinates. They are used to learn historical landing
        # distributions, never as predictors for their own shot.
        "rebound_x_m": float(rebound_location[0]) * FT_TO_M if rebound_location else np.nan,
        "rebound_y_m": float(rebound_location[1]) * FT_TO_M if rebound_location else np.nan,
    }


def _team_row(base: dict, offensive: bool, won: bool) -> dict:
    row = dict(base)
    option = TEAM_OPTION_IDS[0] if offensive else TEAM_OPTION_IDS[1]
    row.update(
        {
            "option_id": option,
            "player_id": np.nan,
            "player": "Offensive team rebound" if offensive else "Defensive team rebound",
            "team": "",
            "offense": 0.0,
            "shooter": 0.0,
            "team_offense_option": float(offensive),
            "team_defense_option": float(not offensive),
            "matchup_id": np.nan,
            "x_m": np.nan,
            "y_m": np.nan,
            "won": float(won),
            "distance_to_hoop_m": 0.0,
            "angle_to_hoop": 0.0,
            "shot_side_alignment": 0.0,
            "distance_rank": 0.0,
            "nearest_opponent_m": 0.0,
            "matchup_gap_m": 0.0,
            "inside_advantage_m": 0.0,
            "local_crowding": 0.0,
            "offense_shot_distance": 0.0,
            "offense_three": 0.0,
            "offense_shot_clock": 0.0,
            "offense_contest": 0.0,
        }
    )
    return row


def _add_geometry_to_rows(rows: list[dict]) -> list[dict]:
    """Fast feature calculation for one freshly parsed 10-player choice set."""
    positions = np.array([[row["x_m"], row["y_m"]] for row in rows], dtype=float)
    offense = np.array([row["offense"] for row in rows], dtype=float)
    ids = [row["player_id"] for row in rows]
    id_to_index = {player_id: index for index, player_id in enumerate(ids)}
    hoop = np.array([HOOP_X_FT * FT_TO_M, 0.0])
    distance_to_hoop = np.linalg.norm(positions - hoop, axis=1)
    angles = np.arctan2(positions[:, 1], positions[:, 0] - hoop[0])
    shot_angle = np.arctan2(rows[0]["shot_y_m"], rows[0]["shot_x_m"] - hoop[0])
    ranks = pd.Series(distance_to_hoop).rank(method="average", pct=True).to_numpy()
    for index, row in enumerate(rows):
        opponent_indices = np.flatnonzero(offense != offense[index])
        gaps = np.linalg.norm(positions[opponent_indices] - positions[index], axis=1)
        nearest_index = int(opponent_indices[int(np.argmin(gaps))])
        matchup_id = row["matchup_id"]
        matchup_index = id_to_index.get(int(matchup_id)) if pd.notna(matchup_id) else None
        if matchup_index is None or offense[matchup_index] == offense[index]:
            matchup_index = nearest_index
        matchup_gap = float(np.linalg.norm(positions[matchup_index] - positions[index]))
        row.update(
            {
                "distance_to_hoop_m": float(distance_to_hoop[index]),
                "angle_to_hoop": float(angles[index]),
                "shot_side_alignment": float(np.cos(angles[index] - shot_angle)),
                "distance_rank": float(ranks[index]),
                "nearest_opponent_m": float(gaps.min()),
                "matchup_gap_m": matchup_gap,
                "inside_advantage_m": float(distance_to_hoop[matchup_index] - distance_to_hoop[index]),
                "local_crowding": float(
                    ((np.linalg.norm(positions - positions[index], axis=1) < 1.5) & (np.arange(len(rows)) != index)).sum()
                ),
                "offense_shot_distance": row["offense"] * row["shot_distance_m"],
                "offense_three": row["offense"] * row["three"],
                "offense_shot_clock": row["offense"] * row["shot_clock"],
                "offense_contest": row["offense"] * row["contest_score"],
            }
        )
    return rows


def recompute_geometric_features(choice_set: pd.DataFrame) -> pd.DataFrame:
    """Recompute release-time geometry after an observed or counterfactual move."""
    out = choice_set.copy()
    players = out[out["player_id"].notna()].copy()
    if len(players) != PLAYER_OPTIONS:
        raise ValueError(f"Every shot must contain {PLAYER_OPTIONS} players; this one contains {len(players)}.")

    hoop_x = HOOP_X_FT * FT_TO_M
    players["distance_to_hoop_m"] = np.hypot(players["x_m"] - hoop_x, players["y_m"])
    players["angle_to_hoop"] = np.arctan2(players["y_m"], players["x_m"] - hoop_x)
    players["shot_side_alignment"] = np.cos(
        players["angle_to_hoop"]
        - np.arctan2(players["shot_y_m"], players["shot_x_m"] - hoop_x)
    )
    players["distance_rank"] = players["distance_to_hoop_m"].rank(method="average", pct=True)

    nearest: list[float] = []
    matchup_gap: list[float] = []
    inside_advantage: list[float] = []
    crowding: list[float] = []
    by_id = players.set_index("player_id", drop=False)
    for _, candidate in players.iterrows():
        opponents = players[players["offense"] != candidate["offense"]]
        distances = np.hypot(opponents["x_m"] - candidate["x_m"], opponents["y_m"] - candidate["y_m"])
        nearest.append(float(distances.min()))
        matchup = None
        if pd.notna(candidate["matchup_id"]) and int(candidate["matchup_id"]) in by_id.index:
            matchup = by_id.loc[int(candidate["matchup_id"])]
        if matchup is None:
            matchup = opponents.loc[distances.idxmin()]
        gap = float(np.hypot(matchup["x_m"] - candidate["x_m"], matchup["y_m"] - candidate["y_m"]))
        matchup_gap.append(gap)
        matchup_dist = float(np.hypot(matchup["x_m"] - hoop_x, matchup["y_m"]))
        inside_advantage.append(matchup_dist - float(candidate["distance_to_hoop_m"]))
        all_distances = np.hypot(players["x_m"] - candidate["x_m"], players["y_m"] - candidate["y_m"])
        crowding.append(float(((all_distances < 1.5) & (all_distances > 0)).sum()))

    players["nearest_opponent_m"] = nearest
    players["matchup_gap_m"] = matchup_gap
    players["inside_advantage_m"] = inside_advantage
    players["local_crowding"] = crowding

    feature_names = [
        "distance_to_hoop_m",
        "angle_to_hoop",
        "shot_side_alignment",
        "distance_rank",
        "nearest_opponent_m",
        "matchup_gap_m",
        "inside_advantage_m",
        "local_crowding",
    ]
    out = out.drop(columns=[c for c in feature_names if c in out.columns])
    out = out.merge(players[["option_id", *feature_names]], on="option_id", how="left")
    out[feature_names] = out[feature_names].fillna(0.0)
    # Shot context is constant within a choice set and would cancel in a
    # conditional softmax. Interacting it with offense lets context alter the
    # attack-vs-defence balance while preserving one coherent distribution.
    out["offense_shot_distance"] = out["offense"] * out["shot_distance_m"]
    out["offense_three"] = out["offense"] * out["three"]
    out["offense_shot_clock"] = out["offense"] * out["shot_clock"]
    out["offense_contest"] = out["offense"] * out["contest_score"]
    return out


def build_choice_dataset(data_root: str | Path, min_quality: int = 3) -> pd.DataFrame:
    """Build one coherent rebound choice set for every eligible missed field goal."""
    root = validate_data_root(data_root)
    rows: list[dict] = []
    for game_dir in sorted((root / "matches").iterdir()):
        if not game_dir.is_dir() or not game_dir.name.isdigit():
            continue
        game_id = int(game_dir.name)
        game_path = game_dir / f"{game_id}_game_data.json"
        events_path = game_dir / f"{game_id}_dynamic_events.json"
        if not game_path.is_file() or not events_path.is_file():
            continue
        with game_path.open(encoding="utf-8") as handle:
            game = json.load(handle)
        with events_path.open(encoding="utf-8") as handle:
            events = json.load(handle)

        roster = _roster_map(game)
        rebounds = {r["shotId"]: r for r in events["rebounds"] if r.get("fgReb")}
        chances = {c["id"]: c for c in events["chances"]}
        chance_players: dict[str, list[dict]] = defaultdict(list)
        for player in events["chance_players"]:
            chance_players[player["chanceId"]].append(player)

        for shot in events["shots"]:
            rebound = rebounds.get(shot["id"])
            chance = chances.get(shot["chanceId"])
            players = chance_players.get(shot["chanceId"], [])
            eligible = (
                not bool(shot["outcome"])
                and not bool(shot["fouled"])
                and rebound is not None
                and chance is not None
                and int(chance["qualityIndex"]) >= min_quality
                and len(players) == PLAYER_OPTIONS
                and all(player.get("shotLoc") is not None for player in players)
                and shot.get("location") is not None
                and shot.get("distance") is not None
            )
            if not eligible:
                continue
            candidate_rows = [_player_row(game_id, shot, rebound, chance, player, roster) for player in players]
            if bool(rebound.get("rebounded")) and not any(row["won"] for row in candidate_rows):
                continue
            candidate_rows = _add_geometry_to_rows(candidate_rows)
            base = candidate_rows[0]
            is_team = not bool(rebound.get("rebounded"))
            offensive = is_offensive_rebound(rebound, shot)
            candidate_rows.append(_team_row(base, offensive=True, won=is_team and offensive))
            candidate_rows.append(_team_row(base, offensive=False, won=is_team and not offensive))
            if sum(row["won"] for row in candidate_rows) != 1:
                continue
            rows.extend(candidate_rows)

    if not rows:
        raise ValueError("No eligible rebound opportunities were found in the dataset.")
    result = pd.DataFrame(rows)
    return result.sort_values(["game_id", "shot_id", "option_id"]).reset_index(drop=True)


def build_shot_outcomes(data_root: str | Path) -> pd.DataFrame:
    """Return leakage-safe shot-result rows for local make-probability estimates."""
    root = validate_data_root(data_root)
    rows: list[dict] = []
    for game_dir in sorted((root / "matches").iterdir()):
        if not game_dir.is_dir() or not game_dir.name.isdigit():
            continue
        game_id = int(game_dir.name)
        events_path = game_dir / f"{game_id}_dynamic_events.json"
        if not events_path.is_file():
            continue
        with events_path.open(encoding="utf-8") as handle:
            events = json.load(handle)
        for shot in events["shots"]:
            location = shot.get("location")
            if bool(shot.get("fouled")) or not location or shot.get("distance") is None:
                continue
            rows.append(
                {
                    "game_id": game_id,
                    "shot_id": str(shot["id"]),
                    "x_m": float(location[0]) * FT_TO_M,
                    "y_m": float(location[1]) * FT_TO_M,
                    "distance_m": float(shot["distance"]) * FT_TO_M,
                    "three": bool(shot.get("three")),
                    "shot_type": shot.get("complexShotType") or shot.get("shotType") or "unknown",
                    "contest_score": CONTEST_SCORE.get(shot.get("contestLevel"), 0.0),
                    "made": bool(shot.get("outcome")),
                }
            )
    if not rows:
        raise ValueError("No se encontraron tiros para estimar la probabilidad de acierto.")
    return pd.DataFrame(rows)


def build_chance_points(data_root: str | Path) -> pd.DataFrame:
    """Build observed points per chance, including second-chance possessions."""
    root = validate_data_root(data_root)
    rows: list[dict] = []
    for game_dir in sorted((root / "matches").iterdir()):
        if not game_dir.is_dir() or not game_dir.name.isdigit():
            continue
        game_id = int(game_dir.name)
        events_path = game_dir / f"{game_id}_dynamic_events.json"
        if not events_path.is_file():
            continue
        with events_path.open(encoding="utf-8") as handle:
            events = json.load(handle)
        points: dict[str, int] = {str(chance["id"]): 0 for chance in events["chances"]}
        for shot in events["shots"]:
            if bool(shot.get("outcome")):
                points[str(shot["chanceId"])] = points.get(str(shot["chanceId"]), 0) + (3 if bool(shot.get("three")) else 2)
        for free_throw in events["free_throws"]:
            if bool(free_throw.get("outcome")):
                chance_id = str(free_throw["chanceId"])
                points[chance_id] = points.get(chance_id, 0) + 1
        for chance in events["chances"]:
            chance_id = str(chance["id"])
            rows.append(
                {
                    "game_id": game_id,
                    "chance_id": chance_id,
                    "start_type": str(chance.get("startType") or ""),
                    "points": int(points.get(chance_id, 0)),
                }
            )
    if not rows:
        raise ValueError("No se encontraron posesiones para estimar el valor de la segunda oportunidad.")
    return pd.DataFrame(rows)


def shot_catalog(choices: pd.DataFrame) -> pd.DataFrame:
    """Return one human-readable row per choice set for UI selection."""
    rows = choices[choices["shooter"] == 1].copy()
    rows["clock"] = rows["game_clock"].map(lambda value: f"{int(value // 60):02d}:{int(value % 60):02d}")
    rows["label"] = rows.apply(
        lambda row: (
            f"C{row['period']} {row['clock']} · {row['player']} · "
            f"{row['region']} ({row['shot_distance_m']:.1f} m) → {row['actual_rebounder']}"
        ),
        axis=1,
    )
    return rows[
        [
            "game_id",
            "shot_id",
            "label",
            "player",
            "region",
            "shot_type",
            "three",
            "shot_distance_m",
            "actual_rebounder",
            "actual_offensive_rebound",
        ]
    ].reset_index(drop=True)
