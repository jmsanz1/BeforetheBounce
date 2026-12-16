"""Browser-native pre-shot and rebound animation payload for the web app."""

from __future__ import annotations

import numpy as np
import pandas as pd

from .contest import HOOP_X_M as CONTEST_HOOP_X_M, load_coefficients

HOOP_X_M = -41.75 * 0.3048
RIM_HEIGHT_M = 10.0 * 0.3048


def _tracking_transform(
    tracking: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
) -> float:
    """Match raw and normalized coordinates at release, never at rebound/end."""
    if tracking.empty:
        return 1.0
    release = pd.concat(
        [
            recommendations[["player_id", "x_current", "y_current"]],
            defender_positions[["player_id", "x_current", "y_current"]],
        ],
        ignore_index=True,
    ).set_index("player_id")
    # Full replay windows include the subsequent transition. The final frame
    # may belong to the opposite half, and must never choose the release camera.
    # Prefer the closest sampled frame to release; ties use the earlier frame.
    candidates = tracking.dropna(subset=["x_m", "y_m"]).copy()
    candidates["release_gap"] = (candidates["frame"] - candidates["shot_frame"]).abs()
    at_release = candidates.sort_values(["release_gap", "frame"]).groupby("player_id").head(1).set_index("player_id")
    common = release.index.intersection(at_release.index)
    if not len(common):
        return 1.0
    target = release.loc[common, ["x_current", "y_current"]].to_numpy(dtype=float)
    observed = at_release.loc[common, ["x_m", "y_m"]].to_numpy(dtype=float)
    direct = float(np.linalg.norm(observed - target, axis=1).mean())
    rotated = float(np.linalg.norm(-observed - target, axis=1).mean())
    return -1.0 if rotated < direct else 1.0


def observed_rim_arrival_s(tracking: pd.DataFrame, orientation: float) -> float | None:
    """Return the observed closest approach to the rim during initial flight."""
    required = {"frame", "shot_frame", "ball_x_m", "ball_y_m", "ball_z_m"}
    if tracking.empty or not required <= set(tracking.columns):
        return None
    shot_frame = int(tracking["shot_frame"].iloc[0])
    ball = tracking.drop_duplicates("frame").copy()
    ball = ball[
        ball["frame"].between(shot_frame, shot_frame + 45)
        & ball[["ball_x_m", "ball_y_m", "ball_z_m"]].notna().all(axis=1)
    ]
    if ball.empty:
        return None
    distance = np.sqrt(
        (orientation * ball["ball_x_m"] - HOOP_X_M) ** 2
        + (orientation * ball["ball_y_m"]) ** 2
        + (ball["ball_z_m"] - RIM_HEIGHT_M) ** 2
    )
    closest = distance.idxmin()
    if float(distance.loc[closest]) > 1.25:
        return None
    return round((int(ball.loc[closest, "frame"]) - shot_frame) / 25.0, 3)


def observed_defender_ends(tracking: pd.DataFrame, choice_set: pd.DataFrame, fallback_rim_s: float) -> dict[int, tuple[float, float]]:
    """Where each defender really was when the ball reached the rim, in the model's coordinates.

    The floor a plan's defense is held to in Real play: a defender never does
    less than they did (`landing.at_least_as_close`).
    """
    tracked = choice_set[choice_set["player_id"].notna()]
    if tracking.empty or tracked.empty:
        return {}
    release = pd.DataFrame({
        "player_id": tracked["player_id"].astype(int).to_numpy(),
        "x_current": tracked["x_m"].astype(float).to_numpy(),
        "y_current": tracked["y_m"].astype(float).to_numpy(),
    })
    orientation = _tracking_transform(tracking, release, release.iloc[:0])
    rim_s = observed_rim_arrival_s(tracking, orientation) or float(fallback_rim_s)
    shot_frame = int(tracking["shot_frame"].iloc[0])
    ends: dict[int, tuple[float, float]] = {}
    for player_id in tracked.loc[tracked["offense"] == 0, "player_id"].astype(int):
        track = tracking[(tracking["player_id"] == player_id) & tracking["x_m"].notna() & tracking["y_m"].notna()].sort_values("frame")
        if track.empty:
            continue
        times = (track["frame"].to_numpy(dtype=float) - shot_frame) / 25.0
        x = float(np.interp(rim_s, times, orientation * track["x_m"].to_numpy(dtype=float)))
        y = float(np.interp(rim_s, times, orientation * track["y_m"].to_numpy(dtype=float)))
        ends[player_id] = (x, y)
    return ends


def rebound_simulation_payload(
    tracking: pd.DataFrame,
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
    available_time_s: float,
) -> dict:
    """Return the compact, JSON-safe analysis payload used by every UI."""
    shooter = recommendations.loc[recommendations["shooter"]].iloc[0]
    shot_frame = int(tracking["shot_frame"].iloc[0]) if not tracking.empty else 0
    orientation = _tracking_transform(tracking, recommendations, defender_positions)
    rim_arrival = observed_rim_arrival_s(tracking, orientation)

    def player_track(player_id: int) -> list[list[float]]:
        if tracking.empty:
            return []
        player = tracking[tracking["player_id"] == player_id].sort_values("frame")
        return [
            [round((int(row.frame) - shot_frame) / 25.0, 3),
             round(orientation * float(row.x_m), 3), round(orientation * float(row.y_m), 3)]
            for row in player.itertuples()
        ]

    ball_track: list[list[float]] = []
    if not tracking.empty:
        ball = tracking.drop_duplicates("frame").sort_values("frame")
        ball = ball[ball["ball_x_m"].notna() & ball["ball_y_m"].notna()]
        ball_track = [
            [round((int(row.frame) - shot_frame) / 25.0, 3),
             round(orientation * float(row.ball_x_m), 3), round(orientation * float(row.ball_y_m), 3)]
            for row in ball.itertuples()
        ]

    return {
        "surface": [
            [round(float(row.x_m), 3), round(float(row.y_m), 3), float(row.mass),
             round(float(row.relative_probability), 4), bool(row.likely),
             round(float(getattr(row, "catch_s", 0.0)), 4)]
            for row in surface.itertuples()
        ],
        "attackers": [
            {
                "id": int(row.player_id), "name": str(row.player),
                "start": [float(row.x_current), float(row.y_current)],
                "end": [float(row.x_target), float(row.y_target)],
                "active": bool(row.active),
                "movementDelayS": float(getattr(row, "movement_delay_s", 0.0)),
                "friction": 0.0 if pd.isna(row.contact_cost_m) else float(row.contact_cost_m),
                "coverage": 0.0 if pd.isna(row.zone_coverage) else float(row.zone_coverage),
                "colour": str(row.colour), "track": player_track(int(row.player_id)),
            }
            for row in recommendations.itertuples()
        ],
        "defenders": [
            {
                "id": int(row.player_id), "name": str(row.player),
                "start": [float(row.x_current), float(row.y_current)],
                "end": [float(row.x_target), float(row.y_target)],
                "matchup": str(row.matchup),
                "role": str(row.role),
                "distance": float(row.distance_m),
                "track": player_track(int(row.player_id)),
            }
            for row in defender_positions.itertuples()
        ],
        "ballTrack": ball_track,
        "shotStart": [float(shooter["x_current"]), float(shooter["y_current"])],
        "flightTime": float(available_time_s),
        "observedRimTimeS": rim_arrival,
        "orientation": orientation,
        "contest": {
            **load_coefficients().to_payload(),
            # The browser scores landings off the grid too, so it needs the
            # shot distance to compute each spot's rim-to-catch time.
            "shotDistance": float(np.hypot(float(shooter["x_current"]) - CONTEST_HOOP_X_M, float(shooter["y_current"]))),
        },
    }
