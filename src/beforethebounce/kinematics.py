"""Release-time player kinematics: velocity at release and a momentum-aware reach.

Velocity is estimated from the tracking frames in the last
`VELOCITY_WINDOW_S` seconds up to and including the release frame, so it uses
nothing a coach could not see at release. Broadcast tracking is noisy, so the
estimate is a least-squares slope over the window rather than a two-frame
difference, and it is capped at a plausible sprint speed.
"""

from __future__ import annotations

from typing import Callable

import numpy as np
import pandas as pd

FPS = 25.0
VELOCITY_WINDOW_S = 0.32
MAX_SPEED_M_S = 5.4
ACCELERATION_M_S2 = 3.0
BRAKING_M_S2 = 6.0
REACTION_S = 0.12
# Measured onset lag of a defender behind their matchup, release to first
# acceleration, mean over matchups: docs/MODEL_REVIEW.md section 2.
DEFENDER_EXTRA_REACTION_S = 0.125


def _orientation(window: pd.DataFrame, release: pd.DataFrame) -> float:
    """+1 if raw tracking already uses the normalized frame, -1 if rotated."""
    at_release = window.loc[window.groupby("player_id")["frame"].idxmax()].set_index("player_id")
    common = release.index.intersection(at_release.index)
    if not len(common):
        return 1.0
    target = release.loc[common, ["x_m", "y_m"]].to_numpy(dtype=float)
    observed = at_release.loc[common, ["x_m", "y_m"]].to_numpy(dtype=float)
    direct = float(np.linalg.norm(observed - target, axis=1).mean())
    rotated = float(np.linalg.norm(-observed - target, axis=1).mean())
    return -1.0 if rotated < direct else 1.0


def release_velocities(
    choices: pd.DataFrame,
    tracking_for_game: Callable[[int], pd.DataFrame],
    window_s: float = VELOCITY_WINDOW_S,
) -> pd.DataFrame:
    """Per shot and player, the velocity in the normalized frame at release.

    Players without enough tracked frames in the window get zero velocity,
    which is the former at-rest assumption.
    """
    players = choices[choices["player_id"].notna()][["game_id", "shot_id", "frame", "player_id", "x_m", "y_m"]].copy()
    players["player_id"] = players["player_id"].astype(int)
    window_frames = int(round(window_s * FPS))
    rows: list[dict] = []
    for game_id, game_players in players.groupby("game_id"):
        tracking = tracking_for_game(int(game_id))
        if tracking is None or tracking.empty:
            continue
        tracking = tracking.dropna(subset=["x_m", "y_m"])
        by_shot = {frame: group for frame, group in tracking.groupby("shot_frame")}
        for (shot_id, shot_frame), release in game_players.groupby(["shot_id", "frame"]):
            shot_tracking = by_shot.get(int(shot_frame))
            if shot_tracking is None:
                continue
            window = shot_tracking[shot_tracking["frame"].between(int(shot_frame) - window_frames, int(shot_frame))]
            if window.empty:
                continue
            sign = _orientation(window, release.set_index("player_id"))
            for player_id, track in window.groupby("player_id"):
                if int(player_id) not in set(release["player_id"]) or len(track) < 3:
                    continue
                seconds = track["frame"].to_numpy(dtype=float) / FPS
                seconds = seconds - seconds.mean()
                denominator = float(np.dot(seconds, seconds))
                if denominator <= 0:
                    continue
                vx = sign * float(np.dot(seconds, track["x_m"].to_numpy(dtype=float))) / denominator
                vy = sign * float(np.dot(seconds, track["y_m"].to_numpy(dtype=float))) / denominator
                speed = float(np.hypot(vx, vy))
                if speed > MAX_SPEED_M_S:
                    vx, vy = vx * MAX_SPEED_M_S / speed, vy * MAX_SPEED_M_S / speed
                rows.append({"shot_id": shot_id, "player_id": int(player_id), "vx_m_s": vx, "vy_m_s": vy})
    return pd.DataFrame(rows, columns=["shot_id", "player_id", "vx_m_s", "vy_m_s"])


def with_release_velocities(choices: pd.DataFrame, velocities: pd.DataFrame) -> pd.DataFrame:
    """Attach velocity columns; team options and untracked players get zero."""
    out = choices.drop(columns=[c for c in ("vx_m_s", "vy_m_s") if c in choices.columns])
    keyed = velocities.assign(player_id=velocities["player_id"].astype(float))
    out = out.merge(keyed, on=["shot_id", "player_id"], how="left")
    out[["vx_m_s", "vy_m_s"]] = out[["vx_m_s", "vy_m_s"]].fillna(0.0)
    return out


def reach_m(
    time_s: float | np.ndarray,
    initial_speed_m_s: float | np.ndarray = 0.0,
    lateral_speed_m_s: float | np.ndarray = 0.0,
    reaction_s: float = REACTION_S,
    acceleration_m_s2: float = ACCELERATION_M_S2,
    max_speed_m_s: float = MAX_SPEED_M_S,
) -> np.ndarray:
    """Distance covered along a route in `time_s`, starting with momentum.

    `initial_speed_m_s` is the release velocity projected on the route (negative
    when moving away from it), `lateral_speed_m_s` the component across it.
    During the reaction time the player carries on at their release velocity.
    Then they brake, at `BRAKING_M_S2`, what does not help: the sideways
    component, which is the turning cost, or, running the wrong way, the whole
    velocity. Only then do they accelerate along the route to the speed cap.
    """
    time_s = np.asarray(time_s, dtype=float)
    v0 = np.clip(np.asarray(initial_speed_m_s, dtype=float), -max_speed_m_s, max_speed_m_s)
    lateral = np.abs(np.asarray(lateral_speed_m_s, dtype=float))
    coast = np.minimum(time_s, reaction_s)
    distance = v0 * coast
    remaining = np.maximum(0.0, time_s - coast)
    # Then the player brakes what does not help, at BRAKING_M_S2: a player stops
    # harder than they speed up. Running the wrong way they stop outright, along
    # and across together; running the right way they keep that speed while the
    # sideways part dies. At 3 m/s2 for everything a defender caught running the
    # other way at 2 m/s barely got back to where they were in a whole flight,
    # while the tracking shows them recovering more than a meter.
    backwards = v0 < 0.0
    stop_s = np.where(backwards, np.hypot(v0, lateral), lateral) / BRAKING_M_S2
    braking = np.minimum(remaining, stop_s)
    along_decel = np.where(backwards, -v0 / np.maximum(stop_s, 1e-12), 0.0)
    distance = distance + v0 * braking + 0.5 * along_decel * braking**2
    v0 = v0 + along_decel * braking
    remaining = remaining - braking
    to_cap = np.maximum(0.0, (max_speed_m_s - v0) / acceleration_m_s2)
    accelerating = np.minimum(remaining, to_cap)
    distance = distance + v0 * accelerating + 0.5 * acceleration_m_s2 * accelerating**2
    distance = distance + max_speed_m_s * np.maximum(0.0, remaining - to_cap)
    return np.maximum(distance, 0.0)


def route_components(velocity: np.ndarray, start: np.ndarray, end: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Split velocities into along-route and across-route components.

    Shapes: velocity and start (players, 2), end (players, zones, 2). Returns
    two (players, zones) arrays. A zero-length route has no direction, so its
    components are zero.
    """
    route = end - start[:, None, :]
    length = np.linalg.norm(route, axis=2, keepdims=True)
    unit = np.divide(route, length, out=np.zeros_like(route), where=length > 1e-9)
    along = np.einsum("pzk,pk->pz", unit, velocity)
    across_vector = velocity[:, None, :] - along[..., None] * unit
    across = np.linalg.norm(across_vector, axis=2)
    across = np.where(length[..., 0] > 1e-9, across, 0.0)
    return along, across


def time_to_cover_s(
    distance_m: float,
    initial_speed_m_s: float = 0.0,
    lateral_speed_m_s: float = 0.0,
    reaction_s: float = REACTION_S,
    horizon_s: float = 4.0,
) -> float:
    """Inverse of `reach_m`: seconds needed to cover `distance_m`, by bisection."""
    if distance_m <= 1e-9:
        return 0.0
    if float(reach_m(horizon_s, initial_speed_m_s, lateral_speed_m_s, reaction_s)) < distance_m:
        return horizon_s
    low, high = 0.0, horizon_s
    for _ in range(40):
        middle = 0.5 * (low + high)
        if float(reach_m(middle, initial_speed_m_s, lateral_speed_m_s, reaction_s)) >= distance_m:
            high = middle
        else:
            low = middle
    return high
