/** Wording for the long-rebound note, kept free of React so it can be tested. */

import type { LongReboundSplit } from "./types";

const pct = (value: number) => `${Math.round(100 * value)}%`;
const seconds = (value: number) => `${value.toFixed(1)} s`;
const metres = (value: number) => `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)} m`;

/** Null when there is too little long-rebound mass to be worth a line. */
export function longReboundLines(split: LongReboundSplit | undefined): { lead: string; detail: string } | null {
  if (!split || split.longShare < 0.05 || split.attackLong == null) return null;
  const timing = split.longCatchS != null && split.shortCatchS != null
    ? `, staying off the rim about ${seconds(split.longCatchS)} against ${seconds(split.shortCatchS)} for the short ones`
    : "";
  const lead = `${pct(split.longShare)} of likely misses come down more than ${metres(split.longM)} from the rim${timing}.`;
  const short = split.attackShort == null ? "" : ` and ${pct(split.attackShort)} of the short ones`;
  const best = split.bestLong && split.bestLong.share >= 0.01 ? ` Best placed for a long ball: ${split.bestLong.player} (${pct(split.bestLong.share)}).` : "";
  return { lead, detail: `In the model, this plan wins ${pct(split.attackLong)} of the long rebounds${short}.${best}` };
}
