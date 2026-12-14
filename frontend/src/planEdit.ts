import type { AnalysisPayload, Attacker, PlanPoints, Point } from "./types";
import { BASELINE, HOOP_X } from "./court";
import { contestProbabilities, type Contestant } from "./contest";

// Editing the plan: the coach moves where each attacker ends when the ball
// comes down. Every rule here mirrors src/beforethebounce/refine.py, which
// moved the model's own plan to the spots worth most under the same rules, so
// a dragged player meets the same reach, the same zones and the same defense.

const COURT_MARGIN = 0.15;
const HALF_WIDTH = 7.62;
const RIM_KEEP_OUT = 1.25;
const LANE_HALF_WIDTH = 2.45;
const PAINT_FRONT_X = -8.525;
export const CRASH_RADIUS_M = 4;
export const BACK_DEPTH_M = 6.75;
export const MIN_SEPARATION_M = 1.5;
const OPEN = 50;
// Release-time kinematics: src/beforethebounce/kinematics.py.
const REACTION_S = 0.12;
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

// ---------------------------------------------------------------- kinematics

/** Distance covered along a route in `time`, starting with momentum: kinematics.reach_m. */
function reachMeters(time: number, along: number, across: number, reaction: number): number {
  const v0 = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, along));
  const coast = Math.min(time, reaction + Math.abs(across) / ACCELERATION);
  let distance = v0 * coast;
  const remaining = Math.max(0, time - coast);
  const toCap = Math.max(0, (MAX_SPEED - v0) / ACCELERATION);
  const accelerating = Math.min(remaining, toCap);
  distance += v0 * accelerating + 0.5 * ACCELERATION * accelerating ** 2;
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

/**
 * The matched defender's answer to their man's new end, by the projection's
 * own rule (landing.project_defender_positions): they head for the contested
 * spot next to it and get as far as their pursuit allows by the time he
 * arrives. A man drifting away from the rim is not followed out.
 */
export function followAnswer(target: Point, man: Attacker, defender: { start: Point; velocity?: Point }): Point {
  const travel = gap(target, man.start);
  const delay = man.movementDelayS ?? 0;
  let arrival: number;
  if (delay > 0) arrival = delay + timeToCover(travel, 0, 0, 0);
  else {
    const [along, across] = components(man.velocity ?? [0, 0], man.start, target);
    arrival = timeToCover(travel, along, across, REACTION_S);
  }
  const driftsOut = rimGap(target) > rimGap(man.start) + 1e-9;
  const follow = travel <= 1e-9 || driftsOut ? defender.start : followTarget(man.start, defender.start, target);
  const run = gap(follow, defender.start);
  const [along, across] = components(defender.velocity ?? [0, 0], defender.start, follow);
  const pursuit = reachMeters(arrival, along, across, REACTION_S + DEFENDER_EXTRA_REACTION_S);
  const fraction = Math.min(1, pursuit / Math.max(run, 1e-12));
  return clearOfTheRim([defender.start[0] + fraction * (follow[0] - defender.start[0]), defender.start[1] + fraction * (follow[1] - defender.start[1])]);
}

// --------------------------------------------------------------------- reach

export type Reach = {
  start: Point; meters: number; defenders: Point[]; matchup: number;
  minRim: number; maxRim: number; minDepth: number; maxDepth: number;
  // Teammates in the rebound fight this player keeps MIN_SEPARATION_M from.
  mates: Point[];
};

/** Each attacker's run and the zone their role keeps them in, as the model's search used them. */
export function reachFor(model: AnalysisPayload, shown: AnalysisPayload, id: number): Reach | null {
  const player = model.attackers.find(item => item.id === id);
  if (!player) return null;
  const defenders = model.defenders.map(item => item.start);
  const matchup = model.defenders.findIndex(item => item.matchup === player.name);
  const planned = gap(player.end, player.start) + contactCost(player.start, player.end, defenders, matchup) + paintCost(player.start, player.end, defenders, matchup);
  const limits = player.edit ?? { reach: planned + 0.05, minRim: 0, maxRim: OPEN, minDepth: -OPEN, maxDepth: OPEN };
  const mates = player.action === "retreat" ? [] : shown.attackers.filter(item => item.id !== id && item.action !== "retreat").map(item => item.end);
  return { start: player.start, meters: limits.reach, defenders, matchup, minRim: limits.minRim, maxRim: limits.maxRim, minDepth: limits.minDepth, maxDepth: limits.maxDepth, mates };
}

const runs = (reach: Reach, target: Point) =>
  gap(target, reach.start) + contactCost(reach.start, target, reach.defenders, reach.matchup) + paintCost(reach.start, target, reach.defenders, reach.matchup) <= reach.meters + 1e-9;

const inZone = (reach: Reach, target: Point) => {
  const rim = rimGap(target), depth = depthOf(target);
  return rim >= reach.minRim - 1e-6 && rim <= reach.maxRim + 1e-6 && depth >= reach.minDepth - 1e-6 && depth <= reach.maxDepth + 1e-6;
};

const spaced = (reach: Reach, target: Point) => reach.mates.every(mate => gap(mate, target) >= MIN_SEPARATION_M - 1e-6);

export const fits = (reach: Reach, target: Point) => runs(reach, target) && inZone(reach, target) && spaced(reach, target);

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

/** Outline of the ground a run covers: shorter wherever a defender stands in the way. */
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

export const isOpen = (limit: number) => Math.abs(limit) >= OPEN;

// ---------------------------------------------------------------- the plan

/** The plan with the coach's end spots; each moved man's defender answers him. */
export function editedPlan(data: AnalysisPayload, ends: Record<number, Point>): AnalysisPayload {
  const starts = data.defenders.map(item => item.start);
  const attackers = data.attackers.map(player => {
    const end = ends[player.id];
    if (!end) return player;
    // A rebounder's contest friction is the contact on the route they now run.
    const friction = player.action === "rebound" ? contactCost(player.start, end, starts, data.defenders.findIndex(item => item.matchup === player.name)) : player.friction;
    return { ...player, end, friction };
  });
  const defenders = data.defenders.map(player => {
    const man = data.attackers.find(item => item.name === player.matchup);
    const end = man ? ends[man.id] : undefined;
    // A player getting back is out of the rebound fight: their defender keeps the model's spot.
    if (!man || !end || man.action === "retreat") return player;
    return { ...player, end: followAnswer(end, man, player) };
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

const logit = (p: number) => { const q = Math.min(0.999, Math.max(0.001, p)); return Math.log(q / (1 - q)); };

/** The model's chance moved by what the edit changes in the contest. */
export function editedChance(planChance: number, plan: AnalysisPayload, edited: AnalysisPayload): number {
  const shifted = logit(planChance) + logit(contestShare(edited)) - logit(contestShare(plan));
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
