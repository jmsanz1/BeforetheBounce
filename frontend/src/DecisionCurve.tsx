import type { AnalysisPayload } from "./types";

type Candidate = NonNullable<AnalysisPayload["modelRecommendation"]>["candidates"][number];

/**
 * The trade-off the coach owns: expected offensive rebound for every number of
 * rebounders the model evaluated, with the transition-unsafe plans marked.
 * Clicking a bar applies that plan's roles.
 */
export default function DecisionCurve({ candidates, selected, displayed, onPick }: {
  candidates: Candidate[];
  selected: number;
  displayed: number | null;
  onPick: (candidate: Candidate) => void;
}) {
  const ordered = [...candidates].sort((a, b) => a.rebounders - b.rebounders);
  const top = Math.max(0.05, ...ordered.map((c) => c.expectedOffensiveRebound));
  const best = ordered.reduce((a, b) => b.expectedOffensiveRebound > a.expectedOffensiveRebound ? b : a, ordered[0]);
  return <section className="panel decision-curve" aria-label="Rebounders against expected offensive rebound">
    <div className="section-heading">
      <div><span className="eyebrow">The coach's call</span><h2>How many to send</h2></div>
      <p>Each bar is the best plan the model can build with that many rebounders. Hatched bars leave the attack outnumbered in transition. Outlined bars send more rebounders than the ten games show in any number, so the model never picks them itself. Pick a bar to apply it.</p>
    </div>
    <div className="decision-bars">
      {ordered.map((candidate) => {
        const share = candidate.expectedOffensiveRebound;
        const isSelected = candidate.rebounders === selected;
        const isShown = displayed === candidate.rebounders;
        const labelled = isSelected || isShown || candidate === best;
        const tip = `${candidate.rebounders} rebounder${candidate.rebounders === 1 ? "" : "s"}: ${Math.round(100 * share)}% expected offensive rebound, ${Math.round(100 * candidate.attackCoverage)}% attack coverage${candidate.transitionSafe ? "" : " · leaves the attack outnumbered in transition"}${candidate.withinEvidence === false ? " · larger than any crash the observed games support" : ""}`;
        return <button key={candidate.rebounders} type="button" title={tip} aria-label={tip}
          className={`decision-bar ${isSelected ? "is-model" : ""} ${isShown ? "is-shown" : ""} ${candidate.transitionSafe ? "" : "is-unsafe"} ${candidate.withinEvidence === false ? "is-thin-evidence" : ""}`}
          onClick={() => onPick(candidate)}>
          <span className="decision-value">{labelled ? `${Math.round(100 * share)}%` : ""}</span>
          <span className="decision-track"><span className="decision-fill" style={{ height: `${Math.max(2, 100 * share / top)}%` }} /></span>
          <span className="decision-count">{candidate.rebounders}</span>
          {isSelected && <span className="decision-tag">Model</span>}
        </button>;
      })}
    </div>
    <p className="decision-axis">Rebounders · bar height is expected offensive rebound under the fitted contest{ordered.some((c) => c.reachesArea === false) ? ` · only ${ordered.filter((c) => c.reachesArea !== false).length - 1} can reach the rebounding area from where they stood at release` : ""}</p>
  </section>;
}
