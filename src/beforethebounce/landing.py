"""Shot-conditioned landing surfaces and defender-aware attacker assignments."""

from __future__ import annotations

from itertools import combinations, permutations

import numpy as np
import pandas as pd

from .contest import with_catch_time
from .kinematics import (
    DEFENDER_EXTRA_REACTION_S,
    REACTION_S,
    reach_m,
    route_components,
    time_to_cover_s,
)

PLAYER_COLOURS = ["#D1495B", "#00798C", "#6A4C93", "#2A9D8F", "#E76F51"]
# Role labels are shown in the assignment table, so they are named constants
# rather than repeated literals and are kept in the interface language.
ROLE_REBOUND = "Attack the rebound"
ROLE_TRANSITION = "Cover transition"
ROLE_BALANCE = "Hold balance"
DEFENDER_ROLE_CLOSE_OUT = "Follow and close out"
DEFENDER_ROLE_FOLLOW = "Follow matchup"
DEFENDER_ROLE_HOLD_MATCHUP = "Hold matchup"
DEFENDER_ROLE_HOLD_POSITION = "Hold position"
DEFENDER_ROLE_TURNS_TO_REBOUND = "Turns to rebound"
HOOP_X_M = -41.75 * 0.3048
# Restricted area, used only to describe where a defender can deny entry.
PAINT_FRONT_X_M = -8.525
PAINT_HALF_WIDTH_M = 2.45
FLIGHT_TIME_INTERCEPT_S = 0.7977
FLIGHT_TIME_PER_METRE_S = 0.0828
# The shooter lands from the shot before moving, so by the time the ball reaches
# the rim they have taken a step or two: on 142 tracked missed threes they had
# moved a median 1.2 m (80th percentile 1.8 m), 0.7 m from the corner, and none
# was within 4 m of the rim. Whatever their role, they move at most this far.
SHOOTER_STEP_M = 2.0
# Only a shot from the top, at least this far out, leaves the shooter facing the
# play with the floor behind them: 43% of those shooters were already heading
# back, against 20% on the wings and 10% in the corners.
SHOOTER_BACK_MIN_M = 5.0


def shooter_can_get_back(region: str, distance_m: float) -> bool:
    """Whether the shooter is a candidate to get back: a shot from the top, not a wing or a corner."""
    return str(region).startswith("middle") and float(distance_m) >= SHOOTER_BACK_MIN_M


def estimated_rim_arrival_s(shot_distance_m: float) -> float:
    """Release-time flight estimate fitted from 485 valid local ball tracks."""
    return float(np.clip(
        FLIGHT_TIME_INTERCEPT_S + FLIGHT_TIME_PER_METRE_S * float(shot_distance_m),
        0.80,
        1.55,
    ))


def estimate_landing_surface(
    choices: pd.DataFrame,
    shot_id: str,
    bandwidth_m: float = 0.72,
    grid_step_m: float = 0.28,
) -> tuple[pd.DataFrame, int, float]:
    """Estimate where a miss will be recovered from similar historical shots.

    Rebounder location is an explicit proxy for ball landing location. The
    selected shot is excluded so its outcome cannot leak into its own map.
    """
    shots = choices[choices["shooter"] == 1].copy()
    target = shots.loc[shots["shot_id"] == shot_id].iloc[0]
    reference = shots[
        (shots["shot_id"] != shot_id)
        & shots["rebound_x_m"].notna()
        & shots["rebound_y_m"].notna()
    ].copy()
    origin_gap = np.hypot(
        reference["shot_x_m"] - target["shot_x_m"],
        reference["shot_y_m"] - target["shot_y_m"],
    )
    weights = np.exp(-0.5 * (origin_gap / 3.2) ** 2)
    weights *= np.where(reference["three"] == target["three"], 1.6, 0.75)
    weights *= np.where(reference["shot_type"] == target["shot_type"], 1.45, 1.0)
    weights *= np.where(reference["region"] == target["region"], 1.35, 1.0)
    keep = weights > 0.015
    reference = reference.loc[keep]
    weights = weights.loc[keep].to_numpy(dtype=float)
    if len(reference) < 20:
        reference = shots[(shots["shot_id"] != shot_id) & shots["rebound_x_m"].notna()].copy()
        weights = np.ones(len(reference), dtype=float)

    xs = np.arange(-14.15, -5.6 + grid_step_m, grid_step_m)
    ys = np.arange(-6.7, 6.7 + grid_step_m, grid_step_m)
    grid_x, grid_y = np.meshgrid(xs, ys)
    density = np.zeros_like(grid_x, dtype=float)
    for weight, (_, row) in zip(weights, reference.iterrows()):
        squared = (grid_x - row["rebound_x_m"]) ** 2 + (grid_y - row["rebound_y_m"]) ** 2
        density += weight * np.exp(-0.5 * squared / bandwidth_m**2)
    density /= max(float(density.sum()), 1e-12)
    surface = pd.DataFrame(
        {
            "x_m": grid_x.ravel(),
            "y_m": grid_y.ravel(),
            "mass": density.ravel(),
        }
    )
    surface["relative_probability"] = surface["mass"] / max(float(surface["mass"].max()), 1e-12)
    ordered = surface.sort_values("mass", ascending=False)
    cumulative = ordered["mass"].cumsum()
    threshold_80 = float(ordered.loc[cumulative <= 0.80, "mass"].min())
    surface["likely"] = surface["mass"] >= threshold_80
    effective_samples = int(round(weights.sum() ** 2 / max(float(np.dot(weights, weights)), 1e-12)))
    valid_time = reference["rebound_time_s"].between(0.5, 6.0) & reference["rebound_time_s"].notna()
    times = reference.loc[valid_time, "rebound_time_s"].to_numpy(dtype=float)
    time_weights = weights[valid_time.to_numpy()]
    if len(times):
        order = np.argsort(times)
        cumulative_time_weight = np.cumsum(time_weights[order]) / max(float(time_weights.sum()), 1e-12)
        # A conservative 25th percentile avoids granting every player the
        # unusually long window of a high or erratic bounce.
        available_time_s = float(times[order][np.searchsorted(cumulative_time_weight, 0.25)])
    else:
        available_time_s = 2.0
    surface = with_catch_time(surface, float(target["shot_distance_m"]))
    return surface, effective_samples, available_time_s


def estimate_landing_surface_at(
    choices: pd.DataFrame,
    shot_id: str,
    shot_x_m: float,
    shot_y_m: float,
    three: bool,
    shot_type: str,
    region: str,
    exclude_game_id: int | None = None,
    cell_size_m: float = 0.75,
    bandwidth_m: float = 0.72,
    grid_step_m: float = 0.28,
    max_origin_m: float | None = None,
    min_origin_shots: int = 20,
) -> tuple[pd.DataFrame, int, float, dict[str, float | int]]:
    """Estimate a landing surface for a draggable shot using a small origin cell.

    With `max_origin_m` (the Whiteboard), only misses shot within that distance
    count; when fewer than `min_origin_shots` are there, the radius grows just
    enough to take the nearest `min_origin_shots`.

    The exact pointer remains a free coordinate in the UI, while historical
    support and the landing map are evaluated at the center of a fixed cell.
    The selected game can be excluded to make the evidence genuinely
    out-of-game rather than merely leave-one-shot-out.
    """
    cell_x = round(float(shot_x_m) / cell_size_m) * cell_size_m
    cell_y = round(float(shot_y_m) / cell_size_m) * cell_size_m
    shots = choices[choices["shooter"] == 1].copy()
    reference = shots[
        (shots["shot_id"].astype(str) != str(shot_id))
        & shots["rebound_x_m"].notna()
        & shots["rebound_y_m"].notna()
    ].copy()
    if exclude_game_id is not None:
        reference = reference[reference["game_id"].astype(int) != int(exclude_game_id)]
    origin_gap = np.hypot(reference["shot_x_m"] - cell_x, reference["shot_y_m"] - cell_y)
    weights = np.exp(-0.5 * (origin_gap / 2.55) ** 2)
    weights *= np.where(reference["three"].astype(bool) == bool(three), 1.65, 0.62)
    weights *= np.where(reference["shot_type"].astype(str) == str(shot_type), 1.35, 1.0)
    weights *= np.where(reference["region"].astype(str) == str(region), 1.18, 1.0)
    nearby_count = int((origin_gap <= 1.50).sum())
    keep = weights > 0.02
    radius_m = None
    if max_origin_m is not None:
        nearest = np.sort(origin_gap.to_numpy(dtype=float))
        radius_m = float(max_origin_m)
        if len(nearest) and (nearest <= radius_m).sum() < min_origin_shots:
            radius_m = float(nearest[min(min_origin_shots, len(nearest)) - 1])
        keep = origin_gap <= radius_m
    reference = reference.loc[keep]
    weights = weights.loc[keep].to_numpy(dtype=float)
    if len(reference) < 20 and max_origin_m is None:
        reference = shots[
            (shots["shot_id"].astype(str) != str(shot_id))
            & shots["rebound_x_m"].notna()
            & shots["rebound_y_m"].notna()
        ].copy()
        if exclude_game_id is not None:
            reference = reference[reference["game_id"].astype(int) != int(exclude_game_id)]
        weights = np.ones(len(reference), dtype=float)

    xs = np.arange(-14.15, -5.6 + grid_step_m, grid_step_m)
    ys = np.arange(-6.7, 6.7 + grid_step_m, grid_step_m)
    grid_x, grid_y = np.meshgrid(xs, ys)
    density = np.zeros_like(grid_x, dtype=float)
    for weight, (_, row) in zip(weights, reference.iterrows()):
        squared = (grid_x - row["rebound_x_m"]) ** 2 + (grid_y - row["rebound_y_m"]) ** 2
        density += weight * np.exp(-0.5 * squared / bandwidth_m**2)
    density /= max(float(density.sum()), 1e-12)
    surface = pd.DataFrame({"x_m": grid_x.ravel(), "y_m": grid_y.ravel(), "mass": density.ravel()})
    surface["relative_probability"] = surface["mass"] / max(float(surface["mass"].max()), 1e-12)
    ordered = surface.sort_values("mass", ascending=False)
    cumulative = ordered["mass"].cumsum()
    threshold_80 = float(ordered.loc[cumulative <= 0.80, "mass"].min())
    surface["likely"] = surface["mass"] >= threshold_80
    effective_samples = int(round(weights.sum() ** 2 / max(float(np.dot(weights, weights)), 1e-12)))
    valid_time = reference["rebound_time_s"].between(0.5, 6.0) & reference["rebound_time_s"].notna()
    times = reference.loc[valid_time, "rebound_time_s"].to_numpy(dtype=float)
    time_weights = weights[valid_time.to_numpy()]
    if len(times):
        order = np.argsort(times)
        cumulative_time_weight = np.cumsum(time_weights[order]) / max(float(time_weights.sum()), 1e-12)
        available_time_s = float(times[order][np.searchsorted(cumulative_time_weight, 0.25)])
    else:
        available_time_s = 2.0
    surface = with_catch_time(surface, float(np.hypot(float(shot_x_m) - HOOP_X_M, float(shot_y_m))))
    evidence: dict[str, float | int] = {
        "cell_x_m": float(cell_x),
        "cell_y_m": float(cell_y),
        "cell_size_m": float(cell_size_m),
        "nearby_shots": nearby_count,
        "used_shots": int(len(reference)),
        "radius_m": radius_m,
        # The misses behind this heatmap: where each was shot from, its weight
        # relative to the heaviest, and where its rebound was secured.
        "origins": np.round(np.c_[
            reference[["shot_x_m", "shot_y_m"]].to_numpy(dtype=float),
            weights / max(float(weights.max()), 1e-12),
            reference[["rebound_x_m", "rebound_y_m"]].to_numpy(dtype=float),
        ], 3).tolist(),
    }
    return surface, effective_samples, available_time_s, evidence


def _coverage_surface(surface: pd.DataFrame, reach_m: float = 1.35) -> pd.DataFrame:
    """Score staging points by the landing mass reachable around each point.

    A staging point is deliberately not required to lie inside the orange
    landing contour: it is useful when it gives access to nearby likely
    landing cells.
    """
    points = surface[["x_m", "y_m"]].to_numpy(dtype=float)
    mass = surface["mass"].to_numpy(dtype=float)
    coverage = np.empty(len(surface), dtype=float)
    batch_size = 256
    for start in range(0, len(points), batch_size):
        candidate = points[start : start + batch_size]
        squared = ((candidate[:, None, :] - points[None, :, :]) ** 2).sum(axis=2)
        coverage[start : start + batch_size] = np.exp(-0.5 * squared / reach_m**2) @ mass
    out = surface.copy()
    out["coverage"] = coverage / max(float(coverage.max()), 1e-12)
    return out


def _zone_centres(surface: pd.DataFrame, count: int, min_separation_m: float = 1.8) -> pd.DataFrame:
    candidates = _coverage_surface(surface).sort_values("coverage", ascending=False)
    selected: list[pd.Series] = []
    for _, candidate in candidates.iterrows():
        if all(
            np.hypot(candidate["x_m"] - chosen["x_m"], candidate["y_m"] - chosen["y_m"])
            >= min_separation_m
            for chosen in selected
        ):
            selected.append(candidate)
        if len(selected) == count:
            break
    if len(selected) < count:
        for _, candidate in candidates.iterrows():
            if not any(candidate.name == chosen.name for chosen in selected):
                selected.append(candidate)
            if len(selected) == count:
                break
    return pd.DataFrame(selected).reset_index(drop=True)


def _release_velocity(players: pd.DataFrame) -> np.ndarray:
    """Measured release velocity in m/s, or zero where it is not available."""
    if {"vx_m_s", "vy_m_s"} <= set(players.columns):
        return players[["vx_m_s", "vy_m_s"]].fillna(0.0).to_numpy(dtype=float)
    return np.zeros((len(players), 2), dtype=float)


# A tracked matchup counts as this many meters closer. The provider's id is the
# possession's matchup, not who guards whom at release: a larger preference
# (8 m) kept pairs a closeout or a switch had already broken, so a plan seemed
# to win rebounds by pulling out a defender who was guarding someone else.
TRACKED_MATCHUP_BONUS_M = 2.0


def _match_defenders(attackers: pd.DataFrame, defenders: pd.DataFrame) -> list[int]:
    """Resolve a one-to-one defensive matchup at shot release.

    Tracked matchup ids receive a strong preference, while spatial distance
    breaks duplicated or missing markings without assigning one defender to
    two attackers.
    """
    distance = np.hypot(
        attackers["x_m"].to_numpy()[:, None] - defenders["x_m"].to_numpy()[None, :],
        attackers["y_m"].to_numpy()[:, None] - defenders["y_m"].to_numpy()[None, :],
    )
    costs = distance.copy()
    for attacker_index, attacker in attackers.iterrows():
        for defender_index, defender in defenders.iterrows():
            direct = pd.notna(attacker["matchup_id"]) and int(attacker["matchup_id"]) == int(
                defender["player_id"]
            )
            reverse = pd.notna(defender["matchup_id"]) and int(defender["matchup_id"]) == int(
                attacker["player_id"]
            )
            if direct or reverse:
                costs[attacker_index, defender_index] -= TRACKED_MATCHUP_BONUS_M
    # The shooter's man is whoever contests the release: the nearest defender.
    # The tracked id is the possession's matchup and lags switches and closeouts.
    if "shooter" in attackers.columns and attackers["shooter"].eq(1).any():
        shooter = int(np.flatnonzero(attackers["shooter"].eq(1).to_numpy())[0])
        closest = int(np.argmin(distance[shooter]))
        costs[shooter, :] += 100.0
        costs[shooter, closest] -= 100.0
    return list(min(permutations(range(5)), key=lambda order: sum(costs[i, defender] for i, defender in enumerate(order))))


# Nobody contests a rebound standing under the basket or behind it: from a step
# outside the restricted-area arc a player still covers the whole area under
# the rim, and behind the backboard there is nothing to win.
RIM_KEEP_OUT_M = 1.25


def clear_of_the_rim(x_m: float, y_m: float, keep_out_m: float = RIM_KEEP_OUT_M) -> tuple[float, float]:
    """Push a staging point out of the dead space at and behind the basket.

    Applied to every projected position, attacking and defending, so a plan
    never asks a player to wait under the rim or behind the backboard.
    """
    x = float(x_m)
    y = float(y_m)
    # Behind the basket inside the lane: step back in front of the rim first.
    if x < HOOP_X_M and abs(y) < PAINT_HALF_WIDTH_M:
        x = HOOP_X_M
    offset_x = x - HOOP_X_M
    gap = float(np.hypot(offset_x, y))
    if gap >= keep_out_m:
        return x, y
    if gap <= 1e-6:
        # Degenerate: directly on the rim, so step out towards the free-throw line.
        return HOOP_X_M + keep_out_m, y
    scale = keep_out_m / gap
    return HOOP_X_M + offset_x * scale, y * scale


def _boxout_point(zone_x: float, zone_y: float, depth_m: float = 0.75) -> tuple[float, float]:
    """Put the defender between the rebounder staging point and the hoop."""
    dx = HOOP_X_M - zone_x
    dy = -zone_y
    norm = max(float(np.hypot(dx, dy)), 1e-9)
    return clear_of_the_rim(zone_x + depth_m * dx / norm, zone_y + depth_m * dy / norm)


def _nearest_inside_position(
    attacker_x: float,
    attacker_y: float,
    defender_x: float,
    defender_y: float,
    min_gap_m: float = 0.75,
) -> tuple[float, float]:
    """Project a defender onto the hoop-attacker line with minimal movement."""
    line_x = attacker_x - HOOP_X_M
    line_y = attacker_y
    squared_length = max(line_x**2 + line_y**2, 1e-9)
    projection = ((defender_x - HOOP_X_M) * line_x + defender_y * line_y) / squared_length
    line_length = float(np.sqrt(squared_length))
    max_projection = max(0.05, 1.0 - min_gap_m / line_length)
    projection = float(np.clip(projection, 0.05, max_projection))
    return HOOP_X_M + projection * line_x, projection * line_y


def _proportional_follow_position(
    original_attacker: np.ndarray,
    original_defender: np.ndarray,
    target_attacker: np.ndarray,
    min_gap_m: float = 0.42,
    parallel_band_m: float = 0.35,
) -> np.ndarray:
    """Contest the rebounding position instead of conceding it to either side.

    The pair fight for the hoop side, and whoever is already nearer the basket
    at release normally wins it. So the release-time radial advantage decides
    where the defender ends up relative to the attacker's target:

    - defender clearly nearer the rim: the defender keeps the inside;
    - attacker clearly nearer the rim: the attacker keeps it and the defender
      finishes behind them, which is how an offensive rebounder earns position;
    - within `parallel_band_m`: neither wins the front, and they end up
      alongside each other with the body gap entirely lateral.

    The measured lateral shade is preserved and scaled as the attacker closes
    on the basket, so side-by-side is a reachable outcome rather than an
    artifact. An earlier version clamped the defender hoop-side unconditionally,
    which made the defense impossible to beat.
    """
    hoop = np.array([HOOP_X_M, 0.0], dtype=float)
    original_vector = original_attacker - hoop
    target_vector = target_attacker - hoop
    original_radius = max(float(np.linalg.norm(original_vector)), 1e-9)
    target_radius = max(float(np.linalg.norm(target_vector)), 1e-9)
    original_radial = original_vector / original_radius
    original_tangent = np.array([-original_radial[1], original_radial[0]])
    target_radial = target_vector / target_radius
    # Closing towards the rim shrinks the cushion; a retreat never inflates it.
    scale = min(1.0, target_radius / original_radius)
    defender_from_hoop = original_defender - hoop
    defender_radius = float(np.linalg.norm(defender_from_hoop))
    lateral = float(np.dot(original_defender - original_attacker, original_tangent)) * scale
    gap = float(np.linalg.norm(original_defender - original_attacker))
    # Converging on the basket brings the pair together in proportion, but no
    # closer than a body. Collapsing every matchup to contact distance would
    # make the defence close on the attacker in every single play.
    body_gap = max(min_gap_m, gap * scale)
    # Positive when the defender starts nearer the basket than the attacker.
    advantage = original_radius - defender_radius
    if advantage > parallel_band_m:
        inside_sign = -1.0
    elif advantage < -parallel_band_m:
        inside_sign = 1.0
    else:
        inside_sign = 0.0
    if inside_sign == 0.0:
        # Shoulder to shoulder: the whole body gap is lateral.
        if abs(lateral) < min_gap_m:
            lateral = min_gap_m * (1.0 if lateral >= 0 else -1.0)
        radial_offset = 0.0
    else:
        lateral = float(np.clip(lateral, -body_gap, body_gap))
        radial_offset = inside_sign * float(np.sqrt(max(body_gap**2 - lateral**2, 0.0)))
    # Place the defender in polar coordinates around the basket, so the radial
    # offset is purely who is in front and the lateral offset is purely how far
    # they are shoulder to shoulder. Adding a tangent vector in Cartesian would
    # have pushed a side-by-side defender farther from the rim than the attacker.
    radial_component = max(target_radius + radial_offset, 0.05)
    angle = float(np.arctan2(target_vector[1], target_vector[0])) + lateral / radial_component
    target = hoop + radial_component * np.array([np.cos(angle), np.sin(angle)])
    return np.array([
        float(np.clip(target[0], -14.325, 14.325)),
        float(np.clip(target[1], -7.62, 7.62)),
    ])



# A defender does not keep a poor release position all play. They notice their
# man move a moment late and, while the ball is in the air, close towards the
# spot between him and the rim. The share of that correction they complete
# grows with the flight: (flight - notice) / correction time. Fitted on 610
# real matchups whose attacker ended within 4 m of the rim, the defender
# observed when the ball reached it: mean error 0.91 m against 1.09 m for a
# defender who keeps their release-time shade (docs/METHODOLOGY.md).
DEFENDER_NOTICE_S = 0.3
DEFENDER_CORRECTION_S = 1.5
DEFENDER_INSIDE_GAP_M = 0.8


def defender_correction_share(flight_s: float) -> float:
    """Share of the way from the release-time shade to the inside spot a defender closes."""
    return float(np.clip((float(flight_s) - DEFENDER_NOTICE_S) / DEFENDER_CORRECTION_S, 0.0, 1.0))


# A defender whose man gets back goes to the rebound, to this far from the rim.
FREE_DEFENDER_RIM_M = 3.0


def free_defender_to_rebound(start: np.ndarray, velocity: np.ndarray, flight_s: float) -> tuple[float, float]:
    """Where a defender left without a man ends: towards the rim, as far as the flight allows.

    Before, they stayed where they stood at release, so sending an attacker back
    took his defender out of the rebound for free, a gain the games do not show.
    """
    start = np.asarray(start, dtype=float)
    hoop = np.array([HOOP_X_M, 0.0])
    gap = float(np.linalg.norm(start - hoop))
    if gap <= FREE_DEFENDER_RIM_M:
        return clear_of_the_rim(float(start[0]), float(start[1]))
    goal = hoop + (start - hoop) * (FREE_DEFENDER_RIM_M / gap)
    along, across = route_components(np.asarray(velocity, dtype=float)[None, :], start[None, :], goal[None, None, :])
    run = float(reach_m(float(flight_s), float(along[0, 0]), float(across[0, 0]), REACTION_S + DEFENDER_EXTRA_REACTION_S))
    end = start + (goal - start) * min(1.0, run / max(gap - FREE_DEFENDER_RIM_M, 1e-9))
    return clear_of_the_rim(float(end[0]), float(end[1]))


def defender_answer(
    man_start: np.ndarray,
    defender_start: np.ndarray,
    man_end: np.ndarray,
    flight_s: float,
    defender_velocity: np.ndarray | None = None,
    pursuit_m: float | None = None,
) -> tuple[float, float]:
    """Where a defender is when the ball reaches the rim, answering their man's run.

    They head for a blend of two spots: where their release-time shade puts
    them next to the man's end (`_proportional_follow_position`), and the
    inside spot between the man's end and the rim. The blend leans further
    inside the longer the ball flies. They get as far as their pursuit allows
    in that flight, starting with their release velocity and reacting a
    measured 0.125 s after the attacker. `pursuit_m` replaces that run with a
    given distance: the Whiteboard's, whose players stand still at release.
    """
    man_start = np.asarray(man_start, dtype=float)
    defender_start = np.asarray(defender_start, dtype=float)
    man_end = np.asarray(man_end, dtype=float)
    hoop = np.array([HOOP_X_M, 0.0])
    travel = float(np.linalg.norm(man_end - man_start))
    kept = _proportional_follow_position(man_start, defender_start, man_end) if travel > 1e-9 else defender_start
    to_rim = hoop - man_end
    inside = man_end + DEFENDER_INSIDE_GAP_M * to_rim / max(float(np.linalg.norm(to_rim)), 1e-9)
    share = defender_correction_share(flight_s)
    target = (1.0 - share) * kept + share * inside
    run = float(np.linalg.norm(target - defender_start))
    velocity = np.zeros(2) if defender_velocity is None else np.asarray(defender_velocity, dtype=float)
    along, across = route_components(velocity[None, :], defender_start[None, :], target[None, None, :])
    reach = float(reach_m(float(flight_s), float(along[0, 0]), float(across[0, 0]), REACTION_S + DEFENDER_EXTRA_REACTION_S)) if pursuit_m is None else float(pursuit_m)
    fraction = min(1.0, reach / max(run, 1e-12))
    end = goal_side(man_start, defender_start, man_end, defender_start + fraction * (target - defender_start))
    return clear_of_the_rim(*no_further_from_the_rim(defender_start, end))


def goal_side(man_start, defender_start, man_end, end) -> np.ndarray:
    """A defender who starts between their man and the rim is not run past.

    They box out: they end no farther from the rim than the man does. Without
    it an attacker with a head of steam could finish inside a defender who
    started nearer the rim, a gain no box-out allows.
    """
    hoop = np.array([HOOP_X_M, 0.0])
    end = np.asarray(end, dtype=float)
    if np.linalg.norm(np.asarray(defender_start, dtype=float) - hoop) >= np.linalg.norm(np.asarray(man_start, dtype=float) - hoop):
        return end
    level = float(np.linalg.norm(np.asarray(man_end, dtype=float) - hoop))
    gap = float(np.linalg.norm(end - hoop))
    return end if gap <= level or gap <= 1e-9 else hoop + (end - hoop) * (level / gap)


def no_further_from_the_rim(start: np.ndarray, end: np.ndarray) -> np.ndarray:
    """A defender on a missed shot never ends farther from the rim than at release.

    They box out and turn to the ball; an attacker drifting out to a long rebound
    does not drag them out of the rebound. Following him out let a plan win
    rebounds by emptying the rim of defenders who would have stayed.
    """
    hoop = np.array([HOOP_X_M, 0.0])
    start, end = np.asarray(start, dtype=float), np.asarray(end, dtype=float)
    limit = float(np.linalg.norm(start - hoop))
    gap = float(np.linalg.norm(end - hoop))
    return end if gap <= limit or gap <= 1e-9 else hoop + (end - hoop) * (limit / gap)

def at_least_as_close(end, floor) -> tuple[float, float]:
    """In Real play a defender does at least what they really did.

    `floor` is where they were when the ball reached the rim. When the
    projection leaves them farther from the rim than that, they close in along
    their own line, still answering their man, to as near the rim as they
    really got: a plan may beat the defense with better attacking spots and
    more bodies, never by taking defenders out of the rebound. Moving them to
    the very spot they reached left them beside a man who had gone elsewhere.
    """
    end = np.asarray(end, dtype=float)
    if floor is None:
        return float(end[0]), float(end[1])
    floor = np.asarray(floor, dtype=float)
    if not np.isfinite(floor).all():
        return float(end[0]), float(end[1])
    hoop = np.array([HOOP_X_M, 0.0])
    limit, gap = float(np.linalg.norm(floor - hoop)), float(np.linalg.norm(end - hoop))
    if limit < gap and gap > 1e-9:
        closer = hoop + (end - hoop) * (limit / gap)
        return clear_of_the_rim(float(closer[0]), float(closer[1]))
    return float(end[0]), float(end[1])


# Beyond the arc and on the midcourt side of the free-throw line extended: a
# defender there cannot contest this rebound, so they are an outlet threat.
TRANSITION_LEAK_RIM_GAP_M = 7.0
TRANSITION_LEAK_X_M = PAINT_FRONT_X_M


def leaking_defenders(choice_set: pd.DataFrame) -> pd.DataFrame:
    """Defenders already positioned to run, identified from release only."""
    if not {"offense", "player_id", "x_m", "y_m"} <= set(choice_set.columns):
        return pd.DataFrame(columns=["player", "x_m", "y_m"])
    defenders = choice_set[(choice_set["offense"] == 0) & choice_set["player_id"].notna()]
    if defenders.empty:
        return pd.DataFrame(columns=["player", "x_m", "y_m"])
    rim_gap = np.hypot(
        defenders["x_m"].to_numpy(dtype=float) - HOOP_X_M,
        defenders["y_m"].to_numpy(dtype=float),
    )
    ahead = defenders["x_m"].to_numpy(dtype=float) >= TRANSITION_LEAK_X_M
    return defenders.loc[(rim_gap >= TRANSITION_LEAK_RIM_GAP_M) & ahead]


def leaking_defender_count(choice_set: pd.DataFrame) -> int:
    """How many defenders are already positioned to run."""
    return int(len(leaking_defenders(choice_set)))


def _paint_entry_resistance(
    attackers: pd.DataFrame,
    defenders: pd.DataFrame,
    zones: pd.DataFrame,
    matchup_indices: list[int],
    max_loss_m: float = 1.4,
) -> np.ndarray:
    """Meters lost when a defender already owns the hoop-side entry line.

    A rebounder cannot walk into the restricted area: the meters of the route
    that lie inside the paint are the ones a hoop-side defender can deny, so
    they are charged against the attacker's release-time reach. Only release
    positions and the candidate route are used.
    """
    attacker_points = attackers[["x_m", "y_m"]].to_numpy(dtype=float)
    defender_points = defenders[["x_m", "y_m"]].to_numpy(dtype=float)
    zone_points = zones[["x_m", "y_m"]].to_numpy(dtype=float)
    hoop = np.array([HOOP_X_M, 0.0], dtype=float)
    defender_hoop = np.linalg.norm(defender_points - hoop, axis=1)
    samples = np.linspace(0.0, 1.0, 9)
    resistance = np.zeros((len(attackers), len(zones)), dtype=float)
    for player_index, attacker in enumerate(attacker_points):
        attacker_hoop = float(np.linalg.norm(attacker - hoop))
        for zone_index, zone in enumerate(zone_points):
            route = zone - attacker
            route_length = float(np.linalg.norm(route))
            if route_length <= 1e-9:
                continue
            points = attacker + samples[:, None] * route
            inside_paint = (points[:, 0] <= PAINT_FRONT_X_M) & (
                np.abs(points[:, 1]) <= PAINT_HALF_WIDTH_M
            )
            paint_metres = float(inside_paint.mean()) * route_length
            if paint_metres <= 1e-9:
                continue
            entry_points = points[inside_paint]
            corridor_gap = np.linalg.norm(
                defender_points[:, None, :] - entry_points[None, :, :], axis=2
            ).min(axis=1)
            # Hoop-side advantage at release, not a future contest outcome.
            hoop_side = np.clip((attacker_hoop - defender_hoop) / 1.5, 0.0, 1.0)
            pressure = hoop_side * np.exp(-0.5 * (corridor_gap / 1.30) ** 2)
            matchup = matchup_indices[player_index]
            pressure[matchup] = min(1.0, pressure[matchup] * 1.3)
            combined = 1.0 - float(np.prod(1.0 - np.clip(pressure, 0.0, 0.9)))
            resistance[player_index, zone_index] = min(paint_metres, max_loss_m) * combined
    return resistance


COVERAGE_RADIUS_M = 1.35
# Farthest staging point from the rim that still counts as attacking the rebound.
REBOUND_AREA_M = 4.5


def _delayed_progress(rim_time_s: float, duration_s: float, delay_s: float, finish: float = 0.9) -> float:
    """Smoothstep progress at the rim, mirroring the frontend presentation."""
    if rim_time_s <= delay_s:
        return 0.0
    span = max(0.001, duration_s * finish - delay_s)
    t = float(np.clip((rim_time_s - delay_s) / span, 0.0, 1.0))
    return t * t * (3 - 2 * t)


def team_heatmap_coverage(
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defenders: pd.DataFrame,
    rim_time_s: float,
    duration_s: float,
) -> dict[str, float]:
    """Landing mass within reach of each team when the ball reaches the rim.

    Same definition as the interface: a cell belongs to a team if any of its
    players is within COVERAGE_RADIUS_M, counted once per team, so team totals
    may overlap. Inputs are release-time only, which is why this uses the
    estimated rim arrival rather than the observed one.
    """
    required = {"x_m", "y_m", "mass"}
    if surface.empty or not required <= set(surface.columns) or recommendations.empty:
        return {"attack": 0.0, "defence": 0.0}
    points = surface[["x_m", "y_m"]].to_numpy(dtype=float)
    mass = np.clip(surface["mass"].to_numpy(dtype=float), 0.0, None)
    total = float(mass.sum())
    if total <= 0:
        return {"attack": 0.0, "defence": 0.0}
    rim_time_s = max(0.0, float(rim_time_s))
    duration_s = max(float(duration_s), rim_time_s, 1e-3)
    delays = recommendations.get("movement_delay_s")
    progress = np.array([
        _delayed_progress(rim_time_s, duration_s, 0.0 if delays is None else float(delays.iloc[index] or 0.0))
        for index in range(len(recommendations))
    ], dtype=float)
    start = recommendations[["x_current", "y_current"]].to_numpy(dtype=float)
    end = recommendations[["x_target", "y_target"]].to_numpy(dtype=float)
    attack = start + progress[:, None] * (end - start)
    names = list(recommendations["player"])
    matched = [names.index(name) if name in names else -1 for name in defenders["matchup"]]
    defence_progress = np.array([0.0 if index < 0 else progress[index] for index in matched], dtype=float)
    defence_start = defenders[["x_current", "y_current"]].to_numpy(dtype=float)
    defence_end = defenders[["x_target", "y_target"]].to_numpy(dtype=float)
    defence = defence_start + defence_progress[:, None] * (defence_end - defence_start)
    result = {}
    for key, team in (("attack", attack), ("defence", defence)):
        if not len(team):
            result[key] = 0.0
            continue
        near = (np.linalg.norm(points[:, None, :] - team[None, :, :], axis=2) <= COVERAGE_RADIUS_M).any(axis=1)
        result[key] = float(mass[near].sum() / total)
    return result


def _route_contact_costs(
    attackers: pd.DataFrame,
    defenders: pd.DataFrame,
    zones: pd.DataFrame,
    matchup_indices: list[int],
) -> np.ndarray:
    """Estimate meters lost when defenders can meet an attacking route."""
    attacker_points = attackers[["x_m", "y_m"]].to_numpy(dtype=float)
    defender_points = defenders[["x_m", "y_m"]].to_numpy(dtype=float)
    zone_points = zones[["x_m", "y_m"]].to_numpy(dtype=float)
    contact_cost = np.zeros((len(attackers), len(zones)), dtype=float)
    for player_index, attacker in enumerate(attacker_points):
        for zone_index, zone in enumerate(zone_points):
            route = zone - attacker
            route_length = max(float(np.linalg.norm(route)), 1e-9)
            progress = np.clip(((defender_points - attacker) @ route) / route_length**2, 0.0, 1.0)
            intercept_points = attacker + progress[:, None] * route
            defender_travel = np.linalg.norm(defender_points - intercept_points, axis=1)
            attacker_travel = progress * route_length
            corridor_pressure = np.exp(-0.5 * (defender_travel / 1.15) ** 2)
            arrival_pressure = np.clip((attacker_travel + 1.0 - defender_travel) / 1.5, 0.0, 1.0)
            pressure = corridor_pressure * arrival_pressure
            pressure[matchup_indices[player_index]] *= 1.25
            combined_pressure = 1.0 - float(np.prod(1.0 - np.clip(pressure, 0.0, 0.92)))
            contact_cost[player_index, zone_index] = 0.90 * combined_pressure
    return contact_cost


# Deeper than this from the rim counts as back (refine.BACK_DEPTH_M).
GET_BACK_DEPTH_M = 6.75


def _transition_cover_targets(
    attackers: pd.DataFrame,
    defenders: pd.DataFrame,
    retreat_indices: list[int],
    max_reach_m: float,
    surface: pd.DataFrame,
) -> dict[int, dict[str, float | str]]:
    """Place retreaters goal-side of the most likely transition outlets.

    This is a release-time safety heuristic, not a future-tracking label. It
    prioritizes defenders already nearer half court and away from the expected
    rebound area, then assigns each retreating attacker one distinct threat.
    """
    if not retreat_indices:
        return {}
    expected_landing = np.array([
        float((surface["x_m"] * surface["mass"]).sum()),
        float((surface["y_m"] * surface["mass"]).sum()),
    ])
    defender_points = defenders[["x_m", "y_m"]].to_numpy(dtype=float)
    landing_gap = np.linalg.norm(defender_points - expected_landing, axis=1)
    x_values = defender_points[:, 0]

    def normalise(values: np.ndarray) -> np.ndarray:
        spread = float(np.ptp(values))
        return (values - values.min()) / spread if spread > 1e-9 else np.zeros_like(values)

    outlet_risk = 0.62 * normalise(x_values) + 0.38 * normalise(landing_gap)
    threat_indices = list(np.argsort(-outlet_risk)[: len(retreat_indices)])
    assignment = min(
        permutations(threat_indices, len(retreat_indices)),
        key=lambda order: sum(
            abs(float(attackers.iloc[attacker_index]["y_m"]) - 0.65 * float(defenders.iloc[defender_index]["y_m"]))
            + 0.18 * abs(float(attackers.iloc[attacker_index]["x_m"]) - float(defenders.iloc[defender_index]["x_m"]))
            for attacker_index, defender_index in zip(retreat_indices, order)
        ),
    )
    targets: dict[int, dict[str, float | str]] = {}
    for attacker_index, defender_index in zip(retreat_indices, assignment):
        attacker = attackers.iloc[attacker_index]
        threat = defenders.iloc[defender_index]
        current = np.array([float(attacker["x_m"]), float(attacker["y_m"])])
        lane = float(np.clip(0.65 * float(threat["y_m"]), -5.25, 5.25))
        desired = np.array([
            min(-0.25, max(current[0] + 1.25, float(threat["x_m"]) + 1.20)),
            # Getting back closes towards the middle: never nearer a sideline than at release.
            float(np.copysign(min(abs(lane), abs(float(current[1]))), lane)),
        ])
        # Already back and goal-side of the man to stop: nothing to gain by running further.
        if current[0] - HOOP_X_M > GET_BACK_DEPTH_M and current[0] >= float(threat["x_m"]) + 1.20:
            desired = current.copy()
        route = desired - current
        route_length = float(np.linalg.norm(route))
        reach = min(max_reach_m, SHOOTER_STEP_M) if bool(attacker.get("shooter", False)) else max_reach_m
        fraction = min(1.0, reach / max(route_length, 1e-9))
        target = current + fraction * route
        targets[attacker_index] = {
            "x": float(target[0]),
            "y": float(target[1]),
            "distance": route_length * fraction,
            "threat": str(threat["player"]),
            "margin": float(target[0] - float(threat["x_m"])),
        }
    return targets


def assign_attacker_zones(
    choice_set: pd.DataFrame,
    surface: pd.DataFrame,
    available_time_s: float,
    crashers: int = 2,
    selected_player_ids: tuple[int, ...] | None = None,
    retreat_player_ids: tuple[int, ...] = (),
    require_rebound_area: bool = False,
) -> pd.DataFrame:
    """Choose nearby crashers and assign staging zones; everyone else holds balance.

    With `require_rebound_area`, only attackers who can reach a staging point
    within `REBOUND_AREA_M` of the rim are candidates, and asking for more
    rebounders than that raises ValueError.
    """
    attackers = choice_set[(choice_set["offense"] == 1) & choice_set["player_id"].notna()].copy()
    attackers = attackers.sort_values("player").reset_index(drop=True)
    defenders = choice_set[(choice_set["offense"] == 0) & choice_set["player_id"].notna()].copy()
    defenders = defenders.sort_values("player").reset_index(drop=True)
    if len(attackers) != 5:
        raise ValueError("Five attackers are required.")
    if len(defenders) != 5:
        raise ValueError("Five defenders are required.")
    attacker_ids = set(attackers["player_id"].astype(int))
    if selected_player_ids is not None:
        if len(set(selected_player_ids)) != len(selected_player_ids) or not set(selected_player_ids) <= attacker_ids:
            raise ValueError("Select distinct attackers from the current play.")
        crashers = len(selected_player_ids)
    if crashers not in (0, 1, 2, 3, 4, 5):
        raise ValueError("Select between zero and five players to attack the rebound.")
    if len(set(retreat_player_ids)) != len(retreat_player_ids) or not set(retreat_player_ids) <= attacker_ids:
        raise ValueError("Balance players must belong to the attacking team.")
    if set(selected_player_ids or ()) & set(retreat_player_ids):
        raise ValueError("An attacker cannot both attack the rebound and get back.")

    # Generate more viable staging zones than needed. The optimizer can then
    # move an attacker away from a locally dominant defender instead of merely
    # assigning fixed landing peaks.
    # A lone rebounder attacks the actual probability peak. With two or more,
    # staging points optimize the amount of nearby landing mass each player
    # can cover without duplicating a teammate's area.
    zones = (
        surface.sort_values("mass", ascending=False).head(1).reset_index(drop=True)
        if crashers == 1
        # Eight distinct peaks keep the joint search interactive even when all
        # five attackers are eligible (8P5 versus the former 14P5 search).
        else _zone_centres(surface, count=8, min_separation_m=0.90)
    )
    # Constrain the candidate set rather than correcting the answer: a staging
    # point under or behind the basket is never offered to the optimizer, so it
    # chooses the best legal zone instead of a clamped illegal one.
    zones = zones.copy()
    cleared = [clear_of_the_rim(x, y) for x, y in zip(zones["x_m"], zones["y_m"])]
    zones["x_m"] = [point[0] for point in cleared]
    zones["y_m"] = [point[1] for point in cleared]
    raw_distance = np.hypot(
        attackers["x_m"].to_numpy()[:, None] - zones["x_m"].to_numpy()[None, :],
        attackers["y_m"].to_numpy()[:, None] - zones["y_m"].to_numpy()[None, :],
    )
    # Open-court envelope from rest, used for transition cover and as the
    # reference reach. Defensive friction is modelled separately so an open
    # lane and a contested lane are not treated alike.
    max_reach_m = float(np.clip(reach_m(float(available_time_s)), 0.5, 7.2))
    # Rebounders start with the velocity they already have at release: moving
    # towards a zone is a head start, moving away or across it costs time to
    # brake and turn. Without measured velocity this is the at-rest envelope.
    release_velocity = _release_velocity(attackers)
    zone_ends = np.broadcast_to(
        zones[["x_m", "y_m"]].to_numpy(dtype=float)[None, :, :], (len(attackers), len(zones), 2)
    )
    along, across = route_components(release_velocity, attackers[["x_m", "y_m"]].to_numpy(dtype=float), zone_ends)
    momentum_reach = np.clip(reach_m(float(available_time_s), along, across), 0.5, 7.2)
    matchup_indices = _match_defenders(attackers, defenders)
    contact_cost = _route_contact_costs(attackers, defenders, zones, matchup_indices)
    paint_cost = _paint_entry_resistance(attackers, defenders, zones, matchup_indices)
    route_cost = contact_cost + paint_cost
    # The shooter may move halfway through the estimated ball flight. This uses
    # only shot distance, never the selected play's future ball trajectory.
    shooter_delay_s = 0.5 * estimated_rim_arrival_s(float(
        attackers.loc[attackers["shooter"].astype(bool), "shot_distance_m"].iloc[0]
    ))
    # The shooter lands from the jump before moving, so they start from rest.
    shooter_time = max(0.0, float(available_time_s) - shooter_delay_s)
    shooter_reach = min(SHOOTER_STEP_M, float(reach_m(shooter_time, reaction_s=0.0)))
    is_shooter = attackers["shooter"].astype(bool).to_numpy()
    player_reach = np.where(is_shooter[:, None], shooter_reach, momentum_reach)
    reach_floor = np.where(is_shooter, 0.0, 0.5)
    effective_reach = np.maximum(reach_floor[:, None], player_reach - route_cost)
    reach_fraction = np.minimum(1.0, effective_reach / np.maximum(raw_distance, 1e-9))
    attacker_x = attackers["x_m"].to_numpy()[:, None]
    attacker_y = attackers["y_m"].to_numpy()[:, None]
    target_x = attacker_x + reach_fraction * (zones["x_m"].to_numpy()[None, :] - attacker_x)
    target_y = attacker_y + reach_fraction * (zones["y_m"].to_numpy()[None, :] - attacker_y)
    # No staging point sits under the basket or behind it. A straight route can
    # also dip inside the keep-out even when both of its ends are outside it.
    for row in range(target_x.shape[0]):
        for column in range(target_x.shape[1]):
            target_x[row, column], target_y[row, column] = clear_of_the_rim(
                target_x[row, column], target_y[row, column]
            )
    # Travel is measured to the staging point actually used, so the reported
    # distance matches the position the plan asks a player to take.
    attacker_distance = np.hypot(target_x - attacker_x, target_y - attacker_y)
    defender_distance = np.zeros_like(attacker_distance)
    nearest_defender_gap = np.zeros_like(attacker_distance)
    zone_points = zones[["x_m", "y_m"]].to_numpy(dtype=float)
    defender_points = defenders[["x_m", "y_m"]].to_numpy(dtype=float)
    for player_index, defender_index in enumerate(matchup_indices):
        defender = defender_points[defender_index]
        for zone_index in range(len(zones)):
            zone_x = float(target_x[player_index, zone_index])
            zone_y = float(target_y[player_index, zone_index])
            boxout_x, boxout_y = _boxout_point(zone_x, zone_y)
            defender_distance[player_index, zone_index] = np.hypot(
                defender[0] - boxout_x, defender[1] - boxout_y
            )
            nearest_defender_gap[player_index, zone_index] = np.hypot(
                defender_points[:, 0] - zone_x, defender_points[:, 1] - zone_y
            ).min()

    # Lower is better: attackers prefer short routes and strong landing
    # coverage, but receive credit for zones the matchup and help defenders
    # need longer to close. No player-quality or height term is used.
    # The distance still left to the zone when the player's reach runs out.
    # Without it a player who can barely move, such as the shooter landing
    # from the jump, looked cheap: short travel was rewarded even though the
    # route stopped far short of the spot it was assigned.
    zone_x = zones["x_m"].to_numpy()[None, :]
    zone_y = zones["y_m"].to_numpy()[None, :]
    shortfall = np.hypot(zone_x - target_x, zone_y - target_y)
    costs = (
        0.72 * attacker_distance
        + 1.0 * shortfall
        + 0.65 * route_cost
        - 0.42 * defender_distance
        - 0.18 * nearest_defender_gap
    )
    eligible_players = list(attackers.index)
    if selected_player_ids is not None:
        eligible_players = [i for i, p in attackers.iterrows() if int(p["player_id"]) in selected_player_ids]
    else:
        eligible_players = [i for i in eligible_players if int(attackers.iloc[i]["player_id"]) not in retreat_player_ids]
        # The automatic plan only names a player a rebounder if they can get
        # into the rebounding area. Three in four misses, even from three, are
        # secured within 3 m of the rim (docs/INSIGHTS.md, finding 7). Without
        # this the shooter, still landing from the jump, could be "sent" to a
        # staging point at the arc. A coach's manual choice and the Play
        # Designer's fixed risk profiles are not filtered.
        if require_rebound_area:
            target_rim = np.hypot(target_x - HOOP_X_M, target_y)
            eligible_players = [i for i in eligible_players if float(target_rim[i].min()) <= REBOUND_AREA_M]
    if len(eligible_players) < crashers:
        raise ValueError("There are not enough eligible attackers to attack the rebound.")
    assignments = (
        (player_order, zone_order)
        for player_order in combinations(eligible_players, crashers)
        # With one rebounder there is no spacing trade-off: make the intent
        # legible and send that player towards the strongest coverage zone.
        # With several rebounders the joint optimizer redistributes all zones.
        for zone_order in (((0,),) if crashers == 1 else permutations(range(len(zones)), crashers))
    )
    landing_points = surface[["x_m", "y_m"]].to_numpy(dtype=float)
    landing_mass = surface["mass"].to_numpy(dtype=float)
    pair_points = np.stack([target_x, target_y], axis=2)
    squared_to_landing = ((pair_points[:, :, None, :] - landing_points[None, None, :, :]) ** 2).sum(axis=3)
    reach = np.exp(-0.5 * squared_to_landing / 1.35**2)
    raw_pair_coverage = np.einsum("pzg,g->pz", reach, landing_mass)
    ideal_squared = ((zone_points[0] - landing_points) ** 2).sum(axis=1)
    ideal_coverage = float(np.dot(np.exp(-0.5 * ideal_squared / 1.35**2), landing_mass))
    pair_coverage = raw_pair_coverage / max(ideal_coverage, 1e-12)
    costs -= 1.25 * pair_coverage
    required_separation = {0: 0.0, 1: 0.0, 2: 1.45, 3: 1.65, 4: 1.85, 5: 2.0}[crashers]

    def assignment_cost(option: tuple[tuple[int, ...], tuple[int, ...]]) -> float:
        player_order, zone_order = option
        base = float(sum(costs[player, zone] for player, zone in zip(player_order, zone_order)))
        selected = np.array(zone_order, dtype=int)
        # Joint coverage rewards new court area rather than counting the same
        # landing mass once per nearby circle.
        joint_reach = 1.0 - np.prod(
            1.0 - np.stack([reach[player, zone] for player, zone in zip(player_order, zone_order)]),
            axis=0,
        )
        joint_coverage = float(np.dot(landing_mass, joint_reach))
        separation_penalty = 0.0
        for first in range(len(selected)):
            for second in range(first):
                first_point = pair_points[player_order[first], selected[first]]
                second_point = pair_points[player_order[second], selected[second]]
                gap = float(np.linalg.norm(first_point - second_point))
                separation_penalty += 28.0 * max(0.0, required_separation - gap) ** 2
        return base - 5.0 * joint_coverage + separation_penalty

    player_order, zone_order = min(assignments, key=assignment_cost) if crashers else ((), ())
    assigned_zone = dict(zip(player_order, zone_order))
    rows = []
    retreat_indices = [
        index for index in range(5)
        if int(attackers.iloc[index]["player_id"]) in retreat_player_ids
    ]
    transition_targets = _transition_cover_targets(
        attackers, defenders, retreat_indices, max_reach_m, surface
    )
    for index in range(5):
        player = attackers.iloc[index]
        active = index in assigned_zone
        if active:
            zone_index = assigned_zone[index]
            target_x_value = float(target_x[index, zone_index])
            target_y_value = float(target_y[index, zone_index])
            distance = float(attacker_distance[index, zone_index])
            coverage = float(pair_coverage[index, zone_index])
            colour = PLAYER_COLOURS[index]
            defender_gap = float(nearest_defender_gap[index, zone_index])
            # Corridor contact only. This value is also the contest-friction
            # input of the probability model, so paint denial is reported
            # separately: it is already priced into effective_reach_m and must
            # not be charged a second time in the rebound race.
            contact_cost_value = float(contact_cost[index, zone_index])
            paint_cost_value = float(paint_cost[index, zone_index])
            effective_reach_value = float(effective_reach[index, zone_index])
        else:
            target_x_value = float(player["x_m"])
            target_y_value = float(player["y_m"])
            distance = 0.0
            coverage = np.nan
            colour = PLAYER_COLOURS[index]
            transition = transition_targets.get(index)
            if transition is not None:
                target_x_value = float(transition["x"])
                target_y_value = float(transition["y"])
                distance = float(transition["distance"])
            contact_cost_value = np.nan
            paint_cost_value = np.nan
            effective_reach_value = np.nan
            defender_gap = float(
                np.hypot(
                    defenders["x_m"].to_numpy() - target_x_value,
                    defenders["y_m"].to_numpy() - target_y_value,
                ).min()
            )
        matchup = defenders.iloc[matchup_indices[index]]
        rows.append(
            {
                "player_id": int(player["player_id"]),
                "player": player["player"],
                "shooter": bool(player["shooter"]),
                "active": active,
                "role": ROLE_REBOUND if active else ROLE_TRANSITION if index in transition_targets else ROLE_BALANCE,
                "x_current": float(player["x_m"]),
                "y_current": float(player["y_m"]),
                "x_target": target_x_value,
                "y_target": target_y_value,
                "x_mid": float((player["x_m"] + target_x_value) / 2),
                "y_mid": float((player["y_m"] + target_y_value) / 2),
                "distance_m": distance,
                "distance_label": f"{distance:.1f} m",
                "max_reach_m": float(player_reach[index, zone_index]) if active else min(max_reach_m, SHOOTER_STEP_M) if bool(player["shooter"]) else max_reach_m,
                "release_speed_m_s": float(np.hypot(*release_velocity[index])),
                "movement_delay_s": shooter_delay_s if active and bool(player["shooter"]) else 0.0,
                "contact_cost_m": contact_cost_value,
                "paint_cost_m": paint_cost_value,
                "effective_reach_m": effective_reach_value,
                "zone_coverage": coverage,
                "defender": matchup["player"],
                "defender_id": int(matchup["player_id"]),
                "nearest_defender_m": defender_gap,
                "transition_threat": str(transition_targets[index]["threat"]) if index in transition_targets else None,
                "transition_margin_m": float(transition_targets[index]["margin"]) if index in transition_targets else np.nan,
                "reason": (
                    (f"Starts {shooter_delay_s:.1f} s after release, halfway through the estimated flight. " if bool(player["shooter"]) else "")
                    + f"Covers {float(coverage) * 100:.0f}% of the strongest landing area with {float(contact_cost_value):.1f} m defensive friction"
                    + (
                        f" and {float(paint_cost_value):.1f} m of denied paint entry."
                        if float(paint_cost_value) >= 0.05
                        else "."
                    )
                    if active
                    else (
                        f"Gets goal-side of {transition_targets[index]['threat']} with a {float(transition_targets[index]['margin']):.1f} m safety margin."
                        if float(transition_targets[index]["margin"]) >= 0
                        else f"Closes {transition_targets[index]['threat']}'s outlet lane; {abs(float(transition_targets[index]['margin'])):.1f} m remains to get goal-side."
                    )
                    if index in transition_targets
                    else f"Holds the release position while {crashers} teammates attack the glass."
                ),
                "colour": colour,
            }
        )
    return pd.DataFrame(rows)


def recommend_strategy_profile(
    choice_set: pd.DataFrame,
    surface: pd.DataFrame,
    available_time_s: float,
    profile: str,
) -> pd.DataFrame:
    """Build a position-aware coaching plan for a fixed risk profile.

    Rebounders are optimized first against landing mass, travel and defensive
    friction. From the remaining attackers, transition players are selected by
    how efficiently they can get goal-side of the most dangerous outlets.
    """
    plans = {
        "aggressive": (5, 0),
        "balanced": (2, 2),
        "defensive": (1, 4),
    }
    if profile not in plans:
        raise ValueError("El perfil debe ser aggressive, balanced o defensive.")
    crashers, retreaters = plans[profile]
    rebound_plan = assign_attacker_zones(
        choice_set,
        surface,
        available_time_s,
        crashers=crashers,
    )
    rebounder_ids = tuple(sorted(
        rebound_plan.loc[rebound_plan["active"], "player_id"].astype(int)
    ))
    remaining_ids = tuple(sorted(
        rebound_plan.loc[~rebound_plan["active"], "player_id"].astype(int)
    ))
    retreat_count = min(retreaters, len(remaining_ids))

    candidates: list[tuple[float, tuple[int, ...], pd.DataFrame]] = []
    for retreat_ids in combinations(remaining_ids, retreat_count):
        recommendation = assign_attacker_zones(
            choice_set,
            surface,
            available_time_s,
            selected_player_ids=rebounder_ids,
            retreat_player_ids=tuple(sorted(retreat_ids)),
        )
        transition = recommendation[recommendation["role"] == ROLE_TRANSITION]
        margins = transition["transition_margin_m"].fillna(-5.0).to_numpy(dtype=float)
        travel = transition["distance_m"].to_numpy(dtype=float)
        # First reward getting goal-side, then prefer the same coverage with
        # less travel so the player arrives earlier in the possession clock.
        score = float(margins.sum() - 0.16 * travel.sum())
        candidates.append((score, tuple(sorted(retreat_ids)), recommendation))
    return max(candidates, key=lambda item: (item[0], item[1]))[2]


def project_defender_positions(
    choice_set: pd.DataFrame,
    recommendations: pd.DataFrame,
    surface: pd.DataFrame,
) -> pd.DataFrame:
    """Answer each assigned attacker's run, or turn to the ball when they leave.

    Targets and travel caps use release-time assignments only. A defender
    answers their man by `defender_answer`, correcting a poor release shade
    while the ball is in the air. A defender whose
    matchup runs back on defense does not chase them out of the play while the
    ball is in the air: they hold their rebounding position and turn to the
    ball, which is what a defender actually does. Following a retreating
    attacker towards half court emptied the rebounding area and made the plan
    that sent nobody look best. Hold keeps both players at release. These same
    capped endpoints feed the probability model and the animation.
    """
    defenders = choice_set[(choice_set["offense"] == 0) & choice_set["player_id"].notna()].copy()
    defenders = defenders.sort_values("player").reset_index(drop=True)
    tracked = choice_set[choice_set["player_id"].notna()]
    velocities = dict(zip(tracked["player_id"].astype(int), _release_velocity(tracked)))
    flight_s = estimated_rim_arrival_s(float(tracked["shot_distance_m"].iloc[0])) if "shot_distance_m" in tracked.columns and len(tracked) else 1.2
    rows: list[dict] = []
    has_floor = {"x_floor", "y_floor"} <= set(defenders.columns)
    for _, defender in defenders.iterrows():
        floor = (float(defender["x_floor"]), float(defender["y_floor"])) if has_floor else None
        matchup = recommendations[recommendations["defender_id"] == int(defender["player_id"])]
        if matchup.empty:
            target_x, target_y = float(defender["x_m"]), float(defender["y_m"])
            matchup_name, role = "", DEFENDER_ROLE_HOLD_POSITION
        else:
            attacker = matchup.iloc[0]
            dx = float(attacker["x_target"] - attacker["x_current"])
            dy = float(attacker["y_target"] - attacker["y_current"])
            attacker_travel = float(np.hypot(dx, dy))
            covers_transition = str(attacker.get("role", "")) == ROLE_TRANSITION
            if covers_transition:
                # Free of their man, they turn to the ball and go to the rebound:
                # towards the rim, up to the crash line, as far as the flight allows.
                target_x, target_y = free_defender_to_rebound(
                    np.array([float(defender["x_m"]), float(defender["y_m"])]),
                    velocities.get(int(defender["player_id"]), np.zeros(2)),
                    flight_s,
                )
                target_x, target_y = at_least_as_close((target_x, target_y), floor)
                rows.append({
                    "player_id": int(defender["player_id"]),
                    "player": defender["player"],
                    "matchup": attacker["player"],
                    "role": DEFENDER_ROLE_TURNS_TO_REBOUND,
                    "transition_ready": False,
                    "x_transition": np.nan,
                    "y_transition": np.nan,
                    "x_current": float(defender["x_m"]),
                    "y_current": float(defender["y_m"]),
                    "x_target": target_x,
                    "y_target": target_y,
                    "distance_m": float(np.hypot(target_x - defender["x_m"], target_y - defender["y_m"])),
                    "flight_s": flight_s,
                    "x_floor": np.nan if floor is None else floor[0],
                    "y_floor": np.nan if floor is None else floor[1],
                })
                continue
            # Pursuit, not construction: the defender answers the man's run
            # and corrects a poor release shade while the ball is in the air,
            # but only gets as far as they can run in that time.
            target_x, target_y = defender_answer(
                np.array([float(attacker["x_current"]), float(attacker["y_current"])]),
                np.array([float(defender["x_m"]), float(defender["y_m"])]),
                np.array([float(attacker["x_target"]), float(attacker["y_target"])]),
                flight_s,
                velocities.get(int(defender["player_id"]), np.zeros(2)),
            )
            matchup_name = attacker["player"]
            role = DEFENDER_ROLE_CLOSE_OUT if attacker["active"] else DEFENDER_ROLE_FOLLOW if attacker_travel > 1e-9 else DEFENDER_ROLE_HOLD_MATCHUP
        target_x, target_y = at_least_as_close((target_x, target_y), floor)
        transition_ready = False
        transition_x = min(target_x + 2.0, -0.25) if transition_ready else np.nan
        transition_y = target_y * 0.94 if transition_ready else np.nan
        distance = float(np.hypot(target_x - defender["x_m"], target_y - defender["y_m"]))
        rows.append(
            {
                "player_id": int(defender["player_id"]),
                "player": defender["player"],
                "matchup": matchup_name,
                "role": role,
                "transition_ready": transition_ready,
                "x_transition": transition_x,
                "y_transition": transition_y,
                "x_current": float(defender["x_m"]),
                "y_current": float(defender["y_m"]),
                "x_target": target_x,
                "y_target": target_y,
                "distance_m": distance,
                "flight_s": flight_s,
                "x_floor": np.nan if floor is None else floor[0],
                "y_floor": np.nan if floor is None else floor[1],
            }
        )
    return pd.DataFrame(rows)


def with_inside_gain(recommendations: pd.DataFrame, defenders: pd.DataFrame) -> pd.DataFrame:
    """Add each attacker's inside position gained on their matchup, in meters.

    Inside advantage is the defender's distance to the rim minus the attacker's.
    The gain is its change from release to the plan's endpoints, so a positive
    value means the plan has the attacker beat their defender to the basket side.
    """
    hoop = np.array([HOOP_X_M, 0.0])
    by_matchup = defenders.set_index("matchup") if "matchup" in defenders.columns else pd.DataFrame()

    def advantage(attacker: np.ndarray, defender: np.ndarray) -> float:
        return float(np.linalg.norm(defender - hoop) - np.linalg.norm(attacker - hoop))

    gains = []
    for row in recommendations.itertuples():
        # Only a rebounder is contesting position; a player getting back is not.
        if not bool(row.active) or row.player not in by_matchup.index:
            gains.append(np.nan)
            continue
        mate = by_matchup.loc[row.player]
        if isinstance(mate, pd.DataFrame):
            mate = mate.iloc[0]
        before = advantage(np.array([row.x_current, row.y_current]), np.array([mate["x_current"], mate["y_current"]]))
        after = advantage(np.array([row.x_target, row.y_target]), np.array([mate["x_target"], mate["y_target"]]))
        gains.append(after - before)
    return recommendations.assign(inside_gain_m=gains)
