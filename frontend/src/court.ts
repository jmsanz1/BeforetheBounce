import type { AnalysisPayload, Point } from "./types";

// One coordinate system for both views. Analytics always use the original data.
export const HOOP_X = -41.75 * 0.3048;
export const BASELINE = -47 * 0.3048;
export const HALF_WIDTH = 25 * 0.3048;
export const THREE_RADIUS = 6.75;
export const CORNER_Y = 6.6;

// Broadcast tracking locates the player's center, not their feet. Near a
// classified three, separate the presentation marker from the line and retain
// the measured position as a small anchor. Never change model inputs.
export function shooterOffset(data: AnalysisPayload): Point {
  if (!/three/i.test(data.shot.region)) return [0, 0];
  const [x, y] = data.shotStart;
  const cornerBreak = HOOP_X + Math.sqrt(THREE_RADIUS ** 2 - CORNER_Y ** 2);
  if (x <= cornerBreak) {
    const gap = Math.abs(y) - CORNER_Y;
    return gap > -0.45 && gap < 0.32 ? [0, Math.sign(y || 1) * (0.32 - gap)] : [0, 0];
  }
  const radius = Math.hypot(x - HOOP_X, y);
  const gap = radius - THREE_RADIUS;
  if (gap <= -0.45 || gap >= 0.32) return [0, 0];
  return [(x - HOOP_X) / radius * (0.32 - gap), y / radius * (0.32 - gap)];
}

export function displayPosition(data: AnalysisPayload, name: string, point: Point): Point {
  if (name !== data.shot.shooter) return point;
  const offset = shooterOffset(data);
  return [point[0] + offset[0], point[1] + offset[1]];
}
