import type { Point } from "./types";

// Mirrors src/beforethebounce/contest.py. The coefficients are fitted on the
// public games and arrive with every analysis payload, so the browser never
// carries its own copy of the rebound race.
export const HOOP: Point = [-41.75 * 0.3048, 0];

export interface ContestCoefficients {
  distance: number;
  defender: number;
  approach: number;
  hoopSide: number;
  frictionDistance: number;
  // Distance counts for less the longer the ball is in the air after the rim.
  distanceTime?: number;
  catchIntercept?: number;
  catchPerCell?: number;
  catchPerShot?: number;
  // Distance of this shot, so any spot's rim-to-catch time can be computed.
  shotDistance?: number;
}

export interface Contestant {
  start: Point;
  end: Point;
  defender: boolean;
  friction?: number;
  // An attacker covering transition has turned to run back and does not contest.
  outOfContest?: boolean;
}

const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Expected seconds between the ball reaching the rim and the catch at `cell`. */
export function catchTime(cell: Point, c: ContestCoefficients): number {
  return Math.max(0, (c.catchIntercept ?? 0) + (c.catchPerCell ?? 0) * gap(cell, HOOP) + (c.catchPerShot ?? 0) * (c.shotDistance ?? 0));
}

export function contestUtility(player: Contestant, cell: Point, c: ContestCoefficients): number {
  if (player.outOfContest) return -Infinity;
  const distance = gap(player.end, cell);
  const approach = gap(player.start, cell) - distance;
  const hoopSide = gap(player.end, HOOP) < gap(cell, HOOP) ? 1 : 0;
  const effective = distance + c.frictionDistance * (player.friction ?? 0);
  return c.distance * effective
    + (c.distanceTime ?? 0) * effective * catchTime(cell, c)
    + c.defender * (player.defender ? 1 : 0)
    + c.approach * approach
    + c.hoopSide * hoopSide;
}

/** Probability that each contestant secures a ball coming down at `cell`. */
export function contestProbabilities(players: Contestant[], cell: Point, c: ContestCoefficients): number[] {
  const utilities = players.map((player) => contestUtility(player, cell, c));
  const max = Math.max(...utilities.filter(Number.isFinite));
  const weights = utilities.map((u) => Number.isFinite(u) ? Math.exp(u - max) : 0);
  const total = weights.reduce((sum, w) => sum + w, 0) || 1;
  return weights.map((w) => w / total);
}

/** Why `winner` is ahead of `runner` for a ball at `cell`: the contest terms that favor them most, as sentences. */
export function contestReasons(winner: Contestant, winnerName: string, runner: Contestant, runnerName: string, cell: Point, c: ContestCoefficients): string[] {
  const parts = (player: Contestant) => {
    const distance = gap(player.end, cell);
    const effective = distance + c.frictionDistance * (player.friction ?? 0);
    return {
      distance,
      near: c.distance * effective + (c.distanceTime ?? 0) * effective * catchTime(cell, c),
      approach: c.approach * (gap(player.start, cell) - distance),
      under: c.hoopSide * (gap(player.end, HOOP) < gap(cell, HOOP) ? 1 : 0),
      defender: c.defender * (player.defender ? 1 : 0),
    };
  };
  const w = parts(winner), r = parts(runner);
  const reasons: Array<[number, string]> = [
    [w.near - r.near, `${winnerName} is closer to where it lands (${w.distance.toFixed(1)}m against ${r.distance.toFixed(1)}m)`],
    [w.approach - r.approach, `${winnerName} runs in towards the ball`],
    [w.under - r.under, `${runnerName} is under it, between the ball and the rim`],
    [w.defender - r.defender, "the defense wins a close call a little more often"],
  ];
  return reasons.filter(([gain]) => gain > 0.1).sort((x, y) => y[0] - x[0]).slice(0, 2).map(([, text]) => text);
}

export type Favorite = { index: number; chance: number; runner: number | null; runnerChance: number; reasons: string[] };

/** Who the contest favors for a ball at `cell`, the runner-up, and why; `names` match `players`. */
export function favoriteAt(players: Contestant[], names: string[], cell: Point, c: ContestCoefficients): Favorite | null {
  const utilities = players.map((player) => contestUtility(player, cell, c));
  const order = utilities.map((u, index) => [u, index] as const).filter(([u]) => Number.isFinite(u)).sort((x, y) => y[0] - x[0]);
  if (!order.length) return null;
  const top = order[0][0];
  const total = order.reduce((sum, [u]) => sum + Math.exp(u - top), 0);
  const [best, second] = [order[0][1], order[1]?.[1] ?? null];
  return {
    index: best,
    chance: 1 / total,
    runner: second,
    runnerChance: second === null ? 0 : Math.exp(utilities[second] - top) / total,
    reasons: second === null ? [] : contestReasons(players[best], names[best], players[second], names[second], cell, c),
  };
}
