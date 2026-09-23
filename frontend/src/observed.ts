import type { Point, TrackPoint } from './types';

// Clip measured tracking to release → rebound, interpolating boundary frames.
// Never fill missing tracking with a recommended destination.
export function observedRoute(track: TrackPoint[], endTime: number): Point[] {
  const frames = track.filter(p => p.every(Number.isFinite)).slice().sort((a,b) => a[0]-b[0]);
  if (frames.length < 2 || endTime <= 0 || frames[0][0] > 0 || frames.at(-1)![0] < endTime) return [];
  const at = (time: number): Point => {
    const next = frames.findIndex(p => p[0] >= time);
    const b = frames[next];
    if (next === 0 || b[0] === time) return [b[1], b[2]];
    const a = frames[next - 1]; const t = (time - a[0]) / (b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  };
  return [at(0), ...frames.filter(p => p[0] > 0 && p[0] < endTime).map(p => [p[1],p[2]] as Point), at(endTime)];
}

export function routeLength(points: Point[]): number {
  return points.slice(1).reduce((total, p, i) => total + Math.hypot(p[0]-points[i][0], p[1]-points[i][1]), 0);
}
