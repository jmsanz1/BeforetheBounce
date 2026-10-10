import type { AnalysisPayload, Point } from "./types";

// Both members of a matchup progress together. Backend endpoints already cap
// defender travel by attacker travel, so this also preserves the speed limit.
export function recommendedPositions(data: Pick<AnalysisPayload, "attackers" | "defenders">, progress: (index: number) => number) {
  const amount = data.attackers.map((_, index) => Math.max(0, Math.min(1, progress(index))));
  const interpolate = (start: Point, end: Point, t: number): Point => [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
  return {
    attack: data.attackers.map((item, index) => interpolate(item.start, item.end, amount[index])),
    defence: data.defenders.map(item => {
      const index = data.attackers.findIndex(attacker => attacker.name === item.matchup);
      return interpolate(item.start, item.end, index < 0 ? 0 : amount[index]);
    }),
  };
}
