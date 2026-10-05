export const PRE_MS = 3200;
// Physical seconds after release, independent of slowed explanatory playback.
export function delayedMovement(raw: number, duration: number, delay = 0, finish = 0.9) {
  const elapsed = raw * duration;
  if (elapsed <= delay) return 0;
  const t = Math.max(0, Math.min(1, (elapsed - delay) / Math.max(0.001, duration * finish - delay)));
  return t * t * (3 - 2 * t);
}
export const HEAT_MS = 2000;
export const FADE_MS = 800;
export const ROUTE_MS = 1400;
export const MOVE_MS = 1800;
export const RETURN_MS = 1400;
export const SETTLE_MS = 800;
export const OUTCOME_MS = 3800;
// Real-play comparisons deliberately pause on each attacker so coaches can
// inspect the observed route and the recommendation side by side.
export const REAL_ROUTE_STEP_MS = 2100;
export function timeline(count: number) {
  const heat = PRE_MS;
  const fade = heat + HEAT_MS;
  const routes = fade + FADE_MS;
  const move = routes + Math.max(1, count) * ROUTE_MS;
  const reset = move + MOVE_MS;
  const settle = reset + RETURN_MS;
  const ready = settle + SETTLE_MS;
  return { heat, fade, routes, move, reset, settle, ready, total: ready + OUTCOME_MS };
}

export function playbackTimeline(count: number, mode: "actual" | "simulation", reboundTime: number) {
  const result = timeline(count);
  if (mode === "actual") {
    result.ready = PRE_MS;
    result.total = PRE_MS + Math.max(16, reboundTime * 1000);
  }
  return result;
}

// The real-play workspace explains the release-time model first, then plays
// observed or counterfactual movement against the same recorded miss.
export function realPlayTimeline(count: number, reboundTime: number) {
  const heat = PRE_MS;
  // Add one wall-clock second at the displayed 1x playback rate.
  const fade = heat + 1200 + 1000 * PLAYBACK_BASE_RATE;
  const routes = fade + 500;
  const ready = routes + Math.max(1, count) * REAL_ROUTE_STEP_MS + 450;
  return {
    heat,
    fade,
    routes,
    move: ready,
    reset: ready,
    settle: ready,
    ready,
    total: ready + Math.max(16, reboundTime * 1000),
  };
}

// The displayed 1× pace is the former 0.75× speed.
export type ComparisonPhase = "build-up" | "landing" | "routes" | "outcome";

// Both courts derive these representative frames from the same timeline so
// phase navigation cannot drift between observed and recommended movement.
export function realPlayPhaseFrames(count: number, reboundTime: number): Record<ComparisonPhase, number> {
  const times = realPlayTimeline(count, reboundTime);
  return {
    "build-up": PRE_MS * 0.6,
    landing: times.heat + Math.min(900, (times.fade - times.heat) * 0.55),
    routes: times.routes + Math.min(REAL_ROUTE_STEP_MS * 0.55, (times.ready - times.routes) * 0.5),
    outcome: times.ready + Math.max(1, (times.total - times.ready) * 0.94),
  };
}

export const PLAYBACK_BASE_RATE = 0.75;
