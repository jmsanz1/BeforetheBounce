import type { AnalysisPayload, Attacker, PlanPoints, Point } from "./types";
import { BASELINE, HOOP_X } from "./court";
import { contestProbabilities, type Contestant } from "./contest";

// Editing the plan: the coach moves where each attacker ends when the ball
// comes down. The reach, the way round defenders and the spacing mirror
// src/beforethebounce/refine.py, which moved the model's own plan to the spots
// worth most under the same rules. The model keeps each role in its zone; an
// edit does not: the player goes anywhere they reach and takes the role of
// the spot they end on.

const COURT_MARGIN = 0.15;
const HALF_WIDTH = 7.62;
const RIM_KEEP_OUT = 1.25;
const LANE_HALF_WIDTH = 2.45;
const PAINT_FRONT_X = -8.525;
export const CRASH_RADIUS_M = 4;
export const BACK_DEPTH_M = 6.75;
export const MIN_SEPARATION_M = 1.5;
// A defender is a body to go round, not a wall: only the straight line through
// them is closed. They slide into the way as the attacker comes, and still
// meet the run, so a share of the contact and paint costs stays. Mirrors refine.py.
export const DEFENDER_BODY_M = 0.6;
const DEFENDER_SLIDE = 0.3;
const DEFENDER_MAX_M = 1.8;
const ROUTE_COST_SHARE = 0.6;
// Release-time kinematics: src/beforethebounce/kinematics.py.
const REACTION_S = 0.12;
const BRAKING = 6.0;
const DEFENDER_EXTRA_REACTION_S = 0.125;
const ACCELERATION = 3.0;
const MAX_SPEED = 5.4;

export function clearOfTheRim(point: Point): Point {
  let [x, y] = point;
  if (x < HOOP_X && Math.abs(y) < LANE_HALF_WIDTH) x = HOOP_X;
  const offsetX = x - HOOP_X;
  const gap = Math.hypot(offsetX, y);
  if (gap >= RIM_KEEP_OUT) return [x, y];
  if (gap <= 1e-6) return [HOOP_X + RIM_KEEP_OUT, y];
  const scale = RIM_KEEP_OUT / gap;
  return [HOOP_X + offsetX * scale, y * scale];
}

const onCourt = (point: Point): Point => [
  Math.max(BASELINE + COURT_MARGIN, Math.min(-COURT_MARGIN, point[0])),
  Math.max(-HALF_WIDTH + COURT_MARGIN, Math.min(HALF_WIDTH - COURT_MARGIN, point[1])),
];
const legal = (point: Point) => clearOfTheRim(onCourt(point));
const rimGap = (point: Point) => Math.hypot(point[0] - HOOP_X, point[1]);
const depthOf = (point: Point) => point[0] - HOOP_X;
const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Meters lost when defenders can meet the route: mirrors _route_contact_costs in landing.py. */
export function contactCost(start: Point, target: Point, defenders: Point[], matchupIndex: number): number {
  const route: Point = [target[0] - start[0], target[1] - start[1]];
  const length = Math.max(Math.hypot(route[0], route[1]), 1e-9);
  let free = 1;
  defenders.forEach((defender, index) => {
    const progress = Math.max(0, Math.min(1, ((defender[0] - start[0]) * route[0] + (defender[1] - start[1]) * route[1]) / length ** 2));
    const intercept: Point = [start[0] + progress * route[0], start[1] + progress * route[1]];
    const defenderTravel = Math.hypot(defender[0] - intercept[0], defender[1] - intercept[1]);
    const attackerTravel = progress * length;
    const corridor = Math.exp(-0.5 * (defenderTravel / 1.15) ** 2);
    const arrival = Math.max(0, Math.min(1, (attackerTravel + 1 - defenderTravel) / 1.5));
    const pressure = corridor * arrival * (index === matchupIndex ? 1.25 : 1);
    free *= 1 - Math.max(0, Math.min(0.92, pressure));
  });
  return 0.9 * (1 - free);
}

/** Meters a hoop-side defender denies on the part of the route inside the paint: mirrors _paint_entry_resistance. */
export function paintCost(start: Point, target: Point, defenders: Point[], matchupIndex: number): number {
  const route: Point = [target[0] - start[0], target[1] - start[1]];
  const length = Math.hypot(route[0], route[1]);
  if (length <= 1e-9) return 0;
  const points = Array.from({ length: 9 }, (_, index): Point => [start[0] + route[0] * index / 8, start[1] + route[1] * index / 8]);
  const inside = points.filter(point => point[0] <= PAINT_FRONT_X && Math.abs(point[1]) <= LANE_HALF_WIDTH);
  if (!inside.length) return 0;
  const paintMeters = inside.length / points.length * length;
  const attackerHoop = rimGap(start);
  let free = 1;
  defenders.forEach((defender, index) => {
    const nearest = Math.min(...inside.map(point => gap(defender, point)));
    const hoopSide = Math.max(0, Math.min(1, (attackerHoop - rimGap(defender)) / 1.5));
    let pressure = hoopSide * Math.exp(-0.5 * (nearest / 1.3) ** 2);
    if (index === matchupIndex) pressure = Math.min(1, pressure * 1.3);
    free *= 1 - Math.max(0, Math.min(0.9, pressure));
  });
  return Math.min(paintMeters, 1.4) * (1 - free);
}

/**
 * Extra meters a run takes to go round the defenders standing on its straight
 * line, each a disc of DEFENDER_BODY_M: the shortest path hugs the disc between
 * the two tangents, wider by DEFENDER_SLIDE per meter the attacker runs to reach
 * them. A defender already touching either end shrinks to the gap.
 * Mirrors refine.detour_costs.
 */
export function detourCost(start: Point, target: Point, defenders: Point[]): number {
  const route: Point = [target[0] - start[0], target[1] - start[1]];
  const length = Math.hypot(route[0], route[1]);
  if (length <= 1e-9) return 0;
  let extra = 0;
  defenders.forEach(defender => {
    const fromStart = gap(start, defender), fromTarget = gap(target, defender);
    const radius = Math.min(DEFENDER_BODY_M + DEFENDER_SLIDE * fromStart, DEFENDER_MAX_M, fromStart - 0.01, fromTarget - 0.01);
    if (radius <= 0.05) return;
    const progress = Math.max(0, Math.min(1, ((defender[0] - start[0]) * route[0] + (defender[1] - start[1]) * route[1]) / length ** 2));
    const miss = Math.hypot(start[0] + progress * route[0] - defender[0], start[1] + progress * route[1] - defender[1]);
    if (miss >= radius) return;
    const cosine = ((start[0] - defender[0]) * (target[0] - defender[0]) + (start[1] - defender[1]) * (target[1] - defender[1])) / (fromStart * fromTarget);
    const angle = Math.acos(Math.max(-1, Math.min(1, cosine)));
    const arc = radius * Math.max(0, angle - Math.acos(radius / fromStart) - Math.acos(radius / fromTarget));
    const around = Math.sqrt(fromStart ** 2 - radius ** 2) + Math.sqrt(fromTarget ** 2 - radius ** 2) + arc;
    extra += Math.max(0, around - length);
  });
  return extra;
}

/** Meters a run loses to the defense: the way round plus a share of the contact and paint costs. Mirrors refine.route_costs. */
export function routeCost(start: Point, target: Point, defenders: Point[], matchupIndex: number): number {
  return detourCost(start, target, defenders) + ROUTE_COST_SHARE * (contactCost(start, target, defenders, matchupIndex) + paintCost(start, target, defenders, matchupIndex));
}

/** The role of the spot a player ends on: crash zone, long rebound, or back. */
export function roleAt(point: Point): "rebound" | "hold" | "retreat" {
  if (rimGap(point) < CRASH_RADIUS_M) return "rebound";
  return depthOf(point) > BACK_DEPTH_M ? "retreat" : "hold";
}

// ---------------------------------------------------------------- kinematics

/** Distance covered along a route in `time`, starting with momentum: kinematics.reach_m. */
function reachMeters(time: number, along: number, across: number, reaction: number): number {
  const v0 = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, along));
  const lateral = Math.abs(across);
  const coast = Math.min(time, reaction);
  let distance = v0 * coast;
  let remaining = Math.max(0, time - coast);
  // Then brake what does not help, harder than speeding up (kinematics.reach_m).
  const backwards = v0 < 0;
  const stop = (backwards ? Math.hypot(v0, lateral) : lateral) / BRAKING;
  const braking = Math.min(remaining, stop);
  const alongDecel = backwards ? -v0 / Math.max(stop, 1e-12) : 0;
  distance += v0 * braking + 0.5 * alongDecel * braking ** 2;
  const v1 = v0 + alongDecel * braking;
  remaining -= braking;
  const toCap = Math.max(0, (MAX_SPEED - v1) / ACCELERATION);
  const accelerating = Math.min(remaining, toCap);
  distance += v1 * accelerating + 0.5 * ACCELERATION * accelerating ** 2;
  distance += MAX_SPEED * Math.max(0, remaining - toCap);
  return Math.max(distance, 0);
}

/** Release velocity along and across the route: kinematics.route_components. */
function components(velocity: Point, start: Point, target: Point): [number, number] {
  const route: Point = [target[0] - start[0], target[1] - start[1]];
  const length = Math.hypot(route[0], route[1]);
  if (length <= 1e-9) return [0, 0];
  const unit: Point = [route[0] / length, route[1] / length];
  const along = unit[0] * velocity[0] + unit[1] * velocity[1];
  return [along, Math.hypot(velocity[0] - along * unit[0], velocity[1] - along * unit[1])];
}

/** Seconds to cover `distance`: kinematics.time_to_cover_s. */
function timeToCover(distance: number, along: number, across: number, reaction: number, horizon = 4): number {
  if (distance <= 1e-9) return 0;
  if (reachMeters(horizon, along, across, reaction) < distance) return horizon;
  let low = 0, high = horizon;
  for (let step = 0; step < 40; step += 1) {
    const middle = 0.5 * (low + high);
    if (reachMeters(middle, along, across, reaction) >= distance) high = middle; else low = middle;
  }
  return high;
}

/** landing._proportional_follow_position: the contested spot next to the man's target. */
function followTarget(manStart: Point, defenderStart: Point, target: Point): Point {
  const minGap = 0.42, parallelBand = 0.35;
  const original: Point = [manStart[0] - HOOP_X, manStart[1]];
  const originalRadius = Math.max(Math.hypot(original[0], original[1]), 1e-9);
  const tangent: Point = [-original[1] / originalRadius, original[0] / originalRadius];
  const toTarget: Point = [target[0] - HOOP_X, target[1]];
  const targetRadius = Math.max(Math.hypot(toTarget[0], toTarget[1]), 1e-9);
  const scale = Math.min(1, targetRadius / originalRadius);
  let lateral = ((defenderStart[0] - manStart[0]) * tangent[0] + (defenderStart[1] - manStart[1]) * tangent[1]) * scale;
  const bodyGap = Math.max(minGap, gap(defenderStart, manStart) * scale);
  const advantage = originalRadius - rimGap(defenderStart);
  const insideSign = advantage > parallelBand ? -1 : advantage < -parallelBand ? 1 : 0;
  let radialOffset = 0;
  if (insideSign === 0) {
    if (Math.abs(lateral) < minGap) lateral = lateral >= 0 ? minGap : -minGap;
  } else {
    lateral = Math.max(-bodyGap, Math.min(bodyGap, lateral));
    radialOffset = insideSign * Math.sqrt(Math.max(bodyGap ** 2 - lateral ** 2, 0));
  }
  const component = Math.max(targetRadius + radialOffset, 0.05);
  const angle = Math.atan2(toTarget[1], toTarget[0]) + lateral / component;
  return [
    Math.max(-14.325, Math.min(14.325, HOOP_X + component * Math.cos(angle))),
    Math.max(-7.62, Math.min(7.62, component * Math.sin(angle))),
  ];
}

// A defender notices their man move a moment late and, while the ball is in
// the air, corrects a poor release shade towards the spot between him and the
// rim. Fitted on real matchups: landing.defender_answer.
const DEFENDER_NOTICE_S = 0.3;
const DEFENDER_CORRECTION_S = 1.5;
const DEFENDER_INSIDE_GAP_M = 0.8;

/**
 * The matched defender's answer to their man's new end, by the projection's
 * own rule (landing.defender_answer): a blend of their release-time shade next
 * to the man's end and the inside spot between him and the rim, leaning
 * further inside the longer the ball flies, as far as they can run in it.
 */
export function followAnswer(target: Point, man: Attacker, defender: { start: Point; velocity?: Point }, flightS: number): Point {
  const travel = gap(target, man.start);
  const kept = travel <= 1e-9 ? defender.start : followTarget(man.start, defender.start, target);
  const toRim: Point = [HOOP_X - target[0], -target[1]];
  const toRimLength = Math.max(Math.hypot(toRim[0], toRim[1]), 1e-9);
  const inside: Point = [target[0] + DEFENDER_INSIDE_GAP_M * toRim[0] / toRimLength, target[1] + DEFENDER_INSIDE_GAP_M * toRim[1] / toRimLength];
  const share = Math.min(1, Math.max(0, (flightS - DEFENDER_NOTICE_S) / DEFENDER_CORRECTION_S));
  const follow: Point = [(1 - share) * kept[0] + share * inside[0], (1 - share) * kept[1] + share * inside[1]];
  const run = gap(follow, defender.start);
  const [along, across] = components(defender.velocity ?? [0, 0], defender.start, follow);
  const pursuit = reachMeters(flightS, along, across, REACTION_S + DEFENDER_EXTRA_REACTION_S);
  const fraction = Math.min(1, pursuit / Math.max(run, 1e-12));
  let end: Point = [defender.start[0] + fraction * (follow[0] - defender.start[0]), defender.start[1] + fraction * (follow[1] - defender.start[1])];
  // Goal-side: a defender who starts nearer the rim than their man is not run past (landing.goal_side).
  const rimGapOf = (point: Point) => Math.hypot(point[0] - HOOP_X, point[1]);
  if (rimGapOf(defender.start) < rimGapOf(man.start)) {
    const level = rimGapOf(target), now = rimGapOf(end);
    if (now > level && now > 1e-9) end = [HOOP_X + (end[0] - HOOP_X) * level / now, end[1] * level / now];
  }
  // Never farther from the rim than at release (landing.no_further_from_the_rim).
  const limit = Math.hypot(defender.start[0] - HOOP_X, defender.start[1]);
  const away = Math.hypot(end[0] - HOOP_X, end[1]);
  return clearOfTheRim(away > limit && away > 1e-9 ? [HOOP_X + (end[0] - HOOP_X) * limit / away, end[1] * limit / away] : end);
}

const FREE_DEFENDER_RIM_M = 3.0;

/** A defender whose man gets back: towards the rim, to 3m, as far as the flight allows. */
export function freeDefenderToRebound(defender: { start: Point; velocity?: Point }, flightS: number): Point {
  const gapToRim = Math.hypot(defender.start[0] - HOOP_X, defender.start[1]);
  if (gapToRim <= FREE_DEFENDER_RIM_M) return clearOfTheRim(defender.start);
  const scale = FREE_DEFENDER_RIM_M / gapToRim;
  const goal: Point = [HOOP_X + (defender.start[0] - HOOP_X) * scale, defender.start[1] * scale];
  const [along, across] = components(defender.velocity ?? [0, 0], defender.start, goal);
  const run = reachMeters(flightS, along, across, REACTION_S + DEFENDER_EXTRA_REACTION_S);
  const fraction = Math.min(1, run / Math.max(gapToRim - FREE_DEFENDER_RIM_M, 1e-9));
  return clearOfTheRim([defender.start[0] + fraction * (goal[0] - defender.start[0]), defender.start[1] + fraction * (goal[1] - defender.start[1])]);
}

// --------------------------------------------------------------------- reach

export type Reach = {
  start: Point; meters: number; defenders: Point[]; matchup: number;
  // Teammates in the rebound fight (not back) this player keeps MIN_SEPARATION_M from.
  mates: Point[];
};

/** Each attacker's run, as the model's search used it; the whole of it is open to an edit. */
export function reachFor(model: AnalysisPayload, shown: AnalysisPayload, id: number): Reach | null {
  const player = model.attackers.find(item => item.id === id);
  if (!player) return null;
  const defenders = model.defenders.map(item => item.start);
  const matchup = model.defenders.findIndex(item => item.matchup === player.name);
  const planned = gap(player.end, player.start) + routeCost(player.start, player.end, defenders, matchup);
  const meters = Math.max(player.edit?.reach ?? 0, planned + 0.05);
  const mates = shown.attackers.filter(item => item.id !== id && roleAt(item.end) !== "retreat").map(item => item.end);
  return { start: player.start, meters, defenders, matchup, mates };
}

const runs = (reach: Reach, target: Point) =>
  gap(target, reach.start) + routeCost(reach.start, target, reach.defenders, reach.matchup) <= reach.meters + 1e-9;

// A player who ends back is out of the fight and needs no room from it.
const spaced = (reach: Reach, target: Point) => roleAt(target) === "retreat" || reach.mates.every(mate => gap(mate, target) >= MIN_SEPARATION_M - 1e-6);

export const fits = (reach: Reach, target: Point) => runs(reach, target) && spaced(reach, target);

/** The allowed spot nearest to `desired`; `current` when none is near. */
export function clampToReach(reach: Reach, desired: Point, current: Point): Point {
  const wanted = legal(desired);
  if (fits(reach, wanted)) return wanted;
  let best: Point | null = null, bestGap = Infinity;
  for (let dx = -3; dx <= 3.0001; dx += 0.2) {
    for (let dy = -3; dy <= 3.0001; dy += 0.2) {
      if (dx * dx + dy * dy > 9) continue;
      const point = legal([wanted[0] + dx, wanted[1] + dy]);
      const distance = gap(point, wanted);
      if (distance < bestGap && fits(reach, point)) { best = point; bestGap = distance; }
    }
  }
  return best ?? current;
}

/** Outline of the ground a run covers: a little shorter right behind a defender, who has to be gone round. */
export function reachOutline(reach: Reach, directions = 90): Point[] {
  return Array.from({ length: directions }, (_, index) => {
    const angle = (2 * Math.PI * index) / directions;
    const far: Point = [reach.start[0] + reach.meters * Math.cos(angle), reach.start[1] + reach.meters * Math.sin(angle)];
    let low = 0, high = 1;
    for (let step = 0; step < 14; step += 1) {
      const middle = (low + high) / 2;
      const point: Point = [reach.start[0] + (far[0] - reach.start[0]) * middle, reach.start[1] + (far[1] - reach.start[1]) * middle];
      if (runs(reach, point)) low = middle; else high = middle;
    }
    return onCourt([reach.start[0] + (far[0] - reach.start[0]) * low, reach.start[1] + (far[1] - reach.start[1]) * low]);
  });
}

// ---------------------------------------------------------------- the plan

/** In Real play a defender does at least what they really did (landing.at_least_as_close). */
export function atLeastAsClose(end: Point, floor?: Point): Point {
  if (!floor) return end;
  const rim = (point: Point) => Math.hypot(point[0] - HOOP_X, point[1]);
  const limit = rim(floor), now = rim(end);
  // Along their own line, as near the rim as they really got.
  return limit < now && now > 1e-9 ? clearOfTheRim([HOOP_X + (end[0] - HOOP_X) * limit / now, end[1] * limit / now]) : end;
}

/** The plan with the coach's end spots; a moved player takes the role of their spot and their defender answers them. */
export function editedPlan(data: AnalysisPayload, ends: Record<number, Point>): AnalysisPayload {
  const starts = data.defenders.map(item => item.start);
  const attackers = data.attackers.map(player => {
    const end = ends[player.id];
    if (!end) return player;
    const action = roleAt(end);
    // A rebounder's contest friction is the contact on the route they now run.
    const friction = action === "rebound" ? contactCost(player.start, end, starts, data.defenders.findIndex(item => item.matchup === player.name)) : player.action === "rebound" ? 0 : player.friction;
    return { ...player, end, friction, action };
  });
  const defenders = data.defenders.map(player => {
    const man = data.attackers.find(item => item.name === player.matchup);
    const end = man ? ends[man.id] : undefined;
    if (!man || !end) return player;
    // A player getting back leaves their defender free: they go to the rebound (landing.free_defender_to_rebound).
    if (roleAt(end) === "retreat") return { ...player, end: atLeastAsClose(freeDefenderToRebound(player, data.metrics.estimatedRimArrivalS), player.floor) };
    return { ...player, end: atLeastAsClose(followAnswer(end, man, player, data.metrics.estimatedRimArrivalS), player.floor) };
  });
  return { ...data, attackers, defenders };
}

/** Raw share of landing mass the attack wins under the fitted contest. */
export function contestShare(data: AnalysisPayload): number {
  const contestants: Contestant[] = [
    ...data.attackers.map(player => ({ start: player.start, end: player.end, defender: false, friction: player.friction, outOfContest: player.action === "retreat" })),
    ...data.defenders.map(player => ({ start: player.start, end: player.end, defender: true })),
  ];
  let total = 0, won = 0;
  data.surface.forEach(cell => {
    const shares = contestProbabilities(contestants, [cell[0], cell[1]], data.contest);
    total += cell[2];
    won += cell[2] * shares.slice(0, data.attackers.length).reduce((sum, share) => sum + share, 0);
  });
  return total ? won / total : 0;
}

/** Display only, not an edit rule: each player's share of the rebound over the landing heatmap,
 * scaled so the attackers add up to the plan's chance and the defenders to the rest. */
export function playerShares(data: AnalysisPayload, chance: number): Record<string, number> {
  const contestants: Contestant[] = [
    ...data.attackers.map(player => ({ start: player.start, end: player.end, defender: false, friction: player.friction, outOfContest: player.action === "retreat" })),
    ...data.defenders.map(player => ({ start: player.start, end: player.end, defender: true })),
  ];
  const sums = contestants.map(() => 0);
  data.surface.forEach(cell => contestProbabilities(contestants, [cell[0], cell[1]], data.contest).forEach((share, index) => { sums[index] += cell[2] * share; }));
  const split = data.attackers.length;
  const attack = sums.slice(0, split).reduce((sum, value) => sum + value, 0);
  const defence = sums.slice(split).reduce((sum, value) => sum + value, 0);
  const shares: Record<string, number> = {};
  data.attackers.forEach((player, index) => { shares[player.id] = attack ? chance * sums[index] / attack : 0; });
  data.defenders.forEach((player, index) => { shares[player.id] = defence ? (1 - chance) * sums[split + index] / defence : 0; });
  return shares;
}

const logit = (p: number) => { const q = Math.min(0.999, Math.max(0.001, p)); return Math.log(q / (1 - q)); };

/** The model's chance moved by what the edit changes in the contest. */
export function editedChance(planChance: number, plan: AnalysisPayload, edited: AnalysisPayload): number {
  // As opportunities.lifted_chance: each crasher, up to three, also carries the observed lift.
  const lift = edited.crasherLift ?? plan.crasherLift ?? 0;
  const crashers = (data: AnalysisPayload) => Math.min(positionCounts(data).crashers, 3);
  const shifted = logit(planChance) + logit(contestShare(edited)) - logit(contestShare(plan)) + lift * (crashers(edited) - crashers(plan));
  return 1 / (1 + Math.exp(-shifted));
}

/** Crashers within 4m of the rim and players more than 6.75m out, from where the attack ends. */
export function positionCounts(data: AnalysisPayload): { crashers: number; back: number } {
  return {
    crashers: data.attackers.filter(player => rimGap(player.end) < CRASH_RADIUS_M).length,
    back: data.attackers.filter(player => depthOf(player.end) > BACK_DEPTH_M).length,
  };
}

/** Points per miss of a plan, priced like the model's: refine.price. */
export function planPrice(data: AnalysisPayload, chance: number, fallback: PlanPoints): PlanPoints {
  const table = data.transitionTable;
  const value = data.reboundValue;
  if (!table || value == null) return fallback;
  const { crashers, back } = positionCounts(data);
  const conceded = table[Math.min(crashers, 5)][Math.min(back, 5)];
  const gained = chance * value, lost = (1 - chance) * conceded;
  return { ...fallback, chance, crashers, back, gainedPerMiss: gained, transitionPointsPerMiss: lost, netPerMiss: gained - lost };
}

/** The most likely landing spot of the miss. */
export function likeliestLanding(data: AnalysisPayload): Point | null {
  const best = data.surface.reduce<AnalysisPayload["surface"][number] | null>((top, cell) => !top || cell[2] > top[2] ? cell : top, null);
  return best ? [best[0], best[1]] : null;
}

// ------------------------------------------------------------ role buttons

type Role = "rebound" | "hold" | "retreat";

/** Spots on a grid over the ground a player's run covers, each with the role it means. */
function reachableSpots(reach: Reach, step: number): Point[] {
  const spots: Point[] = [];
  const span = Math.ceil(reach.meters / step);
  for (let i = -span; i <= span; i += 1) {
    for (let j = -span; j <= span; j += 1) {
      if (Math.hypot(i, j) * step > reach.meters) continue;
      const point = legal([reach.start[0] + i * step, reach.start[1] + j * step]);
      if (fits(reach, point)) spots.push(point);
    }
  }
  return spots;
}

/** The run towards the rim a player has before the ball gets there, with the momentum they had at release. */
export function crashRun(model: AnalysisPayload, shown: AnalysisPayload, id: number): number | null {
  const player = model.attackers.find(item => item.id === id);
  if (!player) return null;
  const toward: Point = [HOOP_X, 0];
  const [along, across] = components(player.velocity ?? [0, 0], player.start, toward);
  const run = Math.min(7.2, Math.max(0.5, reachMeters(model.flightTime, along, across, REACTION_S)));
  return player.name === shown.shot.shooter ? Math.min(run, 2) : run;
}

/** Whether a player can end inside the 4m crash zone in time, going round the defenders and clear of teammates. */
export function canCrash(model: AnalysisPayload, shown: AnalysisPayload, id: number): boolean {
  const reach = reachFor(model, shown, id);
  const player = model.attackers.find(item => item.id === id);
  const run = crashRun(model, shown, id);
  if (!reach || !player || run === null) return false;
  if (rimGap(player.start) < CRASH_RADIUS_M) return true;
  for (let dx = -CRASH_RADIUS_M; dx <= CRASH_RADIUS_M + 1e-9; dx += 0.25) {
    for (let dy = -CRASH_RADIUS_M; dy <= CRASH_RADIUS_M + 1e-9; dy += 0.25) {
      const point = legal([HOOP_X + dx, dy]);
      if (rimGap(point) >= CRASH_RADIUS_M) continue;
      const [along, across] = components(player.velocity ?? [0, 0], player.start, point);
      const own = Math.min(7.2, Math.max(0.5, reachMeters(model.flightTime, along, across, REACTION_S)));
      const meters = player.name === shown.shot.shooter ? Math.min(own, 2) : own;
      if (gap(point, player.start) + routeCost(player.start, point, reach.defenders, reach.matchup) <= meters + 1e-9 && spaced(reach, point)) return true;
    }
  }
  return false;
}

/** The roles a player can still take in Edit: those with at least one spot they reach in time. */
export function reachableRoles(model: AnalysisPayload, shown: AnalysisPayload, id: number): Set<Role> {
  const reach = reachFor(model, shown, id);
  const roles = new Set<Role>();
  if (!reach) return roles;
  const current = shown.attackers.find(item => item.id === id);
  if (current) roles.add(roleAt(current.end));
  reachableSpots(reach, 0.5).forEach(point => { const role = roleAt(point); if (role !== "rebound") roles.add(role); });
  // Crash means inside 4m when the ball reaches the rim, on the player's own run towards it,
  // as the model's counts judge it (landing.assign_attacker_zones: momentum reach, minus route costs).
  if (crashRun(model, shown, id) !== null && canCrash(model, shown, id)) roles.add("rebound");
  // As in landing.shooter_can_get_back: the shooter gets back only after a shot from the top.
  const player = shown.attackers.find(item => item.id === id);
  if (player && player.name === shown.shot.shooter && !shooterCanGetBack(shown.shot.region, shown.shot.distanceM) && (!current || roleAt(current.end) !== "retreat")) roles.delete("retreat");
  return roles;
}

/** Mirror refine.BACK_CENTRAL_M and refine.BACK_CENTRAL_SLACK_M. */
const BACK_CENTRAL_M = 3.0;
const BACK_CENTRAL_SLACK_M = 0.5;

/** Mirrors refine.BOX_OUT_M. */
const BOX_OUT_M = 0.5;

/** Mirror refine.HOLD_RIM_M and refine.HOLD_WIDEN_M. */
const HOLD_RIM_M = 4.5;
const HOLD_WIDEN_M = 0.5;

/** Mirrors refine.BACK_SEPARATION_M: two players back take separate lanes. */
const BACK_SEPARATION_M = 2.5;

/** Mirrors landing.SHOOTER_BACK_MIN_M and landing.shooter_can_get_back. */
const SHOOTER_BACK_MIN_M = 5;
export function shooterCanGetBack(region: string, distanceM: number): boolean {
  return region.startsWith("middle") && distanceM >= SHOOTER_BACK_MIN_M;
}

/**
 * A get-back spot as the model places one (landing._transition_cover_targets):
 * goal-side of the defender most likely to lead the break, the one furthest
 * up the court and away from where the miss comes down, not already watched
 * by a teammate who is back.
 */
function getBackSpot(data: AnalysisPayload, id: number): Point | null {
  const player = data.attackers.find(item => item.id === id);
  if (!player || !data.defenders.length) return null;
  const mass = data.surface.reduce((sum, cell) => sum + cell[2], 0) || 1;
  const landing: Point = [data.surface.reduce((sum, cell) => sum + cell[0] * cell[2], 0) / mass, data.surface.reduce((sum, cell) => sum + cell[1] * cell[2], 0) / mass];
  const xs = data.defenders.map(item => item.start[0]);
  const gaps = data.defenders.map(item => gap(item.start, landing));
  const normalise = (values: number[]) => { const low = Math.min(...values), spread = Math.max(...values) - low; return values.map(value => spread > 1e-9 ? (value - low) / spread : 0); };
  const [nx, ng] = [normalise(xs), normalise(gaps)];
  const order = data.defenders.map((_, index) => index).sort((a, b) => (0.62 * nx[b] + 0.38 * ng[b]) - (0.62 * nx[a] + 0.38 * ng[a]));
  const watched = (index: number) => data.attackers.some(mate => mate.id !== id && roleAt(mate.end) === "retreat" && gap(mate.end, data.defenders[index].start) < 3.5 && mate.end[0] > data.defenders[index].start[0]);
  const threat = data.defenders[order.find(index => !watched(index)) ?? order[0]].start;
  // Getting back closes towards the middle: never nearer a sideline than at release.
  const lane = Math.max(-5.25, Math.min(5.25, 0.65 * threat[1]));
  return [Math.min(-0.25, Math.max(player.start[0] + 1.25, threat[0] + 1.2)), Math.sign(lane) * Math.min(Math.abs(lane), Math.abs(player.start[1]))];
}

/**
 * Where a player goes when the coach gives them a role in Edit: for Crash and
 * Long rebound, the reachable spot of that zone where the attack wins most of
 * the landing heatmap, their defender answering; for Get back, the model's
 * get-back spot, or the nearest one they reach in time.
 */
export function bestSpotForRole(model: AnalysisPayload, shown: AnalysisPayload, ends: Record<number, Point>, id: number, role: Role): Point | null {
  const reach = reachFor(model, shown, id);
  if (!reach) return null;
  // Where they stand now counts too: a crasher already at the rim can stay there.
  const current = ends[id] ?? shown.attackers.find(item => item.id === id)?.end;
  // Both grids: the one that decides which buttons are on (0.5m) and a finer one.
  const inRole = [...reachableSpots(reach, 0.4), ...reachableSpots(reach, 0.5), ...(current ? [current] : [])].filter(point => roleAt(point) === role);
  if (!inRole.length) return null;
  if (role === "retreat") {
    // As refine.py: never nearer a sideline than at release, and clear of a teammate already back.
    const backs = shown.attackers.filter(mate => mate.id !== id && roleAt(ends[mate.id] ?? mate.end) === "retreat").map(mate => ends[mate.id] ?? mate.end);
    const central = inRole.filter(point => Math.abs(point[1]) <= Math.abs(reach.start[1]) + 1e-6);
    const others = shown.attackers.filter(mate => mate.id !== id).map(mate => ends[mate.id] ?? mate.end);
    const spaced = central.filter(point => backs.every(mate => gap(point, mate) >= BACK_SEPARATION_M) && others.every(mate => gap(point, mate) >= MIN_SEPARATION_M));
    const roomy = spaced.length ? spaced : central.length ? central : inRole;
    // As refine.BACK_CENTRAL_M: inside the central lanes when reachable, else as near them as the run gets.
    const nearest = Math.min(...roomy.map(point => Math.abs(point[1])));
    const pool = roomy.filter(point => Math.abs(point[1]) <= Math.max(BACK_CENTRAL_M, nearest + BACK_CENTRAL_SLACK_M) + 1e-6);
    const wanted = getBackSpot(shown, id);
    if (!wanted) return pool[0];
    return pool.reduce((best, point) => gap(point, wanted) < gap(best, wanted) ? point : best);
  }
  // As refine.py: the model's long rebound starts a step outside the crash line and
  // never drifts towards a sideline.
  const held = role === "hold" ? inRole.filter(point => rimGap(point) >= HOLD_RIM_M && Math.abs(point[1]) <= Math.abs(reach.start[1]) + HOLD_WIDEN_M) : inRole;
  // As refine.BOX_OUT_M: a defender level with or inside his man is in front of him, 0.5m nearer the rim.
  const player = model.attackers.find(item => item.id === id);
  const guard = model.defenders.find(item => item.matchup === player?.name);
  const clear = (point: Point) => {
    if (!player || !guard) return true;
    const guardRim = rimGap(atLeastAsClose(followAnswer(point, player, guard, model.metrics.estimatedRimArrivalS), guard.floor));
    return rimGap(point) >= guardRim + BOX_OUT_M - 1e-6 || guardRim > rimGap(point) + 1e-6;
  };
  const pool = held.filter(clear);
  const candidates = pool.length ? pool : held.length ? held : inRole;
  // The heaviest landing cells carry the verdict; the rest barely move it.
  const cells = [...model.surface].sort((a, b) => b[2] - a[2]).slice(0, 140);
  const light = { ...model, surface: cells };
  const score = (point: Point) => contestShare(editedPlan(light, { ...ends, [id]: point }));
  const coarse = candidates.filter((_, index) => candidates.length <= 160 || index % Math.ceil(candidates.length / 160) === 0);
  let best = coarse[0], bestScore = -Infinity;
  coarse.forEach(point => { const value = score(point); if (value > bestScore) { best = point; bestScore = value; } });
  // Settle on the finer grid around it.
  candidates.filter(point => gap(point, best) <= 0.6).forEach(point => { const value = score(point); if (value > bestScore) { best = point; bestScore = value; } });
  return best;
}
