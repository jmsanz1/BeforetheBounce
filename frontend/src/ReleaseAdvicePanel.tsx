import { useEffect, useState } from "react";
import { loadReleaseAdvice } from "./api";
import { adviceHeadline, adviceLine } from "./releaseAdvice";
import type { AttackerAction, ReleaseAdvice } from "./types";

/**
 * What a coach controls: where the rebounders stand when the ball leaves the
 * hand. Roles stay as displayed; each row moves one rebounder a single step
 * and reports the modelled change. Loaded on its own so the replay never waits.
 */
export default function ReleaseAdvicePanel({ shotId, roles }: { shotId: string; roles?: Record<number, AttackerAction> }) {
  const [state, setState] = useState<{ key: string; advice: ReleaseAdvice | null; failed: boolean }>({ key: "", advice: null, failed: false });
  const key = `${shotId}|${roles ? JSON.stringify(roles) : "model"}`;
  useEffect(() => {
    const controller = new AbortController();
    loadReleaseAdvice(shotId, controller.signal, roles)
      .then((advice) => setState({ key, advice, failed: false }))
      .catch((error) => { if (error?.name !== "AbortError") setState({ key, advice: null, failed: true }); });
    return () => controller.abort();
    // `key` stands for shotId and roles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state.key === key ? state : null;
  if (current?.failed) return null;
  const advice = current?.advice ?? null;
  const top = advice ? Math.max(advice.minGain, ...advice.players.map((player) => player.gain)) : 1;
  return <section className="panel release-advice" aria-label="Release-position advice" aria-busy={!advice}>
    <div className="section-heading">
      <div><span className="eyebrow">Before the shot</span><h2>Where to start from</h2></div>
      <p>The roles in the sidebar are held fixed. Each rebounder is moved one step from where they stood at release, their defender follows, and the plan is scored again. A modeled counterfactual, not what would have happened.</p>
    </div>
    {!advice ? <p className="release-headline is-loading">Scoring one step for each rebounder…</p> : <>
      <p className="release-headline">{adviceHeadline(advice)}</p>
      {advice.players.length > 0 && <ul className="release-rows">
        {advice.players.map((player) => <li key={player.playerId} className={player.material ? "is-material" : ""}>
          <strong>{player.player}</strong>
          <span className="release-line">{adviceLine(player, advice.stepM)}</span>
          <span className="release-track" aria-hidden="true"><span style={{ width: `${player.material ? Math.max(4, 100 * player.gain / top) : 0}%` }} /></span>
        </li>)}
      </ul>}
    </>}
  </section>;
}
