/** Wording for the release-position advice, kept free of React so it can be tested. */

import type { ReleaseAdvice, ReleaseAdvicePlayer } from "./types";

const points = (value: number) => {
  const rounded = Math.round(100 * Math.abs(value));
  return `${rounded} ${rounded === 1 ? "point" : "points"}`;
};

const metres = (value: number) => (value === 1 ? "a meter" : `${value.toFixed(1)} m`);

/** One planned rebounder's row: where to start and what the model says it is worth. */
export function adviceLine(player: ReleaseAdvicePlayer, stepM: number): string {
  if (!player.material) return "Already well placed: no step of this size adds a point.";
  return `Start ${metres(stepM)} ${player.direction}: +${points(player.gain)}.`;
}

/** The single sentence above the rows. Always a modelled counterfactual, never a result. */
export function adviceHeadline(advice: ReleaseAdvice): string {
  if (!advice.players.length) return "This plan sends no rebounder whose starting spot can be coached: the shooter's position is the shot.";
  const best = advice.best;
  if (!best) return `No single step of ${metres(advice.stepM)} would change this plan by a point. The release positions already suit it.`;
  return `In the model, had ${best.player} started ${metres(advice.stepM)} ${best.direction}, the same plan would be worth ${Math.round(100 * best.probability)}% instead of ${Math.round(100 * advice.planProbability)}%.`;
}
