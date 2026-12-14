import type { AnalysisPayload, Point } from "./types";
import { BASELINE, HOOP_X } from "./court";
import { contestProbabilities, type Contestant } from "./contest";

// Editing the plan: the coach moves where each rebounder ends when the ball
// comes down. A rebounder only reaches what their run allows in the time the
// ball is in the air, and a defender standing in the way costs ground.

const COURT_MARGIN = 0.15;
const HALF_WIDTH = 7.62;
// Mirrors clear_of_the_rim in the backend: nobody waits under or behind the basket.
const RIM_KEEP_OUT = 1.25;
const LANE_HALF_WIDTH = 2.45;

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
  const inside = points.filter(point => point[0] <= -8.525 && Math.abs(point[1]) <= LANE_HALF_WIDTH);
  if (!inside.length) return 0;
  const paintMeters = inside.length / points.length * length;
  const attackerHoop = Math.hypot(start[0] - HOOP_X, start[1]);
  let free = 1;
  defenders.forEach((defender, index) => {
    const gap = Math.min(...inside.map(point => Math.hypot(defender[0] - point[0], defender[1] - point[1])));
    const hoopSide = Math.max(0, Math.min(1, (attackerHoop - Math.hypot(defender[0] - HOOP_X, defender[1])) / 1.5));
    let pressure = hoopSide * Math.exp(-0.5 * (gap / 1.3) ** 2);
    if (index === matchupIndex) pressure = Math.min(1, pressure * 1.3);
    free *= 1 - Math.max(0, Math.min(0.9, pressure));
  });
  return Math.min(paintMeters, 1.4) * (1 - free);
}

const routeCost = (start: Point, target: Point, defenders: Point[], matchupIndex: number) =>
  contactCost(start, target, defenders, matchupIndex) + paintCost(start, target, defenders, matchupIndex);

export type Reach = { start: Point; meters: number; defenders: Point[]; matchup: number };

/** Each rebounder's run: the model's own target is always inside it. */
export function reachFor(data: AnalysisPayload, id: number): Reach | null {
  const player = data.attackers.find(item => item.id === id);
  if (!player) return null;
  const row = data.assignments.find(item => item.player === player.name);
  const defenders = data.defenders.map(item => item.start);
  const matchup = data.defenders.findIndex(item => item.matchup === player.name);
  const modelCost = routeCost(player.start, player.end, defenders, matchup);
  const planned = Math.hypot(player.end[0] - player.start[0], player.end[1] - player.start[1]) + modelCost;
  // The backend's effective reach already has its route's cost taken off: add it back for the gross run.
  const open = row?.effective_reach_m != null ? row.effective_reach_m + modelCost : row?.max_reach_m ?? planned;
  return { start: player.start, meters: Math.max(open, planned + 0.05), defenders, matchup };
}

const fits = (reach: Reach, target: Point) =>
  Math.hypot(target[0] - reach.start[0], target[1] - reach.start[1]) + routeCost(reach.start, target, reach.defenders, reach.matchup) <= reach.meters;

/** The nearest legal spot toward `desired` that the player can still reach. */
export function clampToReach(reach: Reach, desired: Point): Point {
  const wanted = clearOfTheRim(onCourt(desired));
  if (fits(reach, wanted)) return wanted;
  let low = 0, high = 1;
  for (let step = 0; step < 18; step += 1) {
    const middle = (low + high) / 2;
    const point: Point = [reach.start[0] + (wanted[0] - reach.start[0]) * middle, reach.start[1] + (wanted[1] - reach.start[1]) * middle];
    if (fits(reach, point)) low = middle; else high = middle;
  }
  return clearOfTheRim(onCourt([reach.start[0] + (wanted[0] - reach.start[0]) * low, reach.start[1] + (wanted[1] - reach.start[1]) * low]));
}

/** Outline of the reachable area: shorter wherever a defender stands in the way. */
export function reachOutline(reach: Reach, directions = 90): Point[] {
  return Array.from({ length: directions }, (_, index) => {
    const angle = (2 * Math.PI * index) / directions;
    const far: Point = [reach.start[0] + reach.meters * Math.cos(angle), reach.start[1] + reach.meters * Math.sin(angle)];
    let low = 0, high = 1;
    for (let step = 0; step < 14; step += 1) {
      const middle = (low + high) / 2;
      const point: Point = [reach.start[0] + (far[0] - reach.start[0]) * middle, reach.start[1] + (far[1] - reach.start[1]) * middle];
      if (fits(reach, point)) low = middle; else high = middle;
    }
    return onCourt([reach.start[0] + (far[0] - reach.start[0]) * low, reach.start[1] + (far[1] - reach.start[1]) * low]);
  });
}

/**
 * Where a defender stands against their man at the attacker's new spot. Away
 * from the basket they stay goal-side, between their man and the rim. Under
 * the basket there is no room between the two, so they take the same depth
 * beside their man, on the side they were already leaning to.
 */
export function guardSpot(attacker: Point, previous: Point, cushion: number): Point {
  const toRim: Point = [HOOP_X - attacker[0], -attacker[1]];
  const rimGap = Math.hypot(toRim[0], toRim[1]);
  const along: Point = rimGap > 1e-6 ? [toRim[0] / rimGap, toRim[1] / rimGap] : [1, 0];
  const gap = Math.max(0.6, Math.min(1.2, cushion));
  const goalSide: Point = [attacker[0] + along[0] * Math.min(gap, 0.45 * rimGap), attacker[1] + along[1] * Math.min(gap, 0.45 * rimGap)];
  const across: Point = [-along[1], along[0]];
  const lean = (previous[0] - attacker[0]) * across[0] + (previous[1] - attacker[1]) * across[1] >= 0 ? 1 : -1;
  const beside: Point = [attacker[0] + lean * across[0] * gap, attacker[1] + lean * across[1] * gap];
  const blend = Math.max(0, Math.min(1, (rimGap - 1.6) / 1.4));
  return clearOfTheRim(onCourt([beside[0] + (goalSide[0] - beside[0]) * blend, beside[1] + (goalSide[1] - beside[1]) * blend]));
}

/** The plan with the coach's end spots. Each defender takes their place against their man. */
export function editedPlan(data: AnalysisPayload, ends: Record<number, Point>): AnalysisPayload {
  const moved = new Map<string, Point>();
  const attackers = data.attackers.map(player => {
    const end = ends[player.id];
    if (!end) return player;
    moved.set(player.name, end);
    return { ...player, end };
  });
  const defenders = data.defenders.map(player => {
    const end = moved.get(player.matchup);
    const man = data.attackers.find(item => item.name === player.matchup);
    if (!end || !man) return player;
    const cushion = Math.hypot(player.end[0] - man.end[0], player.end[1] - man.end[1]);
    const spot = guardSpot(end, player.end, cushion);
    // A defender covers no more ground than their man, plus a step.
    const limit = Math.hypot(end[0] - man.start[0], end[1] - man.start[1]) + 1;
    const run = Math.hypot(spot[0] - player.start[0], spot[1] - player.start[1]);
    const share = run > limit ? limit / run : 1;
    return { ...player, end: [player.start[0] + (spot[0] - player.start[0]) * share, player.start[1] + (spot[1] - player.start[1]) * share] as Point };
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

/** The model's calibrated chance moved by what the edit changes in the contest. */
export function editedChance(planChance: number, plan: AnalysisPayload, edited: AnalysisPayload): number {
  const shifted = logit(planChance) + logit(contestShare(edited)) - logit(contestShare(plan));
  return 1 / (1 + Math.exp(-shifted));
}

/** The most likely landing spot of the miss. */
export function likeliestLanding(data: AnalysisPayload): Point | null {
  const best = data.surface.reduce<AnalysisPayload["surface"][number] | null>((top, cell) => !top || cell[2] > top[2] ? cell : top, null);
  return best ? [best[0], best[1]] : null;
}
