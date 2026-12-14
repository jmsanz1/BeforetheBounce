import type { AnalysisPayload, Point } from "./types";
import { recommendedPositions } from "./movement.ts";
import { delayedMovement } from "./timeline.ts";

// Descriptive spatial coverage, not the probability of winning the contest.
// A cell belongs to a team if any of its players is within this fixed radius.
export const COVERAGE_RADIUS_M = 1.35;

export function heatmapCoverage(surface: AnalysisPayload["surface"], attack: Point[], defence: Point[]) {
  let total = 0, attackMass = 0, defenceMass = 0;
  const near = (points: Point[], x: number, y: number) => points.some(p => Math.hypot(p[0] - x, p[1] - y) <= COVERAGE_RADIUS_M);
  const cells = surface.map(([x, y, mass, intensity]) => {
    const offensive = near(attack, x, y), defensive = near(defence, x, y);
    const weight = Math.max(0, mass);
    total += weight;
    if (offensive) attackMass += weight;
    if (defensive) defenceMass += weight;
    return { x, y, intensity, offensive, defensive };
  });
  return { cells, attack: total ? attackMass / total : 0, defence: total ? defenceMass / total : 0 };
}

export function planCoverage(data: AnalysisPayload, release = false) {
  return heatmapCoverage(data.surface, data.attackers.map(p => release ? p.start : p.end), data.defenders.map(p => release ? p.start : p.end));
}

export function rimContactTime(data: AnalysisPayload) {
  return Math.max(0, data.observedRimTimeS ?? data.metrics.estimatedRimArrivalS);
}

function at(track: [number, number, number][], time: number, fallback: Point): Point {
    if (!track.length) return fallback;
    if (time <= track[0][0]) return [track[0][1], track[0][2]];
    for (let index = 1; index < track.length; index += 1) {
      if (track[index][0] < time) continue;
      const before = track[index - 1], after = track[index];
      const progress = (time - before[0]) / Math.max(1e-9, after[0] - before[0]);
      return [before[1] + (after[1] - before[1]) * progress, before[2] + (after[2] - before[2]) * progress];
    }
    const last = track.at(-1)!;
    return [last[1], last[2]];
}

export function observedPositionsAtRim(data: AnalysisPayload) {
  const time = rimContactTime(data);
  return {
    attack: data.attackers.map(player => at(player.track, time, player.start)),
    defence: data.defenders.map(player => at(player.track, time, player.start)),
  };
}

export function recommendedPositionsAtRim(data: AnalysisPayload) {
  const time = rimContactTime(data);
  const duration = Math.max(time, data.actualReboundTime || data.flightTime, 1e-3);
  const raw = Math.min(1, time / duration);
  return recommendedPositions(data, index => delayedMovement(raw, duration, data.attackers[index].movementDelayS));
}

export function observedCoverage(data: AnalysisPayload) {
  const positions = observedPositionsAtRim(data);
  return heatmapCoverage(data.surface, positions.attack, positions.defence);
}

export function recommendedCoverage(data: AnalysisPayload) {
  const positions = recommendedPositionsAtRim(data);
  return heatmapCoverage(data.surface, positions.attack, positions.defence);
}


// How close each attacker really stood to the plan when the ball reached the
// rim: 100% on the planned spot, 20 points less per meter away, 0% from 5m.
export const MATCH_ZERO_M = 5;
export type PositionMatch = { players: Record<number, number>; team: number };

export function positionMatch(observed: AnalysisPayload, plan: AnalysisPayload): PositionMatch | null {
  if (observed.shot.id !== plan.shot.id) return null;
  const real = observedPositionsAtRim(observed).attack;
  const planned = recommendedPositionsAtRim(plan).attack;
  const players: Record<number, number> = {};
  const scores: number[] = [];
  observed.attackers.forEach((player, index) => {
    const planIndex = plan.attackers.findIndex(item => item.id === player.id);
    if (planIndex < 0) return;
    const gap = Math.hypot(real[index][0] - planned[planIndex][0], real[index][1] - planned[planIndex][1]);
    players[player.id] = Math.max(0, 1 - gap / MATCH_ZERO_M);
    scores.push(players[player.id]);
  });
  return scores.length ? { players, team: scores.reduce((sum, value) => sum + value, 0) / scores.length } : null;
}
