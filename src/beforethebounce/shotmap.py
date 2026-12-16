"""Shot map: a free shot, a five-on-five setup and the modeled best response.

Unlike Real play and Play Designer, no tracked play is involved. The user
places the shot and, if they like, every other attacker and defender at
release. The module returns

* the landing heatmap of similar historical misses (the same kernel estimate
  Play Designer uses for a free coordinate),
* where each attacker should be when the ball reaches the rim, reachable from
  their release position in the ball's flight time: rebounders inside the
  crash radius, hold players at a balance spot 4.5-6m out and more central
  (long rebounds, and a short way back) and one or two players back,
* where each defender gets to in the same time, reacting to their attacker:
  boxing out a crasher, sinking towards the rim off a hold player, staying in
  the paint off a player who runs back,
* the modeled offensive-rebound chance (the fitted rebound contest, credited
  with each player's approach from release, integrated over the heatmap) and
  the rival transition points observed with as many crashers and players back,
* the same for every number of players at the rim, and the number
  recommended: the fewest within two points per 100 misses of the best among
  the plans that keep at least one player back. Three or four may crash,
  depending on whether the shooter gets back, holds or is already at the rim.

The number of rebounders counts everyone at the rim, the shooter included.
The shooter is never sent, though: having just landed from the shot, they move
at most `SHOOTER_STEP_M`, so they are at the rim only after a close shot, and
then the user's number sends one teammate fewer. A shooter on a wing or
in the corner holds; one shooting from the top, beyond `SHOOTER_BACK_MIN_M`, is
the natural player to get back (both rules shared with Real play, in `landing`).

Players run as little as the plan allows: every meter must buy
`MOVE_PENALTY_PER_M` of rebound chance, and the chosen spots go to the
teammates with the shortest runs, so two players never swap places across the
court. Arriving in motion keeps the full credit the fitted contest gives it.

All of it is a modeled counterfactual for a generic shot, not a description of
any observed play.
"""

from __future__ import annotations

import itertools
import math

import numpy as np
import pandas as pd

from .contest import contest_features, load_coefficients, win_probabilities
from .designer import classify_shot
from .kinematics import DEFENDER_EXTRA_REACTION_S, MAX_SPEED_M_S
from .landing import (
    HOOP_X_M, SHOOTER_BACK_MIN_M, SHOOTER_STEP_M, clear_of_the_rim, defender_answer, estimate_landing_surface_at,
    estimated_rim_arrival_s, shooter_can_get_back,
)
from .opportunities import EVIDENCE_MAX_REBOUNDERS, NET_GAP, PREFERRED_MAX, PREFERRED_MIN
from .refine import route_costs

BASELINE_X_M = -14.325
HALF_WIDTH_M = 7.62
HOOP = (HOOP_X_M, 0.0)
# An attacker within this distance of the rim when the ball reaches it is a
# crasher, as in the evidence screen.
CRASH_RADIUS_M = 4.0
# A player starting from a standstill covers about three quarters of what top
# speed would give over the ball's flight.
ACCELERATION_SHARE = 0.75
# A player back heads for this spot, this far from the rim along the court: a
# step above the top of the arc, past the three-point line.
SAFETY_DEPTH_M = 8.0
# Two rebounders stay at least this far apart, as in Real play.
MIN_SEPARATION_M = 1.5
# The heatmap uses only misses shot within this distance of the shot (more only
# where fewer than 20 are there), so it describes this spot, not the whole half.
ORIGIN_RADIUS_M = 2.5
# A hold player does not stay parked on the perimeter: they move to a balance
# spot this far from the rim, part of the way towards the middle, where long
# rebounds fall and the way back is short.
HOLD_DEPTHS_M = (4.6, 5.3, 6.0)
HOLD_CENTERING = (0.35, 0.55, 0.75)
# Running costs: each meter a teammate runs must buy this much rebound chance,
# so the closest player takes a spot unless a farther one is clearly better.
MOVE_PENALTY_PER_M = 0.02
# A rebounder and a hold teammate swap jobs when that cuts the running and
# costs less rebound chance than the model can tell apart.
SWAP_TOLERANCE = 0.02
# Off a hold player, the defender sinks this share of the way to the rim.
HOLD_SINK_SHARE = 0.35
# Off a player who runs back, the defender stays in the paint as help.
SAG_SHARE = 0.4
# Two defenders never end closer than this: bodies, not points.
DEFENDER_SPACING_M = 1.0
# The chosen spots go to whoever wins most rebound with them; among hands
# within this much rebound chance of the best, the one with least running.
ASSIGN_TOLERANCE = 0.01
# The recommendation picks as Real play does (opportunities.py): the most net
# points per miss, the fewest at the rim among plans within NET_GAP of it, and
# never more at the rim than the games show (EVIDENCE_MAX_REBOUNDERS).
NEAR_BEST_NET = NET_GAP
# Rebounders stand on the landing cells that hold this share of the misses,
# within this gap of one, and no further behind the rim than this.
HEAT_COVER_SHARE = 0.75
HEAT_GAP_M = 0.5
BEHIND_RIM_M = 0.0
# The likeliest spot: misses within this distance of a cell count towards it,
# and a rebounder this close to it covers it.
PEAK_SMOOTHING_M = 0.8
PEAK_COVERED_M = 1.0
# A run may not cross a teammate's, nor end this close to their path.
PATH_CLEARANCE_M = 1.3
# Keep one back: a recommended plan never leaves the floor empty behind the crash.
MIN_RECOMMENDED_BACK = 1
# Shots closer than this are close shots, as in the evidence screen.
CLOSE_SHOT_M = 3.0
# The calibration keeps the contest's chance where the data has most plays.
CALIBRATION_ANCHOR_CRASHERS = 2

# A spread half-court setup, relative to the rim: corners, wings and top.
DEFAULT_SPOTS = (
    (BASELINE_X_M + 0.7, 6.8), (BASELINE_X_M + 0.7, -6.8),
    (HOOP_X_M + 4.6, 5.2), (HOOP_X_M + 4.6, -5.2), (HOOP_X_M + 7.3, 0.0),
)
DEFENDER_GAP_M = 1.2


def _toward(point, target, distance: float) -> tuple[float, float]:
    gap = math.dist(point, target)
    if gap <= distance or gap < 1e-9:
        return float(target[0]), float(target[1])
    share = distance / gap
    return float(point[0] + share * (target[0] - point[0])), float(point[1] + share * (target[1] - point[1]))


def _central(start, spot) -> tuple[float, float]:
    """A get-back spot that never takes the player nearer a sideline than they started."""
    limit = abs(float(start[1]))
    return float(spot[0]), float(math.copysign(min(abs(float(spot[1])), limit), float(spot[1])))


def _clamp(point) -> tuple[float, float]:
    return (
        float(np.clip(point[0], BASELINE_X_M + 0.2, -0.2)),
        float(np.clip(point[1], -HALF_WIDTH_M + 0.2, HALF_WIDTH_M - 0.2)),
    )


def default_setup(shot: tuple[float, float]) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
    """Four teammates on the spread spots farthest from the shooter, and a defender on each attacker.

    Returns (teammates, defenders); defenders[0] guards the shooter and
    defenders[i] guards teammate i.
    """
    spots = sorted(DEFAULT_SPOTS, key=lambda spot: math.dist(spot, shot))[1:]
    attackers = [shot, *spots]
    defenders = [clear_of_the_rim(*_toward(player, HOOP, DEFENDER_GAP_M)) for player in attackers]
    return list(spots), defenders


def _shot_type_near(choices: pd.DataFrame, x_m: float, y_m: float, three: bool) -> str:
    shots = choices[choices["shooter"] == 1]
    shots = shots[shots["three"].astype(bool) == bool(three)]
    gap = np.hypot(shots["shot_x_m"] - x_m, shots["shot_y_m"] - y_m)
    near = shots.loc[gap <= 2.0, "shot_type"]
    if len(near):
        return str(near.value_counts().idxmax())
    return "catchAndShoot" if three else "layup"


def _rebound_spots() -> np.ndarray:
    points = []
    for x in np.arange(HOOP_X_M - 1.4, HOOP_X_M + CRASH_RADIUS_M + 0.01, 0.4):
        for y in np.arange(-CRASH_RADIUS_M, CRASH_RADIUS_M + 0.01, 0.4):
            if math.hypot(x - HOOP_X_M, y) <= CRASH_RADIUS_M and x >= BASELINE_X_M + 0.3:
                points.append(clear_of_the_rim(x, y))
    return np.unique(np.round(np.array(points), 2), axis=0)


def _step_spots(start, radius: float) -> np.ndarray:
    """Candidate spots within `radius` of a player, kept clear of the rim."""
    points = [tuple(start)]
    for step in np.linspace(radius / 3, radius, 3):
        for degrees in range(0, 360, 30):
            angle = math.radians(degrees)
            points.append(clear_of_the_rim(*_clamp((start[0] + step * math.cos(angle), start[1] + step * math.sin(angle)))))
    return np.array(points)


class _Contest:
    """Modeled rebound chance of a plan: each player's release and rim positions, both teams."""

    def __init__(self, surface: pd.DataFrame):
        keep = surface["mass"].to_numpy(dtype=float)
        order = np.argsort(keep)[::-1]
        cumulative = np.cumsum(keep[order]) / max(float(keep.sum()), 1e-12)
        cells = order[: int(np.searchsorted(cumulative, 0.995)) + 1]
        self.cells = surface[["x_m", "y_m"]].to_numpy(dtype=float)[cells]
        self.mass = keep[cells] / keep[cells].sum()
        self.catch = surface["catch_s"].to_numpy(dtype=float)[cells] if "catch_s" in surface.columns else None
        self.coefficients = load_coefficients()

    def shares(self, attackers: list[dict], defenders: list[dict]) -> np.ndarray:
        """Share of the landing mass each attacker wins."""
        players = [*attackers, *defenders]
        start = np.array([player["start"] for player in players], dtype=float)
        end = np.array([player["end"] for player in players], dtype=float)
        is_defender = np.r_[np.zeros(len(attackers)), np.ones(len(defenders))]
        out = np.r_[[player["role"] == "retreat" for player in attackers], np.zeros(len(defenders), dtype=bool)]
        probabilities = win_probabilities(
            contest_features(start, end, is_defender, self.cells, None, self.coefficients.friction_distance_m, self.catch),
            self.coefficients,
            out,
        )
        return probabilities[: len(attackers)] @ self.mass


def _defender_end(defender_start, attacker: dict, reach: float, flight_s: float) -> tuple[float, float]:
    """Where a defender gets to by the time the ball reaches the rim, reacting to their attacker.

    Against a rebounder or a long rebounder, Real play's own rule
    (`landing.defender_answer`): they notice the run a moment late and close
    towards the spot between their man and the rim while the ball flies. They
    run at the attackers' pace, `reach`, less the measured 0.125 s they react
    after them, so a defender who starts goal-side keeps it as in the tracking.
    Off a player who gets back, they stay in the paint as help.
    """
    if attacker["role"] == "retreat" and math.dist(attacker["end"], HOOP) > CRASH_RADIUS_M:
        end = attacker["end"]
        target = clear_of_the_rim(HOOP_X_M + SAG_SHARE * (end[0] - HOOP_X_M), SAG_SHARE * end[1])
        return clear_of_the_rim(*_toward(defender_start, target, reach))
    return defender_answer(np.asarray(attacker["start"], dtype=float), np.asarray(defender_start, dtype=float),
                           np.asarray(attacker["end"], dtype=float), flight_s,
                           pursuit_m=reach * max(flight_s - DEFENDER_EXTRA_REACTION_S, 0.0) / max(flight_s, 1e-9))


def _spread(points: list[tuple[float, float]], spacing: float) -> list[tuple[float, float]]:
    """Push apart any two defenders closer than `spacing`, half each way, then keep them off the rim."""
    out = np.array(points, dtype=float)
    for _ in range(12):
        moved = False
        for i, j in itertools.combinations(range(len(out)), 2):
            gap = out[j] - out[i]
            length = float(np.linalg.norm(gap))
            if length >= spacing - 1e-6:
                continue
            direction = gap / length if length > 1e-9 else np.array([0.0, 1.0])
            push = 0.5 * (spacing - length) * direction
            out[i] -= push
            out[j] += push
            moved = True
        out = np.array([_clamp(clear_of_the_rim(*point)) for point in out])
        if not moved:
            break
    return [(float(x), float(y)) for x, y in out]


# Depth a get-back short of its spot gives up to run in towards the middle.
BACK_DEPTH_SLACK_M = 1.0

# Where a long rebound stands, as Real play's hold zone (refine.HOLD_RIM_M up to 6 m).
SHOOTER_HOLD_RIM_M = (4.5, 6.0)


class _Planner:
    def __init__(self, contest: _Contest, shot, teammates, defenders, reach: float, shooter_back: bool, flight_s: float = 1.2):
        self.contest = contest
        self.shot = tuple(shot)
        self.teammates = [tuple(point) for point in teammates]
        self.defender_starts = [tuple(point) for point in defenders]
        self.reach = reach
        self.flight_s = flight_s
        self.defender_array = np.array(self.defender_starts, dtype=float)
        self._matchups = {tuple(np.round(point, 4)): index for index, point in enumerate([self.shot, *self.teammates])}
        self.shooter_back = shooter_back
        everywhere = _rebound_spots()
        self.front_spots = everywhere[everywhere[:, 0] >= HOOP_X_M - BEHIND_RIM_M]
        self.rebound_spots = self._spots_on_the_heat(everywhere)
        self.peak = self._likeliest_spot()

    def _spots_on_the_heat(self, spots: np.ndarray) -> np.ndarray:
        """Rebound spots where the ball comes down: in front of the backboard and on the likeliest landing cells."""
        order = np.argsort(self.contest.mass)[::-1]
        cumulative = np.cumsum(self.contest.mass[order])
        hot = self.contest.cells[order[: int(np.searchsorted(cumulative, HEAT_COVER_SHARE)) + 1]]
        gap = np.min(np.hypot(spots[:, None, 0] - hot[None, :, 0], spots[:, None, 1] - hot[None, :, 1]), axis=1)
        keep = (spots[:, 0] >= HOOP_X_M - BEHIND_RIM_M) & (gap <= HEAT_GAP_M)
        return spots[keep] if keep.sum() >= 6 else spots[spots[:, 0] >= HOOP_X_M - BEHIND_RIM_M]

    def _likeliest_spot(self) -> tuple[float, float]:
        """The landing cell with the most misses within `PEAK_SMOOTHING_M`, the one the court labels most likely."""
        cells, mass = self.contest.cells, self.contest.mass
        gap = np.hypot(cells[:, None, 0] - cells[None, :, 0], cells[:, None, 1] - cells[None, :, 1])
        smoothed = (gap <= PEAK_SMOOTHING_M) @ mass
        x, y = cells[int(np.argmax(smoothed))]
        return clear_of_the_rim(float(x), float(y))

    def spots_for(self, start) -> np.ndarray:
        """The heat spots this player reaches in time, or, when none, any reachable spot in front of the rim."""
        reach = lambda spots: spots[self.run(start, spots) <= self.reach + 1e-6] if len(spots) else spots  # noqa: E731
        near = reach(self.rebound_spots)
        return near if len(near) else reach(self.front_spots)

    def run(self, start, spots) -> np.ndarray:
        """Meters each run costs: the straight line, the way round the defenders and a share of the contact, as in Real play."""
        start = np.asarray(start, dtype=float)
        spots = np.asarray(spots, dtype=float).reshape(-1, 2)
        matchup = self._matchups.get(tuple(np.round(start, 4)), -1)
        return np.linalg.norm(spots - start, axis=1) + route_costs(start, spots, self.defender_array, matchup)

    def reaches(self, start, spot) -> bool:
        return bool(self.run(start, [spot])[0] <= self.reach + 1e-6)

    def back_toward(self, start, spot) -> tuple[float, float]:
        """Getting back: the spot when it is in reach; otherwise as far up the court as the run allows.

        Cutting diagonally to a central spot that cannot be reached left a corner
        player in the lane, nearer a long rebound than back; straight up their
        own lane left them standing on the sideline. Short of the spot, they run
        back and in towards the middle: the most central run that gives up at
        most BACK_DEPTH_SLACK_M of the deepest one.
        """
        if self.reaches(start, spot):
            return float(spot[0]), float(spot[1])
        ends = [self.toward(start, (float(spot[0]), float(start[1]) + share * (float(spot[1]) - float(start[1]))))
                for share in np.linspace(0.0, 1.0, 11)]
        deepest = max(end[0] for end in ends)
        return min((end for end in ends if end[0] >= deepest - BACK_DEPTH_SLACK_M), key=lambda end: abs(end[1]))

    def toward(self, start, target) -> tuple[float, float]:
        """As far towards `target` as the run allows, going round the defenders."""
        if self.reaches(start, target):
            return float(target[0]), float(target[1])
        start_array, target_array = np.asarray(start, dtype=float), np.asarray(target, dtype=float)
        line = start_array + np.linspace(0.0, 1.0, 41)[:, None] * (target_array - start_array)
        ok = np.nonzero(self.run(start, line) <= self.reach + 1e-6)[0]
        point = line[ok[-1]] if len(ok) else start_array
        return float(point[0]), float(point[1])

    def defenders_for(self, attackers: list[dict]) -> list[dict]:
        ends = _spread([_defender_end(start, attacker, self.reach, self.flight_s) for start, attacker in zip(self.defender_starts, attackers)], DEFENDER_SPACING_M)
        return [{"start": start, "end": end} for start, end in zip(self.defender_starts, ends)]

    def best_hands(self, attackers: list[dict], movable: list[int]) -> list[dict]:
        """Hand the chosen spots to the teammates who win most rebound with them; among near ties, the least running.

        Usually every hand wins about the same and the shortest runs take the
        spots, so the nearest players fill the heat. A player their defender
        shuts out gives way to a free teammate even if that one runs further.
        """
        if len(movable) < 2:
            return attackers
        spots = [(attackers[index]["end"], attackers[index]["role"]) for index in movable]
        fits = {(index, choice): self.reaches(attackers[index]["start"], spots[choice][0]) for index in movable for choice in range(len(spots))}
        options = []
        for order in itertools.permutations(range(len(spots))):
            if not all(fits[index, choice] for index, choice in zip(movable, order)):
                continue
            trial = [*attackers]
            for index, choice in zip(movable, order):
                trial[index] = {**attackers[index], "end": spots[choice][0], "role": spots[choice][1]}
            running = sum(math.dist(trial[index]["start"], trial[index]["end"]) ** 2 for index in movable)
            options.append((self.chance(trial)[0], running, trial))
        if not options:
            return attackers
        top = max(option[0] for option in options)
        return min((option for option in options if option[0] >= top - ASSIGN_TOLERANCE), key=lambda option: option[1])[2]

    def chance(self, attackers: list[dict]) -> tuple[float, np.ndarray, list[dict]]:
        defenders = self.defenders_for(attackers)
        won = self.contest.shares(attackers, defenders)
        return float(won.sum()), won, defenders

    def shooter_end(self) -> tuple[float, float]:
        """The best spot within one step of the release, the teammates at their release spots."""
        if not hasattr(self, "_shooter_end"):
            attackers = [{"role": "hold", "start": self.shot, "end": self.shot, "shooter": True}]
            attackers += [{"role": "hold", "start": point, "end": point, "shooter": False} for point in self.teammates]
            best_end, best_value = self.shot, -1.0
            release_rim = math.dist(self.shot, HOOP)
            for spot in _step_spots(self.shot, SHOOTER_STEP_M):
                # A step towards the rim or along the arc, never away from the play.
                if math.dist(spot, HOOP) > release_rim + 0.05:
                    continue
                trial = [{**attackers[0], "end": (float(spot[0]), float(spot[1]))}, *attackers[1:]]
                value = self.chance(trial)[0]
                # Only a step that adds something worth saying (half a point of chance).
                if value > best_value + (0.005 if best_value >= 0 else 0.0):
                    best_end, best_value = trial[0]["end"], value
            self._shooter_end = best_end
        return self._shooter_end

    def _rough_balance(self, start) -> tuple[float, float]:
        angle = math.atan2(start[1], start[0] - HOOP_X_M) * (1 - HOLD_CENTERING[1])
        target = (HOOP_X_M + HOLD_DEPTHS_M[1] * math.cos(angle), HOLD_DEPTHS_M[1] * math.sin(angle))
        return _clamp(self.toward(start, target))

    def _balance_spot(self, attackers: list[dict], index: int) -> tuple[float, float] | None:
        """The hold spot that adds most: 4.5-6m out, more central than the release, off the crash zone."""
        start = attackers[index]["start"]
        angle = math.atan2(start[1], start[0] - HOOP_X_M)
        best, best_value = None, -math.inf
        for depth in HOLD_DEPTHS_M:
            for centering in HOLD_CENTERING:
                target_angle = angle * (1 - centering)
                target = (HOOP_X_M + depth * math.cos(target_angle), depth * math.sin(target_angle))
                spot = _clamp(self.toward(start, target))
                if math.dist(spot, HOOP) < CRASH_RADIUS_M + 0.5:  # as refine.HOLD_RIM_M
                    continue
                if any(math.dist(spot, other["end"]) < MIN_SEPARATION_M for position, other in enumerate(attackers) if position != index):
                    continue
                trial = [*attackers]
                trial[index] = {**attackers[index], "end": spot}
                value = self.chance(trial)[0] - MOVE_PENALTY_PER_M * math.dist(start, spot)
                if value > best_value:
                    best, best_value = spot, value
        return best

    def _open_spots(self, attackers: list[dict], index: int) -> list[tuple[float, float]]:
        """Spots a hold teammate reaches that keep clear of the rebounders and of their runs."""
        start = attackers[index]["start"]
        out = []
        for spot in self.spots_for(start):
            if not self.reaches(start, spot):
                continue
            if any(math.dist(spot, other["end"]) < MIN_SEPARATION_M for other in attackers if other["role"] == "rebound"):
                continue
            if any(_crosses(start, spot, other["start"], other["end"], PATH_CLEARANCE_M) for other in attackers[1:] if other["role"] == "rebound"):
                continue
            out.append((float(spot[0]), float(spot[1])))
        return out

    def _pick_rebounders(self, attackers: list[dict], sent: int, constrained_first: bool) -> list[dict] | None:
        for _ in range(sent):
            free = [index for index in range(1, 5) if attackers[index]["role"] == "hold"]
            options = {index: self._open_spots(attackers, index) for index in free}
            if constrained_first:
                open_ones = [index for index in free if options[index]]
                if not open_ones:
                    return None
                fewest = min(len(options[index]) for index in open_ones)
                options = {index: spots for index, spots in options.items() if len(spots) == fewest}
            best, best_value = None, -math.inf
            for index, spots in options.items():
                start = attackers[index]["start"]
                for spot in spots:
                    trial = [*attackers]
                    trial[index] = {**attackers[index], "role": "rebound", "end": spot}
                    value = self.chance(trial)[0] - MOVE_PENALTY_PER_M * math.dist(start, spot)
                    if value > best_value:
                        best, best_value = trial, value
            if best is None:
                return None
            attackers = best
        return attackers

    def plan(self, rebounders: int) -> list[dict] | None:
        """Attackers in fixed order (shooter first) with `rebounders` at the rim, shooter included, or None."""
        shooter_end = self.shot if self.shooter_back else self.shooter_end()
        shooter_crashes = not self.shooter_back and math.dist(shooter_end, HOOP) <= CRASH_RADIUS_M
        sent = rebounders - int(shooter_crashes)
        if sent < 0 or sent > len(self.teammates):
            return None
        available = len(self.teammates) - sent + (1 if self.shooter_back else 0)
        back = 0 if available == 0 else 2 if available >= 4 else 1
        side = 1.0 if self.shot[1] >= 0 else -1.0
        safety = [(HOOP_X_M + SAFETY_DEPTH_M, 0.0), (HOOP_X_M + SAFETY_DEPTH_M - 0.8, -3.2 * side)]

        attackers: list[dict] = [{
            "role": "rebound" if shooter_crashes else "hold", "start": self.shot, "end": shooter_end, "shooter": True,
        }]
        attackers += [{"role": "hold", "start": point, "end": point, "shooter": False} for point in self.teammates]
        # Who gets back: a shooter facing the play first, then the deepest teammates.
        back_order = ([0] if self.shooter_back else []) + sorted(range(1, 5), key=lambda index: -attackers[index]["start"][0])
        for spot, index in zip(safety, back_order[:back]):
            # Back towards the middle, never out to a sideline; the shooter only takes a step or two.
            start, spot = attackers[index]["start"], _central(attackers[index]["start"], spot)
            end = _toward(start, spot, SHOOTER_STEP_M) if index == 0 else self.back_toward(start, spot)
            attackers[index] = {**attackers[index], "role": "retreat", "end": end}

        # While rebounders are chosen, the others already stand where a hold
        # player goes, so a teammate under the rim is not counted twice: as
        # a rebounder in all but name, then moved out.
        for index in range(1, 5):
            if attackers[index]["role"] == "hold":
                attackers[index] = {**attackers[index], "end": self._rough_balance(attackers[index]["start"])}

        # The likeliest landing spot goes first, to the nearest teammate who gets
        # there, unless the shooter already stands on it. A coach's first rule.
        covered = attackers[0]["role"] == "rebound" and math.dist(attackers[0]["end"], self.peak) <= PEAK_COVERED_M
        if sent >= 1 and not covered:
            free = [index for index in range(1, 5) if attackers[index]["role"] == "hold"]
            nearest = min(free, key=lambda index: math.dist(attackers[index]["start"], self.peak), default=None)
            if nearest is not None:
                end = clear_of_the_rim(*self.toward(attackers[nearest]["start"], self.peak))
                if math.dist(end, HOOP) <= CRASH_RADIUS_M:
                    attackers[nearest] = {**attackers[nearest], "role": "rebound", "end": end, "peak": True}
                    sent -= 1

        # Rebounders one at a time: the teammate and reachable spot that add the most.
        # When that leaves the last one nowhere to go, the teammate with the
        # fewest open spots picks first instead.
        chosen = self._pick_rebounders(attackers, sent, constrained_first=False)
        if chosen is None:
            chosen = self._pick_rebounders(attackers, sent, constrained_first=True)
        if chosen is None:
            return None
        attackers = chosen

        # Hold teammates leave the corners and the paint for a balance spot. One
        # who cannot get out of the crash zone in time makes this number impossible.
        for index in range(1, 5):
            if attackers[index]["role"] != "hold":
                continue
            spot = self._balance_spot(attackers, index)
            if spot is None:
                return None
            attackers[index] = {**attackers[index], "end": spot}
        attackers = self._fewer_runs(attackers)
        return self.best_hands(attackers, [index for index in range(1, 5) if attackers[index]["role"] in ("rebound", "hold") and not attackers[index].get("peak")])

    def plan_with_roles(self, roles: list[str]) -> list[dict]:
        """The coach's own roles, shooter first: each player does the chosen job as well as the flight allows.

        Rebounders take the reachable spots that add most, one at a time; hold
        players go to a balance spot (or stay put when none is reachable);
        players getting back run to the safety spots, deepest first.
        """
        side = 1.0 if self.shot[1] >= 0 else -1.0
        safety = [(HOOP_X_M + SAFETY_DEPTH_M, 0.0), (HOOP_X_M + SAFETY_DEPTH_M - 0.8, -3.2 * side), (HOOP_X_M + SAFETY_DEPTH_M + 1.5, 3.2 * side)]
        starts = [self.shot, *self.teammates]
        attackers = [
            {"role": "hold", "start": start, "end": start if index == 0 else self._rough_balance(start), "shooter": index == 0}
            for index, start in enumerate(starts)
        ]
        backs = sorted((index for index, role in enumerate(roles) if role == "retreat"), key=lambda index: -starts[index][0])
        for spot, index in zip(safety * 2, backs):
            # The shooter only takes a step or two, whatever the coach asks of them.
            spot = _central(starts[index], spot)
            end = _toward(starts[index], spot, SHOOTER_STEP_M) if index == 0 else self.back_toward(starts[index], spot)
            attackers[index] = {**attackers[index], "role": "retreat", "end": end}
        if roles[0] == "hold":
            # A long rebound for the shooter too: a step or two into the 4.5-6 m band, along their line to the rim.
            rim = math.dist(self.shot, HOOP)
            if rim > 1e-9:
                wanted = min(max(rim, SHOOTER_HOLD_RIM_M[0]), SHOOTER_HOLD_RIM_M[1])
                spot = (HOOP[0] + (self.shot[0] - HOOP[0]) * wanted / rim, HOOP[1] + (self.shot[1] - HOOP[1]) * wanted / rim)
                attackers[0] = {**attackers[0], "end": clear_of_the_rim(*_toward(self.shot, spot, SHOOTER_STEP_M))}
        if roles[0] == "rebound":
            end = self.shooter_end()
            if math.dist(end, HOOP) > CRASH_RADIUS_M:
                end = clear_of_the_rim(*_toward(self.shot, HOOP, SHOOTER_STEP_M))
            attackers[0] = {**attackers[0], "role": "rebound", "end": end}
        # As in the model's plan: the likeliest spot to the nearest rebounder,
        # then, one at a time, the rebounder and spot that add the most.
        waiting = [index for index in range(1, 5) if roles[index] == "rebound"]
        for index in waiting:
            attackers[index] = {**attackers[index], "end": self._rough_balance(starts[index])}
        covered = attackers[0]["role"] == "rebound" and math.dist(attackers[0]["end"], self.peak) <= PEAK_COVERED_M
        if waiting and not covered:
            nearest = min(waiting, key=lambda index: math.dist(starts[index], self.peak))
            end = clear_of_the_rim(*self.toward(starts[nearest], self.peak))
            if math.dist(end, HOOP) <= CRASH_RADIUS_M:
                attackers[nearest] = {**attackers[nearest], "role": "rebound", "end": end, "peak": True}
                waiting.remove(nearest)
        while waiting:
            best, best_value = None, -math.inf
            for index in waiting:
                start = starts[index]
                for spot in self.spots_for(start):
                    if any(math.dist(spot, other["end"]) < MIN_SEPARATION_M for other in attackers if other["role"] == "rebound"):
                        continue
                    if any(_crosses(start, spot, other["start"], other["end"], PATH_CLEARANCE_M) for other in attackers[1:] if other["role"] == "rebound"):
                        continue
                    trial = [*attackers]
                    trial[index] = {**attackers[index], "role": "rebound", "end": (float(spot[0]), float(spot[1]))}
                    value = self.chance(trial)[0] - MOVE_PENALTY_PER_M * math.dist(start, spot)
                    if value > best_value:
                        best, best_value = (index, trial[index]), value
            if best is None:
                # No free spot left that keeps the spacing: the rest head for the rim.
                for index in waiting:
                    attackers[index] = {**attackers[index], "role": "rebound", "end": clear_of_the_rim(*self.toward(starts[index], HOOP))}
                break
            attackers[best[0]] = best[1]
            waiting.remove(best[0])
        for index in (index for index in range(1, 5) if roles[index] == "hold"):
            spot = self._balance_spot(attackers, index)
            attackers[index] = {**attackers[index], "end": spot if spot is not None else starts[index]}
        # Spots go to whoever wins most with them, the roles the coach set unchanged.
        for role in ("rebound", "hold"):
            attackers = self.best_hands(attackers, [index for index in range(1, 5) if roles[index] == role and not attackers[index].get("peak")])
        return attackers

    def _fewer_runs(self, attackers: list[dict]) -> list[dict]:
        """Swap a rebounder with a hold teammate who is nearer the spot, while the chance holds up."""
        running = lambda plan: sum(math.dist(p["start"], p["end"]) ** 2 for p in plan[1:])  # noqa: E731
        base = self.chance(attackers)[0]
        improved = True
        while improved:
            improved = False
            for crasher in range(1, 5):
                for holder in range(1, 5):
                    if attackers[crasher]["role"] != "rebound" or attackers[crasher].get("peak") or attackers[holder]["role"] != "hold":
                        continue
                    trial = [*attackers]
                    trial[crasher] = {**attackers[crasher], "role": "hold", "end": self._rough_balance(attackers[crasher]["start"])}
                    if math.dist(trial[crasher]["end"], HOOP) < CRASH_RADIUS_M:
                        continue
                    # The holder takes the rebound spot that suits them best, not the old one.
                    start, best_spot, best_score = attackers[holder]["start"], None, -math.inf
                    for spot in self.spots_for(start):
                        if not self.reaches(start, spot):
                            continue
                        if any(math.dist(spot, other["end"]) < MIN_SEPARATION_M for position, other in enumerate(trial) if position != holder and other["role"] == "rebound"):
                            continue
                        trial[holder] = {**attackers[holder], "role": "rebound", "end": (float(spot[0]), float(spot[1]))}
                        score = self.chance(trial)[0] - MOVE_PENALTY_PER_M * math.dist(start, spot)
                        if score > best_score:
                            best_spot, best_score = trial[holder]["end"], score
                    if best_spot is None:
                        continue
                    trial[holder] = {**attackers[holder], "role": "rebound", "end": best_spot}
                    better = self._balance_spot(trial, crasher)
                    if better is None:
                        continue
                    trial[crasher] = {**trial[crasher], "end": better}
                    value = self.chance(trial)[0]
                    if value >= base - SWAP_TOLERANCE and running(trial) < running(attackers) - 1e-6:
                        attackers, base, improved = trial, value, True
        return attackers


# A transition cell measured on fewer misses than this is too thin to price a plan.
MIN_TRANSITION_SHOTS = 10


def _transition_points(grid: list[dict], crashers: int, back: int) -> tuple[float | None, int]:
    """Rival transition points per lost rebound for this many crashers and players back.

    Another player back never makes the break more dangerous, so a cell reads the
    lowest value among the reliable cells with the same crashers and as many or
    fewer back. That also stands in for thin cells: three crashers with two back
    holds two misses in the ten games.
    """
    crashers_label = "0-1" if crashers <= 1 else "2" if crashers == 2 else "3+"
    backs = ("0", "1", "2+")[: min(max(back, 0), 2) + 1]
    rows = [
        item for item in grid
        if item["crashers"] == crashers_label and item["back"] in backs and int(item["shots"]) >= MIN_TRANSITION_SHOTS
    ]
    if not rows:
        return None, 0
    row = min(rows, key=lambda item: float(item["quick_points"]))
    return float(row["quick_points"]), int(row["shots"])


def _crosses(a, b, c, d, clearance: float = 0.0) -> bool:
    """Whether the runs a-b and c-d cross, or pass closer than `clearance`: teammates getting in each other's way."""
    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    if side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0:
        return True
    if clearance <= 0:
        return False
    def to_segment(p, q, r):
        qx, qy = q[0] - p[0], q[1] - p[1]
        length = qx * qx + qy * qy
        t = 0.0 if length < 1e-12 else max(0.0, min(1.0, ((r[0] - p[0]) * qx + (r[1] - p[1]) * qy) / length))
        return math.hypot(r[0] - p[0] - t * qx, r[1] - p[1] - t * qy)
    return min(to_segment(a, b, d), to_segment(c, d, b)) < clearance


def _job(player: dict, peak) -> str:
    """One word for what the player is told to do, for the roster."""
    if player["role"] == "retreat":
        return "safety"
    if player["role"] == "rebound":
        return "peak" if player.get("peak") or math.dist(player["end"], peak) <= PEAK_COVERED_M else "crash"
    return "step" if player["shooter"] else "balance"


def _logit(p: float) -> float:
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def _calibrate(chances: dict[int, float], slope: float | None, anchor_logit: float | None = None, offset: float = 0.0) -> dict[int, float]:
    """Give each extra crasher the observed lift in log-odds.

    Without `anchor_logit` the contest's own level at two crashers is kept.
    With it, the level is the observed one: two crashers get `anchor_logit`
    (the observed rate for this kind of shot) plus `offset`, how much better or
    worse the user's setup is than the default one in the contest.
    """
    if slope is None or len(chances) < 2:
        return dict(chances)
    if anchor_logit is not None:
        calibrated = {count: 1 / (1 + math.exp(-(anchor_logit + offset + slope * (count - CALIBRATION_ANCHOR_CRASHERS)))) for count in chances}
        return _beyond_the_data(calibrated, chances)
    counts = sorted(count for count in chances if count >= 1) or sorted(chances)
    if len(counts) >= 2:
        xs = np.array(counts, dtype=float)
        ys = np.array([_logit(chances[count]) for count in counts])
        model_slope = float(np.polyfit(xs, ys, 1)[0])
    else:
        model_slope = 0.0
    anchor = CALIBRATION_ANCHOR_CRASHERS
    shift = slope - model_slope
    calibrated = {count: 1 / (1 + math.exp(-(_logit(chance) + shift * (count - anchor)))) for count, chance in chances.items()}
    return _beyond_the_data(calibrated, chances)


# The observed lift per crasher is measured from 0-1 to 3+ crashers; past three
# the games have too few plays to say more, so it stops there.
OBSERVED_LIFT_MAX_CRASHERS = EVIDENCE_MAX_REBOUNDERS


def _beyond_the_data(calibrated: dict[int, float], chances: dict[int, float]) -> dict[int, float]:
    """Past `OBSERVED_LIFT_MAX_CRASHERS`, an extra crasher adds only what the contest says they add."""
    top = OBSERVED_LIFT_MAX_CRASHERS
    if top not in calibrated:
        return calibrated
    out = dict(calibrated)
    for count in chances:
        if count > top:
            out[count] = 1 / (1 + math.exp(-(_logit(calibrated[top]) + _logit(chances[count]) - _logit(chances[top]))))
    return out


def shot_map(
    choices: pd.DataFrame,
    x_m: float,
    y_m: float,
    quick_strike_grid: list[dict],
    rebound_value: float,
    teammates: list[tuple[float, float]] | None = None,
    defenders: list[tuple[float, float]] | None = None,
    rebounders: int | None = None,
    crasher_logit_slope: float | None = None,
    observed_logit_at_two: dict[str, float] | None = None,
    roles: list[str] | None = None,
) -> dict:
    """The shot map payload; see the module docstring.

    `crasher_logit_slope` is the observed change in the log-odds of an
    offensive rebound per extra crasher (the evidence screen's crash cost). The
    fitted contest decides where everyone goes, but it splits the ball among
    more crashers without adding much: each crasher brings their defender. With
    a slope, the chance of each plan is recalibrated so one more crasher adds
    what it adds in the data, anchored at two crashers, the typical number.
    """
    shot = _clamp((x_m, y_m))
    default_teammates, default_defenders = default_setup(shot)
    teammates = [_clamp(point) for point in teammates] if teammates and len(teammates) == 4 else default_teammates
    if defenders and len(defenders) == 5:
        defenders = [_clamp(point) for point in defenders]
    elif teammates is not default_teammates:
        # Edited attackers without defenders: one on each, between them and the rim.
        defenders = [clear_of_the_rim(*_toward(player, HOOP, DEFENDER_GAP_M)) for player in [shot, *teammates]]
    else:
        defenders = default_defenders

    shot_class = classify_shot(*shot)
    region = str(shot_class["region"])
    distance = float(shot_class["distance_m"])
    shot_type = _shot_type_near(choices, shot[0], shot[1], bool(shot_class["three"]))
    surface, effective, _, evidence = estimate_landing_surface_at(
        choices, "", shot[0], shot[1], bool(shot_class["three"]), shot_type, region,
        max_origin_m=ORIGIN_RADIUS_M,
    )
    flight_s = estimated_rim_arrival_s(distance)
    reach = ACCELERATION_SHARE * MAX_SPEED_M_S * flight_s
    planner = _Planner(_Contest(surface), shot, teammates, defenders, reach, shooter_can_get_back(region, distance), flight_s)

    options, plans, contest_chance = [], {}, {}
    for count in range(6):
        attackers = planner.plan(count)
        if attackers is None:
            continue
        chance, won, defender_plan = planner.chance(attackers)
        plans[count] = (attackers, won, defender_plan)
        contest_chance[count] = chance
    shot_kind = "three" if shot_class["three"] else "close" if distance < CLOSE_SHOT_M else "mid"
    anchor = (observed_logit_at_two or {}).get(shot_kind)
    offset = 0.0
    if anchor is not None and (teammates != default_teammates or defenders != default_defenders):
        # An edited setup keeps the contest's verdict on it, relative to the default one.
        reference = _Planner(planner.contest, shot, default_teammates, default_defenders, reach, planner.shooter_back, flight_s)
        for count in (CALIBRATION_ANCHOR_CRASHERS, *sorted(plans)):
            mine, theirs = plans.get(count), reference.plan(count)
            if mine is not None and theirs is not None:
                offset = _logit(contest_chance[count]) - _logit(reference.chance(theirs)[0])
                break
    calibrated = _calibrate(contest_chance, crasher_logit_slope, anchor, offset)
    for count, (attackers, won, defender_plan) in plans.items():
        chance = calibrated[count]
        plans[count] = (attackers, won * (chance / max(contest_chance[count], 1e-9)), defender_plan)
        crashers = sum(player["role"] == "rebound" for player in attackers)
        back = sum(player["role"] == "retreat" for player in attackers)
        transition, support = _transition_points(quick_strike_grid, crashers, back)
        conceded = None if transition is None else (1.0 - chance) * transition
        options.append({
            "rebounders": count,
            "crashers": int(crashers),
            "back": int(back),
            "offensiveReboundChance": chance,
            "contestChance": contest_chance[count],
            "transitionPointsPerDefensiveRebound": transition,
            "transitionSupport": support,
            "transitionPointsPerMiss": conceded,
            "netPointsPerMiss": None if conceded is None else chance * rebound_value - conceded,
        })
    scored = [option for option in options if option["netPointsPerMiss"] is not None]
    realistic = [option for option in scored if option["back"] >= MIN_RECOMMENDED_BACK] or scored
    realistic = [option for option in realistic if option["rebounders"] <= EVIDENCE_MAX_REBOUNDERS] or realistic
    best_net = max(option["netPointsPerMiss"] for option in realistic)
    best_rebounders = max(scored, key=lambda option: option["netPointsPerMiss"])["rebounders"]
    recommended = min(
        (option for option in realistic if option["netPointsPerMiss"] >= best_net - NEAR_BEST_NET),
        # As in Real play: within half a point, two or three, then fewer.
        key=lambda option: (not PREFERRED_MIN <= option["rebounders"] <= PREFERRED_MAX, option["rebounders"]),
    )["rebounders"]
    shown = recommended if rebounders is None or rebounders not in plans else int(rebounders)
    attackers, won, defender_plan = plans[shown]
    custom = None
    if roles is not None:
        if len(roles) != 5 or any(role not in ("rebound", "hold", "retreat") for role in roles):
            raise ValueError("Roles need five entries, shooter first: rebound, hold or retreat.")
        # The coach's roles: the contest prices the plan, then the same calibration
        # as the plan with as many players at the rim.
        attackers = planner.plan_with_roles(list(roles))
        contest, won, defender_plan = planner.chance(attackers)
        crashers = sum(player["role"] == "rebound" for player in attackers)
        back = sum(player["role"] == "retreat" for player in attackers)
        level = next((count for count in sorted(calibrated, key=lambda count: abs(count - crashers))), None)
        chance = contest if level is None else 1 / (1 + math.exp(-(_logit(contest) + _logit(calibrated[level]) - _logit(contest_chance[level]))))
        won = won * (chance / max(contest, 1e-9))
        transition, support = _transition_points(quick_strike_grid, crashers, back)
        conceded = None if transition is None else (1.0 - chance) * transition
        custom = {
            "rebounders": int(crashers), "crashers": int(crashers), "back": int(back),
            "offensiveReboundChance": chance, "contestChance": contest,
            "transitionPointsPerDefensiveRebound": transition, "transitionSupport": support,
            "transitionPointsPerMiss": conceded,
            "netPointsPerMiss": None if conceded is None else chance * rebound_value - conceded,
        }

    relative = surface["relative_probability"].to_numpy(dtype=float)
    visible = relative >= 0.03
    point = lambda value: [round(float(value[0]), 3), round(float(value[1]), 3)]  # noqa: E731
    return {
        "shot": {
            "x": shot[0], "y": shot[1],
            "three": bool(shot_class["three"]),
            "region": region,
            "distance": distance,
            "shotType": shot_type,
            "flightS": flight_s,
            "reachM": reach,
            "shooterCanGetBack": planner.shooter_back,
        },
        "evidence": {
            "effectiveSamples": int(effective), "nearbyShots": int(evidence["nearby_shots"]), "origins": evidence["origins"],
            "usedShots": int(evidence["used_shots"]), "radiusM": float(evidence["radius_m"]),
        },
        "heatmap": {
            "step": float(np.round(surface["x_m"].diff().abs().replace(0, np.nan).min(), 3)),
            "cells": np.round(np.c_[surface.loc[visible, ["x_m", "y_m"]].to_numpy(), relative[visible]], 3).tolist(),
        },
        "setup": {"teammates": [point(value) for value in teammates], "defenders": [point(value) for value in defenders]},
        "attackers": [
            {"role": player["role"], "shooter": bool(player["shooter"]), "start": point(player["start"]), "end": point(player["end"]), "reboundShare": float(share),
             "job": _job(player, planner.peak)}
            for player, share in zip(attackers, won)
        ],
        "defenders": [{"start": point(player["start"]), "end": point(player["end"])} for player in defender_plan],
        "rebounders": shown,
        "peak": point(planner.peak),
        "recommendedRebounders": int(recommended),
        "bestNetRebounders": int(best_rebounders),
        "shooterAtTheRim": bool(attackers[0]["role"] == "rebound"),
        "options": options,
        "custom": custom,
        "reboundValue": float(rebound_value),
        "evidenceCap": EVIDENCE_MAX_REBOUNDERS,
    }
