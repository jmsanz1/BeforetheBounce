"""Place each attacker where the plan is worth most, under the rules a coach edits with.

The zone assignment in `landing.py` picks who rebounds and a sensible staging
spot for each. This step then moves every attacker, one at a time, to the spot
inside their reach that scores the most net points per miss: the fitted
contest's offensive-rebound chance times the value of an offensive rebound,
minus the rival transition points conceded. Crashers and players back are
counted by where each attacker ends, as the real play is: within 4 m of the rim
and more than 6.75 m out from it.

The rules are the ones Edit recommendation applies in the browser
(`frontend/src/planEdit.ts`), so a coach dragging a player cannot find a spot
the search did not try:

- a player only gets as far as their run allows; a defender is a body to go
  round, not a wall: only the straight line through them is closed, and the
  run pays the extra meters of the way round;
- nobody waits under or behind the basket, or off the court;
- each role keeps to its zone, so the role a coach reads and the count the
  price uses agree (an edit in the browser is free to cross zones and takes
  the role of the spot it ends on): a rebounder ends within 4 m of the rim, a hold player
  between 4 m and the 6.75 m back line (the long rebound), a player getting
  back beyond it; one who cannot get into their zone in time gets as near as
  they can;
- two attackers in the rebound fight stay at least 1.5 m apart;
- the matched defender answers a moved attacker with the projection's own
  rule: they head for the contested spot next to the man's new target and get
  as far as their pursuit allows by the time he arrives.

The search is coordinate ascent on a grid, not gradient descent: the reach,
the spacing rule and the crash-zone count are not smooth, so each player tries
a 0.75 m grid of reachable spots, then 0.25 m and 0.1 m grids around the best,
and the sweep repeats until no move adds anything.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .contest import contest_features, load_coefficients
from .designer import simulated_offensive_rebound_probability
from .kinematics import DEFENDER_EXTRA_REACTION_S, REACTION_S, reach_m, route_components
from .landing import (
    DEFENDER_INSIDE_GAP_M,
    HOOP_X_M,
    PAINT_FRONT_X_M,
    PAINT_HALF_WIDTH_M,
    ROLE_BALANCE,
    ROLE_REBOUND,
    ROLE_TRANSITION,
    RIM_KEEP_OUT_M,
    defender_correction_share,
)

CRASH_RADIUS_M = 4.0
BACK_DEPTH_M = 6.75
# A long rebounder (role `hold`) the model places ends at least this far out:
# a step outside the evidence screen's 4 m crash line, so a plan never parks a
# "long rebounder" on the line, crashing in all but name while counted as not.
HOLD_RIM_M = CRASH_RADIUS_M + 0.5
# Nor does a long rebounder drift towards a sideline: at most this much wider
# than at release.
HOLD_WIDEN_M = 0.5
MIN_SEPARATION_M = 1.5
# A defender's body, as a disc an attacker goes round: planEdit.DEFENDER_BODY_M.
# The defender also slides to stay in the way while the attacker comes, so the
# disc grows by DEFENDER_SLIDE meters for each meter the attacker runs to reach
# them, up to DEFENDER_MAX_M.
DEFENDER_BODY_M = 0.6
DEFENDER_SLIDE = 0.3
DEFENDER_MAX_M = 1.8
# Share of the release-time route costs (contact on the route, a guarded paint
# entry) still charged on top of the way round: a defender also moves to meet
# the run, so going round is not free.
ROUTE_COST_SHARE = 0.6
# Zone edges sit this far inside the counting lines, so a role and its count agree.
ZONE_MARGIN_M = 0.05
# Two players getting back stand at least this far apart: separate lanes.
BACK_SEPARATION_M = 2.5
# A player getting back ends within this distance of the middle line when the run allows it,
# or within the slack of the most central spot they can reach.
BACK_CENTRAL_M = 3.0
BACK_CENTRAL_SLACK_M = 0.5
OPEN_M = 100.0
COURT_MARGIN_M = 0.15
HALF_WIDTH_M = 7.62
BASELINE_X_M = -47 * 0.3048
COARSE_STEP_M = 0.75
FINE_STEP_M = 0.25
FINEST_STEP_M = 0.1
MAX_SWEEPS = 4
# A move has to add at least this much net per miss to be taken.
MIN_GAIN = 1e-5


# --------------------------------------------------------------------- pricing


def transition_table(grid: list[dict]) -> list[list[float]]:
    """Rival transition points per lost rebound for 0-5 crashers (rows) and 0-5 players back."""
    from .shotmap import _transition_points

    values = [[_transition_points(grid, crashers, back)[0] for back in range(6)] for crashers in range(6)]
    known = [value for row in values for value in row if value is not None]
    worst = max(known) if known else 0.0
    return [[float(worst if value is None else value) for value in row] for row in values]


def position_counts(ends: np.ndarray) -> tuple[int, int]:
    """Crashers within 4 m of the rim and players more than 6.75 m out, from end spots."""
    ends = np.asarray(ends, dtype=float).reshape(-1, 2)
    crashers = int((np.hypot(ends[:, 0] - HOOP_X_M, ends[:, 1]) < CRASH_RADIUS_M).sum())
    back = int(((ends[:, 0] - HOOP_X_M) > BACK_DEPTH_M).sum())
    return crashers, back


def price(chance: float, crashers: int, back: int, table: list[list[float]], value: float) -> dict:
    """Points per miss: gained on the offensive glass, conceded in transition."""
    conceded = table[min(crashers, 5)][min(back, 5)]
    gained = chance * value
    lost = (1.0 - chance) * conceded
    return {
        "chance": float(chance),
        "crashers": int(crashers),
        "back": int(back),
        "gainedPerMiss": float(gained),
        "transitionPointsPerMiss": float(lost),
        "netPerMiss": float(gained - lost),
    }


# ------------------------------------------------------------------ geometry


def _on_court(points: np.ndarray) -> np.ndarray:
    out = np.array(points, dtype=float, copy=True)
    out[..., 0] = np.clip(out[..., 0], BASELINE_X_M + COURT_MARGIN_M, -COURT_MARGIN_M)
    out[..., 1] = np.clip(out[..., 1], -HALF_WIDTH_M + COURT_MARGIN_M, HALF_WIDTH_M - COURT_MARGIN_M)
    return out


def _clear_of_the_rim(points: np.ndarray) -> np.ndarray:
    """Vectorised `landing.clear_of_the_rim`."""
    out = np.array(points, dtype=float, copy=True).reshape(-1, 2)
    behind = (out[:, 0] < HOOP_X_M) & (np.abs(out[:, 1]) < PAINT_HALF_WIDTH_M)
    out[behind, 0] = HOOP_X_M
    offset = out[:, 0] - HOOP_X_M
    gap = np.hypot(offset, out[:, 1])
    inside = gap < RIM_KEEP_OUT_M
    on_rim = inside & (gap <= 1e-6)
    scale = np.where(inside & ~on_rim, RIM_KEEP_OUT_M / np.maximum(gap, 1e-6), 1.0)
    out[:, 0] = np.where(on_rim, HOOP_X_M + RIM_KEEP_OUT_M, HOOP_X_M + offset * scale)
    out[:, 1] = out[:, 1] * scale
    return out.reshape(np.shape(points))


def legal(points: np.ndarray) -> np.ndarray:
    return _clear_of_the_rim(_on_court(points))


def contact_costs(start: np.ndarray, targets: np.ndarray, defenders: np.ndarray, matchup: int) -> np.ndarray:
    """Vectorised `landing._route_contact_costs` for one attacker and many targets."""
    route = targets - start
    length = np.maximum(np.linalg.norm(route, axis=1), 1e-9)
    progress = np.clip(((defenders - start) @ route.T) / length**2, 0.0, 1.0)
    intercept = start + progress[:, :, None] * route[None, :, :]
    defender_travel = np.linalg.norm(defenders[:, None, :] - intercept, axis=2)
    attacker_travel = progress * length
    pressure = np.exp(-0.5 * (defender_travel / 1.15) ** 2) * np.clip((attacker_travel + 1.0 - defender_travel) / 1.5, 0.0, 1.0)
    if 0 <= matchup < len(defenders):
        pressure[matchup] *= 1.25
    return 0.90 * (1.0 - np.prod(1.0 - np.clip(pressure, 0.0, 0.92), axis=0))


def route_costs(start: np.ndarray, targets: np.ndarray, defenders: np.ndarray, matchup: int) -> np.ndarray:
    """Meters a run loses to the defense: the way round plus a share of the contact and paint costs."""
    targets = np.asarray(targets, dtype=float).reshape(-1, 2)
    shared = contact_costs(start, targets, defenders, matchup) + paint_costs(start, targets, defenders, matchup)
    return detour_costs(start, targets, defenders) + ROUTE_COST_SHARE * shared


def detour_costs(start: np.ndarray, targets: np.ndarray, defenders: np.ndarray) -> np.ndarray:
    """Extra meters to go round the defenders on each straight route: planEdit.detourCost.

    Each defender is a disc of `DEFENDER_BODY_M`, wider by `DEFENDER_SLIDE` per
    meter the attacker runs to reach them (the defender slides into the way),
    shrunk to the gap when they already touch either end. A route that clears the disc costs nothing; one
    that would pass through it takes the shortest way round: the two tangents
    and the arc between them.
    """
    targets = np.asarray(targets, dtype=float).reshape(-1, 2)
    defenders = np.asarray(defenders, dtype=float).reshape(-1, 2)
    if not len(defenders):
        return np.zeros(len(targets))
    route = targets - start
    length = np.linalg.norm(route, axis=1)
    from_start = np.linalg.norm(defenders - start, axis=1)[:, None]
    from_target = np.linalg.norm(targets[None, :, :] - defenders[:, None, :], axis=2)
    guard = np.minimum(DEFENDER_BODY_M + DEFENDER_SLIDE * from_start, DEFENDER_MAX_M)
    radius = np.minimum(np.minimum(guard, from_start - 0.01), from_target - 0.01)
    progress = np.clip(((defenders - start) @ route.T) / np.maximum(length, 1e-9) ** 2, 0.0, 1.0)
    closest = start + progress[:, :, None] * route[None, :, :]
    miss = np.linalg.norm(closest - defenders[:, None, :], axis=2)
    blocked = (radius > 0.05) & (miss < radius) & (length[None, :] > 1e-9)
    r = np.where(blocked, radius, 1.0)
    a = np.where(blocked, from_start, 2.0)
    b = np.where(blocked, from_target, 2.0)
    cosine = np.einsum("dk,dtk->dt", start - defenders, targets[None, :, :] - defenders[:, None, :]) / np.maximum(a * b, 1e-12)
    angle = np.arccos(np.clip(cosine, -1.0, 1.0))
    arc = r * np.maximum(0.0, angle - np.arccos(np.clip(r / a, -1, 1)) - np.arccos(np.clip(r / b, -1, 1)))
    around = np.sqrt(np.maximum(a**2 - r**2, 0)) + np.sqrt(np.maximum(b**2 - r**2, 0)) + arc
    extra = np.where(blocked, np.maximum(0.0, around - length[None, :]), 0.0)
    return extra.sum(axis=0)


def paint_costs(start: np.ndarray, targets: np.ndarray, defenders: np.ndarray, matchup: int, max_loss_m: float = 1.4) -> np.ndarray:
    """Vectorised `landing._paint_entry_resistance` for one attacker and many targets."""
    route = targets - start
    length = np.linalg.norm(route, axis=1)
    samples = np.linspace(0.0, 1.0, 9)
    points = start + samples[None, :, None] * route[:, None, :]
    inside = (points[:, :, 0] <= PAINT_FRONT_X_M) & (np.abs(points[:, :, 1]) <= PAINT_HALF_WIDTH_M)
    paint_m = inside.mean(axis=1) * length
    hoop = np.array([HOOP_X_M, 0.0])
    hoop_side = np.clip((np.linalg.norm(start - hoop) - np.linalg.norm(defenders - hoop, axis=1)) / 1.5, 0.0, 1.0)
    gaps = np.linalg.norm(defenders[:, None, None, :] - points[None, :, :, :], axis=3)
    gaps = np.where(inside[None, :, :], gaps, np.inf).min(axis=2)
    pressure = hoop_side[:, None] * np.exp(-0.5 * (gaps / 1.30) ** 2)
    if 0 <= matchup < len(defenders):
        pressure[matchup] = np.minimum(1.0, pressure[matchup] * 1.3)
    combined = 1.0 - np.prod(1.0 - np.clip(pressure, 0.0, 0.9), axis=0)
    cost = np.minimum(paint_m, max_loss_m) * combined
    return np.where((paint_m > 1e-9) & (length > 1e-9), cost, 0.0)


def _reach(time_s, along, across, reaction_s):
    return reach_m(time_s, along, across, reaction_s)


def _components(velocity: np.ndarray, start: np.ndarray, targets: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Release velocity along and across each route from `start`; zero for a route of no length."""
    along, across = route_components(np.asarray(velocity, dtype=float)[None, :], np.asarray(start, dtype=float)[None, :], targets[None, :, :])
    return along[0], across[0]


def _time_to_cover(distance, along, across, reaction_s, horizon_s: float = 4.0) -> np.ndarray:
    """Vectorised `kinematics.time_to_cover_s`."""
    distance = np.asarray(distance, dtype=float)
    low, high = np.zeros_like(distance), np.full_like(distance, horizon_s)
    for _ in range(40):
        middle = 0.5 * (low + high)
        enough = _reach(middle, along, across, reaction_s) >= distance
        high = np.where(enough, middle, high)
        low = np.where(enough, low, middle)
    out = np.where(_reach(horizon_s, along, across, reaction_s) < distance, horizon_s, high)
    return np.where(distance <= 1e-9, 0.0, out)


def _follow_targets(man_start: np.ndarray, defender_start: np.ndarray, targets: np.ndarray) -> np.ndarray:
    """Vectorised `landing._proportional_follow_position` over many attacker targets."""
    min_gap_m, parallel_band_m = 0.42, 0.35
    hoop = np.array([HOOP_X_M, 0.0])
    original = man_start - hoop
    original_radius = max(float(np.linalg.norm(original)), 1e-9)
    radial = original / original_radius
    tangent = np.array([-radial[1], radial[0]])
    target = targets - hoop
    target_radius = np.maximum(np.linalg.norm(target, axis=1), 1e-9)
    scale = np.minimum(1.0, target_radius / original_radius)
    lateral = float(np.dot(defender_start - man_start, tangent)) * scale
    gap = float(np.linalg.norm(defender_start - man_start))
    body_gap = np.maximum(min_gap_m, gap * scale)
    advantage = original_radius - float(np.linalg.norm(defender_start - hoop))
    inside_sign = -1.0 if advantage > parallel_band_m else 1.0 if advantage < -parallel_band_m else 0.0
    if inside_sign == 0.0:
        lateral = np.where(np.abs(lateral) < min_gap_m, np.where(lateral >= 0, min_gap_m, -min_gap_m), lateral)
        radial_offset = np.zeros_like(lateral)
    else:
        lateral = np.clip(lateral, -body_gap, body_gap)
        radial_offset = inside_sign * np.sqrt(np.maximum(body_gap**2 - lateral**2, 0.0))
    component = np.maximum(target_radius + radial_offset, 0.05)
    angle = np.arctan2(target[:, 1], target[:, 0]) + lateral / component
    out = hoop + component[:, None] * np.c_[np.cos(angle), np.sin(angle)]
    return np.c_[np.clip(out[:, 0], -14.325, 14.325), np.clip(out[:, 1], -7.62, 7.62)]


# A man boxed out by a goal-side defender ends at least this much farther from the rim than him.
BOX_OUT_M = 0.5


def follow_answers(
    targets: np.ndarray,
    man_start: np.ndarray,
    defender_start: np.ndarray,
    defender_velocity: np.ndarray,
    flight_s: float,
    floor: np.ndarray | None = None,
) -> np.ndarray:
    """The matched defender's end for each attacker end, by the projection's own rule.

    Vectorised `landing.defender_answer`: the defender heads for a blend of
    their release-time shade next to the man's end and the inside spot between
    him and the rim, leaning further inside the longer the ball flies, and gets
    as far as their pursuit allows in that flight. A moved attacker meets the
    same defense as the plan's own spot.
    """
    targets = np.asarray(targets, dtype=float).reshape(-1, 2)
    man_start = np.asarray(man_start, dtype=float)
    defender_start = np.asarray(defender_start, dtype=float)
    hoop = np.array([HOOP_X_M, 0.0])
    travel = np.linalg.norm(targets - man_start, axis=1)
    kept = np.where((travel <= 1e-9)[:, None], defender_start, _follow_targets(man_start, defender_start, targets))
    to_rim = hoop - targets
    inside = targets + DEFENDER_INSIDE_GAP_M * to_rim / np.maximum(np.linalg.norm(to_rim, axis=1), 1e-9)[:, None]
    share = defender_correction_share(flight_s)
    target = (1.0 - share) * kept + share * inside
    run = np.linalg.norm(target - defender_start, axis=1)
    along, across = _components(defender_velocity, defender_start, target)
    pursuit = _reach(float(flight_s), along, across, REACTION_S + DEFENDER_EXTRA_REACTION_S)
    fraction = np.minimum(1.0, pursuit / np.maximum(run, 1e-12))
    end = defender_start + fraction[:, None] * (target - defender_start)
    # Goal-side: a defender who starts nearer the rim than their man is not run past (`landing.goal_side`).
    if np.linalg.norm(defender_start - hoop) < np.linalg.norm(man_start - hoop):
        level = np.linalg.norm(targets - hoop, axis=1)
        reach_gap = np.linalg.norm(end - hoop, axis=1)
        end = np.where((reach_gap > level)[:, None], hoop + (end - hoop) * (level / np.maximum(reach_gap, 1e-9))[:, None], end)
    # Never farther from the rim than at release (`landing.no_further_from_the_rim`).
    limit = np.linalg.norm(defender_start - hoop)
    gap = np.linalg.norm(end - hoop, axis=1)
    end = np.where((gap > limit)[:, None], hoop + (end - hoop) * (limit / np.maximum(gap, 1e-9))[:, None], end)
    end = _clear_of_the_rim(end)
    # In Real play, never less than the defender really did (`landing.at_least_as_close`).
    if floor is not None and np.isfinite(floor).all():
        limit = float(np.linalg.norm(np.asarray(floor, dtype=float) - hoop))
        gaps = np.linalg.norm(end - hoop, axis=1)
        closer = (gaps > limit) & (gaps > 1e-9)
        end = _clear_of_the_rim(np.where(closer[:, None], hoop + (end - hoop) * (limit / np.maximum(gaps, 1e-9))[:, None], end))
    return end


# -------------------------------------------------------------------- search


def edit_rules(recommendations: pd.DataFrame, defenders: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Add the limits each attacker moves within and each defender's guarding reference.

    Attackers get `reach_m` (the run, gross of route costs, always covering the
    assigned spot) and the zone their role keeps them in: `min_rim_m`,
    `max_rim_m`, `min_depth_m` and `max_depth_m`. A rebounder ends inside the
    crash zone, a hold player between it and the back line, a player getting
    back behind that line. A player who cannot get into their zone in time
    has its edge moved to the nearest line they can reach.
    """
    recommendations = recommendations.copy()
    defenders = defenders.copy()
    defender_points = defenders[["x_current", "y_current"]].to_numpy(dtype=float)
    defender_index = {int(pid): index for index, pid in enumerate(defenders["player_id"])}
    reach, min_rim, max_rim, min_depth, max_depth, friction = [], [], [], [], [], []
    for row in recommendations.itertuples():
        start = np.array([row.x_current, row.y_current], dtype=float)
        end = np.array([[row.x_target, row.y_target]], dtype=float)
        matchup = defender_index.get(int(row.defender_id), -1)
        contact = float(contact_costs(start, end, defender_points, matchup)[0])
        # The contest's friction is the contact cost of the route actually run, as the browser prices an edit.
        friction.append(contact if row.role == ROLE_REBOUND else row.contact_cost_m)
        planned = float(np.linalg.norm(end[0] - start)) + float(route_costs(start, end, defender_points, matchup)[0])
        run = max(float(row.max_reach_m), planned + 0.05)
        reach.append(run)
        # Where this player can get in time, sampled every half meter.
        spots = legal(np.vstack([_grid_around(start, run, 0.5), end, start]))
        cost = np.linalg.norm(spots - start, axis=1) + route_costs(start, spots, defender_points, matchup)
        spots = np.vstack([spots[cost <= run + 1e-9], end])
        rim = np.hypot(spots[:, 0] - HOOP_X_M, spots[:, 1])
        depth = spots[:, 0] - HOOP_X_M
        rebound, hold, back = row.role == ROLE_REBOUND, row.role == ROLE_BALANCE, row.role == ROLE_TRANSITION
        # Out of reach of their zone: the edge moves to what they can reach, with a grid step of room.
        def edge(line: float, best: float, inward: bool) -> float:
            if (best >= line) if inward else (best <= line):
                return line
            return best - COARSE_STEP_M if inward else best + COARSE_STEP_M

        min_rim.append(edge(HOLD_RIM_M, float(rim.max()), True) if hold else 0.0)
        max_rim.append(edge(CRASH_RADIUS_M - ZONE_MARGIN_M, float(rim.min()), False) if rebound else OPEN_M)
        min_depth.append(edge(BACK_DEPTH_M + ZONE_MARGIN_M, float(depth.max()), True) if back else -OPEN_M)
        max_depth.append(edge(BACK_DEPTH_M - ZONE_MARGIN_M, float(depth.min()), False) if hold else OPEN_M)
    recommendations["reach_m"] = reach
    recommendations["min_rim_m"] = min_rim
    recommendations["max_rim_m"] = max_rim
    recommendations["min_depth_m"] = min_depth
    recommendations["max_depth_m"] = max_depth
    recommendations["contact_cost_m"] = friction
    return recommendations, defenders


def _grid_around(centre: np.ndarray, radius: float, step: float) -> np.ndarray:
    count = int(np.ceil(radius / step))
    offsets = np.arange(-count, count + 1) * step
    xs, ys = np.meshgrid(offsets, offsets)
    points = np.c_[xs.ravel(), ys.ravel()]
    return centre + points[np.linalg.norm(points, axis=1) <= radius + 1e-9]


class _Search:
    def __init__(self, surface: pd.DataFrame, recommendations: pd.DataFrame, defenders: pd.DataFrame, table, value, velocities: dict[int, np.ndarray]):
        self.coefficients = load_coefficients()
        self.beta = self.coefficients.vector()
        self.cells = surface[["x_m", "y_m"]].to_numpy(dtype=float)
        self.mass = surface["mass"].to_numpy(dtype=float)
        self.mass_total = max(float(self.mass.sum()), 1e-12)
        self.catch = surface["catch_s"].to_numpy(dtype=float) if "catch_s" in surface.columns else None
        self.table, self.value = table, value
        self.rec, self.defs = recommendations, defenders
        self.n_attack = len(recommendations)
        self.attack_start = recommendations[["x_current", "y_current"]].to_numpy(dtype=float)
        self.attack_end = recommendations[["x_target", "y_target"]].to_numpy(dtype=float).copy()
        # A player getting back is worth the same anywhere behind the line, so among
        # equal spots they keep the closest to the one the model gave them: goal-side
        # of their own runner, never all of them drifting to the same sideline.
        self.anchor = self.attack_end.copy()
        self.defence_start = defenders[["x_current", "y_current"]].to_numpy(dtype=float)
        self.defence_end = defenders[["x_target", "y_target"]].to_numpy(dtype=float).copy()
        self.defence_floor = (
            defenders[["x_floor", "y_floor"]].to_numpy(dtype=float)
            if {"x_floor", "y_floor"} <= set(defenders.columns)
            else np.full((len(defenders), 2), np.nan)
        )
        self.roles = recommendations["role"].astype(str).to_numpy()
        self.friction = recommendations["contact_cost_m"].fillna(0.0).to_numpy(dtype=float).copy()
        index = {int(pid): i for i, pid in enumerate(defenders["player_id"])}
        self.matchup = [index.get(int(pid), -1) for pid in recommendations["defender_id"]]
        # Only defenders who follow their man answer a move; one whose man runs back stays.
        names = list(recommendations["player"].astype(str))
        self.guarded_by = [-1] * self.n_attack
        for d, name in enumerate(defenders["matchup"].astype(str)):
            if name in names:
                self.guarded_by[names.index(name)] = d
        zero = np.zeros(2)
        self.attack_velocity = [np.asarray(velocities.get(int(pid), zero), dtype=float) for pid in recommendations["player_id"]]
        self.defence_velocity = [np.asarray(velocities.get(int(pid), zero), dtype=float) for pid in defenders["player_id"]]
        delays = recommendations["movement_delay_s"] if "movement_delay_s" in recommendations.columns else pd.Series(0.0, index=recommendations.index)
        self.delay = delays.fillna(0.0).to_numpy(dtype=float)
        self.reach = recommendations["reach_m"].to_numpy(dtype=float)
        self.min_rim = recommendations["min_rim_m"].to_numpy(dtype=float)
        self.min_depth = recommendations["min_depth_m"].to_numpy(dtype=float)
        self.max_rim = recommendations["max_rim_m"].to_numpy(dtype=float)
        self.max_depth = recommendations["max_depth_m"].to_numpy(dtype=float)
        # How long the ball flies, the time a defender has to answer a run.
        self.flight_s = float(defenders["flight_s"].iloc[0]) if "flight_s" in defenders.columns and len(defenders) else 1.2
        self.out = np.r_[self.roles == ROLE_TRANSITION, np.zeros(len(defenders), dtype=bool)]

    def _utility(self, start, end, defender: float, friction) -> np.ndarray:
        start = np.broadcast_to(start, end.shape)
        features = contest_features(
            start, end, np.full(len(end), defender), self.cells, np.asarray(friction, dtype=float),
            self.coefficients.friction_distance_m, self.catch,
        )
        return features @ self.beta

    def _chances(self, player: int, ends: np.ndarray, frictions: np.ndarray, defence: np.ndarray | None) -> np.ndarray:
        """Offensive-rebound chance with `player` at each of `ends` (and their defender at `defence`)."""
        guard = self.guarded_by[player]
        moving = {player} | ({self.n_attack + guard} if defence is not None and guard >= 0 else set())
        start = np.vstack([self.attack_start, self.defence_start])
        end = np.vstack([self.attack_end, self.defence_end])
        flags = np.r_[np.zeros(self.n_attack), np.ones(len(self.defence_end))]
        friction = np.r_[self.friction, np.zeros(len(self.defence_end))]
        others = [i for i in range(len(start)) if i not in moving and not self.out[i]]
        fixed = (contest_features(start[others], end[others], flags[others], self.cells, friction[others], self.coefficients.friction_distance_m, self.catch) @ self.beta)
        attack_fixed = np.array([i < self.n_attack for i in others])
        layers = [fixed.max(axis=0)[None, :]]
        u_attack = None if self.out[player] else self._utility(self.attack_start[player], ends, 0.0, frictions)
        u_defence = None if defence is None or guard < 0 else self._utility(self.defence_start[guard], defence, 1.0, np.zeros(len(defence)))
        layers += [u.max(axis=0)[None, :] for u in (u_attack, u_defence) if u is not None]
        shift = np.max(np.vstack(layers), axis=0)
        fixed_weights = np.exp(fixed - shift)
        won = np.broadcast_to(fixed_weights[attack_fixed].sum(axis=0), (len(ends), len(self.cells))).copy()
        total = np.broadcast_to(fixed_weights.sum(axis=0), (len(ends), len(self.cells))).copy()
        if u_attack is not None:
            weights = np.exp(u_attack - shift)
            won += weights
            total += weights
        if u_defence is not None:
            total += np.exp(u_defence - shift)
        return (won / np.maximum(total, 1e-300)) @ self.mass / self.mass_total

    def _try(self, player: int, candidates: np.ndarray) -> tuple[float, np.ndarray | None, float, np.ndarray | None]:
        start = self.attack_start[player]
        candidates = legal(candidates)
        matchup = self.matchup[player]
        route = np.linalg.norm(candidates - start, axis=1)
        contact = contact_costs(start, candidates, self.defence_start, matchup)
        cost = route + route_costs(start, candidates, self.defence_start, matchup)
        rim = np.hypot(candidates[:, 0] - HOOP_X_M, candidates[:, 1])
        depth = candidates[:, 0] - HOOP_X_M
        ok = (
            (cost <= self.reach[player] + 1e-9)
            & (rim >= self.min_rim[player] - 1e-6) & (rim <= self.max_rim[player] + 1e-6)
            & (depth >= self.min_depth[player] - 1e-6) & (depth <= self.max_depth[player] + 1e-6)
        )
        if self.roles[player] == ROLE_BALANCE:
            ok &= np.abs(candidates[:, 1]) <= abs(float(start[1])) + HOLD_WIDEN_M + 1e-6
        if self.roles[player] != ROLE_TRANSITION:
            mates = [i for i in range(self.n_attack) if i != player and self.roles[i] != ROLE_TRANSITION]
            if mates:
                gaps = np.linalg.norm(candidates[:, None, :] - self.attack_end[mates][None, :, :], axis=2).min(axis=1)
                ok &= gaps >= MIN_SEPARATION_M - 1e-6
        else:
            # Getting back closes towards the middle, never nearer a sideline than at
            # release, and two players back take separate lanes.
            ok &= np.abs(candidates[:, 1]) <= abs(float(start[1])) + 1e-6
            backs = [i for i in range(self.n_attack) if i != player and self.roles[i] == ROLE_TRANSITION]
            if backs:
                gaps = np.linalg.norm(candidates[:, None, :] - self.attack_end[backs][None, :, :], axis=2).min(axis=1)
                ok &= gaps >= BACK_SEPARATION_M - 1e-6
            # Nor on top of a teammate who stays for the rebound.
            stay = [i for i in range(self.n_attack) if i != player and self.roles[i] != ROLE_TRANSITION]
            if stay:
                gaps = np.linalg.norm(candidates[:, None, :] - self.attack_end[stay][None, :, :], axis=2).min(axis=1)
                ok &= gaps >= MIN_SEPARATION_M - 1e-6
            # And towards the middle: inside the central lanes when the run allows it,
            # otherwise as near them as it gets. Standing on the sideline is not getting back.
            ok &= np.abs(candidates[:, 1]) <= self._back_lane(player) + 1e-6
        candidates, contact = candidates[ok], contact[ok]
        if not len(candidates):
            return -np.inf, None, 0.0, None
        frictions = contact if self.roles[player] == ROLE_REBOUND else np.zeros(len(candidates))
        guard = self.guarded_by[player]
        defence = None
        if self.roles[player] != ROLE_TRANSITION and guard >= 0:
            defence = follow_answers(
                candidates, self.attack_start[player], self.defence_start[guard], self.defence_velocity[guard], self.flight_s,
                self.defence_floor[guard],
            )
            # Boxed out: a defender who gets level with or inside their man is in front of him,
            # BOX_OUT_M nearer the rim; a man is never left side by side with his defender.
            hoop = np.array([HOOP_X_M, 0.0])
            man_rim = np.hypot(candidates[:, 0] - HOOP_X_M, candidates[:, 1])
            guard_rim = np.linalg.norm(defence - hoop, axis=1)
            clear = (man_rim >= guard_rim + BOX_OUT_M - 1e-6) | (guard_rim > man_rim + 1e-6)
            if not clear.any():
                return -np.inf, None, 0.0, None
            candidates, frictions, defence = candidates[clear], frictions[clear], defence[clear]
        if self.out[player]:
            chances = np.full(len(candidates), self._chances(player, self.attack_end[[player]], self.friction[[player]], None)[0])
        else:
            chances = self._chances(player, candidates, frictions, defence)
        others = np.delete(self.attack_end, player, axis=0)
        nets = np.empty(len(candidates))
        for k, spot in enumerate(candidates):
            crashers, back = position_counts(np.vstack([others, spot]))
            nets[k] = price(float(chances[k]), crashers, back, self.table, self.value)["netPerMiss"]
        best = int(np.argmax(nets))
        if self.out[player]:
            tied = np.nonzero(nets >= nets[best] - 1e-9)[0]
            best = int(tied[np.argmin(np.linalg.norm(candidates[tied] - self.anchor[player], axis=1))])
        return float(nets[best]), candidates[best], float(frictions[best]), None if defence is None else defence[best]

    def _back_lane(self, player: int) -> float:
        """How far from the middle line a player getting back may end: the central lanes, or as near as the run gets."""
        if not hasattr(self, "_lanes"):
            self._lanes = {}
        if player not in self._lanes:
            start = self.attack_start[player]
            spots = legal(_grid_around(start, self.reach[player], FINE_STEP_M))
            cost = np.linalg.norm(spots - start, axis=1) + route_costs(start, spots, self.defence_start, self.matchup[player])
            depth = spots[:, 0] - HOOP_X_M
            fits = (cost <= self.reach[player] + 1e-9) & (depth >= self.min_depth[player] - 1e-6)
            nearest = float(np.abs(spots[fits, 1]).min()) if fits.any() else abs(float(start[1]))
            self._lanes[player] = max(BACK_CENTRAL_M, nearest + BACK_CENTRAL_SLACK_M)
        return self._lanes[player]

    def _try_exact(self, player: int):
        return self._try(player, self.attack_end[[player]])

    def run(self) -> None:
        order = sorted(range(self.n_attack), key=lambda i: {ROLE_REBOUND: 0, ROLE_BALANCE: 1}.get(self.roles[i], 2))
        for _ in range(MAX_SWEEPS):
            moved = False
            for player in order:
                base, _, _, _ = self._try_exact(player)
                if not np.isfinite(base):
                    # The assigned spot breaks a rule (a teammate too close at release): any legal spot beats it.
                    base = -np.inf
                coarse = _grid_around(self.attack_start[player], self.reach[player], COARSE_STEP_M)
                net, spot, friction, defence = self._try(player, np.vstack([coarse, self.attack_end[[player]]]))
                if spot is None:
                    continue
                for radius, step in ((COARSE_STEP_M, FINE_STEP_M), (FINE_STEP_M, FINEST_STEP_M)):
                    fine = _grid_around(spot, radius, step)
                    fine_net, fine_spot, fine_friction, fine_defence = self._try(player, np.vstack([fine, spot[None, :]]))
                    if fine_spot is not None and fine_net >= net:
                        net, spot, friction, defence = fine_net, fine_spot, fine_friction, fine_defence
                if net > base + MIN_GAIN and np.linalg.norm(spot - self.attack_end[player]) > 1e-6:
                    self.attack_end[player] = spot
                    if self.roles[player] == ROLE_REBOUND:
                        self.friction[player] = friction
                    if defence is not None:
                        self.defence_end[self.guarded_by[player]] = defence
                    moved = True
            if not moved:
                break


def refine_plan(
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defenders: pd.DataFrame,
    table: list[list[float]],
    value: float,
    velocities: dict[int, np.ndarray] | None = None,
) -> tuple[pd.DataFrame, pd.DataFrame, float, dict]:
    """Move every attacker to the spot worth most net points, within the edit rules.

    Returns the refined plan and defenders, the fitted contest's chance and the
    plan priced in points per miss, with crashers and players back counted by
    position.
    """
    recommendations, defenders = edit_rules(recommendations, defenders)
    if surface.empty or "mass" not in surface.columns:
        chance = simulated_offensive_rebound_probability(surface, recommendations, defenders) if not surface.empty else 0.0
        crashers, back = position_counts(recommendations[["x_target", "y_target"]].to_numpy(dtype=float))
        return recommendations, defenders, chance, price(chance, crashers, back, table, value)
    search = _Search(surface, recommendations, defenders, table, value, velocities or {})
    search.run()
    recommendations = recommendations.copy()
    defenders = defenders.copy()
    recommendations["x_target"], recommendations["y_target"] = search.attack_end[:, 0], search.attack_end[:, 1]
    recommendations["distance_m"] = np.linalg.norm(search.attack_end - search.attack_start, axis=1)
    recommendations["x_mid"] = (search.attack_start[:, 0] + search.attack_end[:, 0]) / 2
    recommendations["y_mid"] = (search.attack_start[:, 1] + search.attack_end[:, 1]) / 2
    recommendations["distance_label"] = [f"{value:.1f} m" for value in recommendations["distance_m"]]
    active = recommendations["role"].eq(ROLE_REBOUND).to_numpy()
    recommendations["contact_cost_m"] = np.where(active, search.friction, recommendations["contact_cost_m"])
    if "reason" in recommendations.columns:
        rims = np.hypot(search.attack_end[:, 0] - HOOP_X_M, search.attack_end[:, 1])
        recommendations["reason"] = [
            f"Takes the long rebound {rim:.1f} m from the rim." if role == ROLE_BALANCE else reason
            for role, reason, rim in zip(recommendations["role"], recommendations["reason"], rims)
        ]
    defenders["x_target"], defenders["y_target"] = search.defence_end[:, 0], search.defence_end[:, 1]
    defenders["distance_m"] = np.linalg.norm(search.defence_end - search.defence_start, axis=1)
    chance = simulated_offensive_rebound_probability(surface, recommendations, defenders)
    crashers, back = position_counts(search.attack_end)
    return recommendations, defenders, chance, price(chance, crashers, back, table, value)
