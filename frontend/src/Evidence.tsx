import { useCallback, useEffect, useState, type ReactNode } from "react";
import DetailsDialog from "./DetailsDialog";
import { axisMax, barShare, findingById, interval, percent, signed } from "./evidenceMath";
import type {
  CrashCostFinding, CrashSplitsFinding, MatchOneBackFinding, ZoneOptionsFinding,
  BodiesFinding, FlightFinding, FrequencyFinding, HelpersFinding, InsideFinding, InsightsReport, PotentialFinding,
  PresenceFinding, QuickStrikeFinding, SecondChanceFinding, UncontestedFinding, ValueFinding,
} from "./types";

type Series = "attack" | "attack-soft" | "defence" | "defence-soft" | "neutral" | "muted";
interface Bar { label: string; value: number; display: string; note?: string; tip: string; series?: Series }

const NET_LABELS = ["−3 or fewer", "−2", "−1", "Even", "+1 or more"];
const SHOT_NAMES = { close: "Close shots", mid: "Mid-range twos", three: "Threes" } as const;

/**
 * Vertical bars on one shared axis. Every bar carries its value as text and a
 * tooltip, so nothing is read from colour or height alone.
 */
function Columns({ bars, max, groups, label, mini }: { bars: Bar[]; max: number; groups?: number; label: string; mini?: boolean }) {
  return <div className={`evidence-columns ${groups ? "is-grouped" : ""} ${mini ? "is-mini" : ""}`} role="img" aria-label={label}
    style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}>
    {bars.map((bar, index) => <div key={`${bar.label}-${index}`}
      className={`evidence-column ${groups && index % groups === groups - 1 && index < bars.length - 1 ? "ends-group" : ""}`} title={bar.tip}>
      <span className="evidence-column-value">{bar.display}</span>
      <span className="evidence-column-track"><span className={`evidence-fill is-${bar.series ?? "neutral"}`} style={{ height: `${100 * barShare(bar.value, max)}%` }} /></span>
      <span className="evidence-column-label">{bar.label}</span>
      {bar.note && <span className="evidence-column-note">{bar.note}</span>}
    </div>)}
  </div>;
}

function Rows({ bars, max, label, mini }: { bars: Bar[]; max: number; label: string; mini?: boolean }) {
  return <div className={`evidence-rows ${mini ? "is-mini" : ""}`} role="img" aria-label={label}>
    {bars.map((bar) => <div key={bar.label} className="evidence-row" title={bar.tip}>
      <span className="evidence-row-label">{bar.label}</span>
      <span className="evidence-row-track"><span className={`evidence-fill is-${bar.series ?? "neutral"}`} style={{ width: `${100 * barShare(bar.value, max)}%` }} /></span>
      <span className="evidence-row-value">{bar.display}</span>
    </div>)}
  </div>;
}

/** One bar split into parts that add up to a whole, each labelled under the bar. */
interface TransferProps {
  offensive: { contested: number; uncontested: number };
  defensive: { contested: number; uncontested: number };
  recoverable: number;
  radius: string;
  winRate: string;
  label: string;
}

/**
 * Offensive and defensive rebounds of a team's misses on one scale. The
 * unchallenged defensive part is projected, through a band, onto the
 * offensive bar as the rebounds it could yield if it were fought.
 */
function Transfer({ offensive, defensive, recoverable, radius, winRate, label }: TransferProps) {
  const scale = Math.max(offensive.contested + offensive.uncontested + recoverable, defensive.contested + defensive.uncontested);
  const pct = (value: number) => 100 * value / scale;
  // The share of the unchallenged defensive rebounds that fighting would win
  // is cut from the end of the defensive bar and carried down to the end of
  // the offensive one, where it lands as the projected gain.
  const kept = Math.max(0, defensive.uncontested - recoverable);
  const stolenStart = pct(defensive.contested + kept);
  const stolenEnd = stolenStart + pct(recoverable);
  const offensiveEnd = pct(offensive.contested + offensive.uncontested);
  const projectedEnd = offensiveEnd + pct(recoverable);
  // A number is printed inside a segment only when it fits.
  const segment = (value: number, className: string, tip: string, shown = value) => <span className={className} style={{ width: `${pct(value)}%` }} title={tip}>{pct(value) >= 9 ? shown.toFixed(1) : ""}</span>;
  return <div className="transfer" role="img" aria-label={label}>
    <span className="transfer-label" style={{ gridRow: 1 }}>Defense</span>
    <div className="transfer-track" style={{ gridRow: 1 }}>
      {segment(defensive.contested, "evidence-fill is-defence", `${defensive.contested.toFixed(1)} defensive rebounds taken with an attacker within ${radius}`)}
      {segment(kept, "evidence-fill is-defence-soft", `${defensive.uncontested.toFixed(1)} defensive rebounds taken with no attacker within ${radius}`, defensive.uncontested)}
      <span className="transfer-stolen" style={{ width: `${pct(recoverable)}%` }} title={`${winRate} of the ${defensive.uncontested.toFixed(1)} unchallenged defensive rebounds: what fighting them would win`} />
    </div>
    <b className="transfer-total" style={{ gridRow: 1 }}>{(defensive.contested + defensive.uncontested).toFixed(1)}</b>
    <div className="transfer-link-wrap">
      <svg className="transfer-link" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`${stolenStart},0 ${stolenEnd},0 ${projectedEnd},100 ${offensiveEnd},100`} />
        <line x1={stolenStart} y1="0" x2={offensiveEnd} y2="100" vectorEffect="non-scaling-stroke" />
        <line x1={stolenEnd} y1="0" x2={projectedEnd} y2="100" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
    <span className="transfer-label" style={{ gridRow: 3 }}>Offense</span>
    <div className="transfer-track" style={{ gridRow: 3 }}>
      {segment(offensive.contested, "evidence-fill is-attack", `${offensive.contested.toFixed(1)} offensive rebounds won with a defender within ${radius}`)}
      {segment(offensive.uncontested, "evidence-fill is-attack-soft", `${offensive.uncontested.toFixed(1)} offensive rebounds won with no defender within ${radius}`)}
      <span className="transfer-projected" style={{ width: `${pct(recoverable)}%` }} title={`+${recoverable.toFixed(1)} if the unchallenged defensive rebounds were fought and won at the contested rate (${winRate})`} />
      <b className="transfer-projected-label">+{recoverable.toFixed(1)}</b>
    </div>
    <b className="transfer-total" style={{ gridRow: 3 }}>{(offensive.contested + offensive.uncontested).toFixed(1)}</b>
    <ul className="kpi-split-legend transfer-legend">
      <li><i className="evidence-swatch is-defence" aria-hidden="true" /><i className="evidence-swatch is-attack" aria-hidden="true" />contested</li>
      <li><i className="evidence-swatch is-defence-soft" aria-hidden="true" /><i className="evidence-swatch is-attack-soft" aria-hidden="true" />unchallenged</li>
      <li><i className="evidence-swatch is-projected" aria-hidden="true" />could be ours</li>
    </ul>
  </div>;
}

/**
 * Rebound distance bands for display: the bands beyond 3m are merged, because
 * the one beyond 5m holds a handful of rebounds.
 */
function lengthBands(rows: Array<{ label: string; share: number; shots: number }>) {
  const near = rows.filter((row) => !row.label.startsWith("3") && !row.label.startsWith("over"));
  const far = rows.filter((row) => row.label.startsWith("3") || row.label.startsWith("over"));
  const farShots = far.reduce((sum, row) => sum + row.shots, 0);
  const compact = (label: string) => label.replace("under ", "<").replace("-", "–").replace(" m", "m");
  return [
    ...near.map((row) => ({ ...row, label: compact(row.label) })),
    ...(farShots ? [{ label: ">3m", shots: farShots, share: far.reduce((sum, row) => sum + row.share * row.shots, 0) / farShots }] : []),
  ];
}

/** A closed-by-default note on how a card's numbers are computed. */
function Method({ items }: { items: ReactNode[] }) {
  return <details className="method-note-details">
    <summary>How it is calculated</summary>
    <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
  </details>;
}

function Legend({ items }: { items: Array<[Series | "marker", string]> }) {
  return <ul className="evidence-legend">{items.map(([series, text]) => <li key={text}><i className={`evidence-swatch is-${series}`} aria-hidden="true" />{text}</li>)}</ul>;
}

function Block({ kicker, title, lead, children, note }: { kicker: string; title: string; lead: ReactNode; children: ReactNode; note?: ReactNode }) {
  return <section className="evidence-block">
    <div className="evidence-block-copy"><span className="eyebrow">{kicker}</span><h2>{title}</h2><p>{lead}</p>{note && <div className="evidence-block-note">{note}</div>}</div>
    <div className="evidence-block-figure">{children}</div>
  </section>;
}

function Figure({ title, children, caption }: { title: string; children: ReactNode; caption?: ReactNode }) {
  return <figure className="evidence-figure"><figcaption>{title}</figcaption>{children}{caption && <p className="evidence-caption">{caption}</p>}</figure>;
}

interface Stat { value: string; label: string; series: Series; aside?: string }

/**
 * One idea per card: a plain-language takeaway, at most three numbers, one
 * small chart and a footnote. Everything else lives behind Details.
 */
function Idea({ kicker, takeaway, stats, foot, children, onDetails }: {
  kicker: string; takeaway: ReactNode; stats: Stat[]; foot: ReactNode; children: ReactNode; onDetails: () => void;
}) {
  return <article className="kpi-card idea-card">
    <header><span className="kpi-kicker">{kicker}</span><button type="button" className="kpi-details" aria-haspopup="dialog" onClick={onDetails}>Details</button></header>
    <h2 className="idea-takeaway">{takeaway}</h2>
    {stats.length > 0 && <div className="idea-stats" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>{stats.map((stat) => <div key={stat.label} className={`idea-stat is-${stat.series}`}><strong>{stat.value}{stat.aside && <small className="idea-stat-aside">{stat.aside}</small>}</strong><span>{stat.label}</span></div>)}</div>}
    <div className="kpi-chart">{children}</div>
    <small className="kpi-sub">{foot}</small>
  </article>;
}

type BlockId = "free" | "how" | "risk";
type CardId = "opportunity" | "tradeoff" | "how";
const shots = (count: number) => `n=${count}`;

export default function Evidence({ report, onOpenLab }: { report: InsightsReport; onOpenLab: () => void }) {
  const [open, setOpen] = useState<CardId | null>(null);
  const [headlineOpen, setHeadlineOpen] = useState(false);
  useEffect(() => {
    if (!headlineOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !(event.target as HTMLElement).closest(".headline-copy")) setHeadlineOpen(false);
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", close);
    return () => { window.removeEventListener("keydown", close); window.removeEventListener("mousedown", close); };
  }, [headlineOpen]);
  const closeDetails = useCallback(() => setOpen(null), []);
  const importance = <T,>(id: string) => findingById(report.importance, id) as unknown as T | undefined;
  const finding = <T,>(id: string) => findingById(report.findings, id) as unknown as T | undefined;
  const frequency = importance<FrequencyFinding>("frequency");
  const second = importance<SecondChanceFinding>("second_chance");
  const potential = importance<PotentialFinding>("potential");
  const helpers = importance<HelpersFinding>("helpers");
  const presence = importance<PresenceFinding>("presence");
  const zoneOptions = importance<ZoneOptionsFinding>("zone_options");
  const hotNet = zoneOptions?.measures.find((measure) => measure.id === "hot_net");
  const insideMeasure = zoneOptions?.measures.find((measure) => measure.id === "inside");
  const quick = importance<QuickStrikeFinding>("quick_strike");
  const free = importance<UncontestedFinding>("uncontested");
  const value = finding<ValueFinding>("value");
  const bodies = finding<BodiesFinding>("bodies");
  const inside = finding<InsideFinding>("inside");
  const flight = finding<FlightFinding>("flight");
  const crashCost = finding<CrashCostFinding>("crash_cost");
  const crashSplits = importance<CrashSplitsFinding>("crash_splits");
  const headline = importance<MatchOneBackFinding>("match_one_back");

  const quickMax = quick ? axisMax([...quick.by_attackers_back, ...quick.by_crashers, ...quick.by_deepest_attacker, ...quick.one_back_by_who].map((row) => row.quick_score_rate), 0.05) : 0.25;
  const rateMax = axisMax([
    ...(zoneOptions?.measures.flatMap((row) => row.rates) ?? []),
    ...(helpers?.rates ?? []), ...(helpers?.by_class.flatMap((row) => row.rates) ?? []), ...(inside?.rates ?? []),
    ...(bodies?.rates ?? []), ...(bodies?.release_rates ?? []),
  ].map((row) => row.rate), 0.1);
  const nobodyBack = quick?.by_attackers_back[0];
  const twoBack = quick?.by_attackers_back.at(-1);
  const oneBackOther = quick?.one_back_by_who.find((row) => row.label === "another player");
  const oneBackShooter = quick?.one_back_by_who.find((row) => row.label === "the shooter");
  const perGame = potential?.per_team_game;

  const byContest = potential?.by_contest_per_team_game;
  const radius = potential ? `${potential.radius_m.toFixed(0)} m` : "";
  const transfer = byContest && potential ? <Transfer
    offensive={{ contested: byContest.offensive_contested, uncontested: byContest.offensive_uncontested }}
    defensive={{ contested: byContest.defensive_contested, uncontested: byContest.defensive_uncontested }}
    recoverable={potential.recoverable_per_team_game}
    radius={radius}
    winRate={percent(potential.contested_win_rate)}
    label="Offensive and defensive rebounds of a team's misses per game, contested or unchallenged, with the unchallenged defensive ones projected onto possible offensive rebounds"
  /> : null;

  const details: Partial<Record<BlockId, { title: string; body: ReactNode }>> = {};


  const longFree = free ? (() => {
    const rows = free.by_rebound_length.filter((row) => row.label.startsWith("3") || row.label.startsWith("over"));
    const total = rows.reduce((sum, row) => sum + row.shots, 0);
    return total ? rows.reduce((sum, row) => sum + row.share * row.shots, 0) / total : null;
  })() : null;
  if (free) details.free = { title: "Rebounds given away", body: <>
  <section className="details-intro">
    <span className="eyebrow">The room to act</span>
    <h2>{`${percent(free.uncontested_defensive_share)} of the rival's rebounds come with no attacker near`}</h2>
    <p>No attacker near = nobody from the shooting team within {free.radius_m.toFixed(0)}m when the defender grabs the ball.</p>
    <ul className="details-facts is-four">
      <li><b>It's one-sided.</b> Only {percent(free.uncontested_offensive_share)} of offensive rebounds come with no defender near.</li>
      <li><b>Long balls are given away.</b> Beyond 3m from the rim, {longFree === null ? "more than half" : percent(longFree)} have no attacker near.</li>
      <li><b>Attackers stand still.</b> From the shot until the ball hits the rim, {percent(free.attackers_closing_under_half_metre)} move less than half a meter toward it.</li>
      <li><b>Crashers stay home.</b> Of the attackers <span className="nowrap">3–6m</span> from the rim at the shot, only {percent(free.in_range_reached_zone)} get within 3m in time.</li>
    </ul>
  </section>
  <div className="details-figures">
    <h3 className="details-figures-title">% of defensive rebounds with no attacker near</h3>
    <div className="evidence-pair">
      <Figure title="By distance from the rim">
        <Columns label="Unchallenged defensive rebounds by distance from the rim" max={1}
          bars={lengthBands(free.by_rebound_length).map((row) => ({ label: row.label, value: row.share, display: percent(row.share), note: shots(row.shots), series: "defence" as Series, tip: `${percent(row.share, 1)} of ${row.shots} defensive rebounds caught ${row.label} from the rim had no attacker within 2m` }))} />
      </Figure>
      {free.by_shot_class_and_length?.length ? <Figure title="By shot type: short vs long (3m from the rim)">
        <Columns label="Unchallenged defensive rebounds by shot type, short and long" groups={2} max={1}
          bars={free.by_shot_class_and_length.map((row) => ({ label: row.length === "short" ? "Short" : "Long", value: row.share, display: percent(row.share), note: shots(row.shots), series: (row.length === "short" ? "defence-soft" : "defence") as Series, tip: `${SHOT_NAMES[row.shot_class as keyof typeof SHOT_NAMES]}, ${row.length} rebounds: ${percent(row.share, 1)} of ${row.shots} unchallenged` }))} />
        <div className="evidence-group-labels">{(["close", "mid", "three"] as const).map((name) => <span key={name}>{SHOT_NAMES[name]}{name === "mid" ? " (3–6.75m)" : ""}</span>)}</div>
      </Figure> : null}
    </div>
  </div>
  </> };

  // Worked example for the coach's question: what does one more crasher buy,
  // once the higher chance of the rebound and the extra transition risk are
  // both priced? Change in expected points per miss =
  //   (change in offensive-rebound rate) x (value of winning the rebound)
  //   - (defensive-rebound rate after) x (change in transition points per defensive rebound).
  const crashStep = (() => {
    if (!crashCost || !value || !quick) return null;
    const from = crashCost.by_crashers.find((row) => row.label === "2");
    const to = crashCost.by_crashers.find((row) => row.label === "3+");
    const costFrom = quick.by_crashers.find((row) => row.label === "2");
    const costTo = quick.by_crashers.find((row) => row.label === "3+");
    if (!from || !to || !costFrom || !costTo) return null;
    const gain = (to.offensive_rebound_rate - from.offensive_rebound_rate) * value.value_points;
    const cost = (1 - to.offensive_rebound_rate) * (costTo.quick_points - costFrom.quick_points);
    return { from, to, costFrom, costTo, gain, cost, net: gain - cost };
  })();
  const oneBack = quick?.by_attackers_back[1];
  const quickPointsMax = quick ? axisMax([...quick.by_attackers_back, ...quick.by_deepest_attacker].map((row) => row.quick_points), 0.2) : 1;
  if (zoneOptions && hotNet && inside && flight) details.how = { title: "How it is won", body: <>
  <section className="details-intro">
    <span className="eyebrow">How it is won</span>
    <h2>The defense usually has more bodies where the ball comes down</h2>
    <p>Hot zone = where {percent(zoneOptions.hot_zone_share)} of rebounds of that shot type and side land. Bodies are counted when the ball reaches the rim.</p>
    <ul className="details-facts is-four">
      <li><b>Outnumbered.</b> {crashSplits ? <>In the hot zone the defense has {crashSplits.hot_defenders_mean.toFixed(1)} players and the attack {crashSplits.hot_attackers_mean.toFixed(1)}; the attack has fewer players there on {percent(crashSplits.outnumbered_share)} of misses.</> : "The attack is usually short in the hot zone."}</li>
      <li><b>Every body counts.</b> Each extra attacker over the defense multiplies the chance of an offensive rebound by {hotNet.risk_ratio.toFixed(1)}.</li>
      <li><b>Get inside your man.</b> Each attacker nearer the rim than their own defender multiplies the chance by {insideMeasure ? insideMeasure.risk_ratio.toFixed(1) : inside.odds_ratio_per_attacker.toFixed(1)}.</li>
      <li><b>It is decided in the flight.</b> The team nearest the landing spot wins {percent(flight.release.nearest_team_wins)} measured at the shot, {percent(flight.rim.nearest_team_wins)} when the ball reaches the rim.</li>
    </ul>
  </section>
  <div className="details-figures">
    <h3 className="details-figures-title">% of offensive rebounds</h3>
    <div className="evidence-pair">
      <Figure title="By attackers minus defenders in the hot zone">
        <Columns label="Offensive-rebound rate by attackers minus defenders in the hot zone" max={rateMax}
          bars={hotNet.rates.map((row, index) => ({ label: NET_LABELS[index] ?? row.label, value: row.rate, display: percent(row.rate), note: shots(row.shots), series: "attack" as Series, tip: `${percent(row.rate, 1)} over ${row.shots} misses` }))} />
      </Figure>
      <Figure title="By attackers nearer the rim than their own defender">
        <Columns label="Offensive-rebound rate by attackers inside their matchup" max={rateMax}
          bars={inside.rates.map((row) => ({ label: `${row.label} inside`, value: row.rate, display: percent(row.rate), note: shots(row.shots), series: "attack" as Series, tip: `${row.label} attackers inside their matchup: ${percent(row.rate, 1)} over ${row.shots} misses` }))} />
      </Figure>
    </div>
  </div>
  </> };

  if (quick && value && nobodyBack && oneBack && twoBack) details.risk = { title: "The risk", body: <>
  <section className="details-intro">
    <span className="eyebrow">The risk</span>
    <h2>Crashing pays, as long as one player gets back</h2>
    <p>Transition = the rival's next chance, tagged by SkillCorner, after a defender grabs our miss. Back = an attacker already past the three-point line, on the way to defense, when the ball hits the rim.</p>
    <ul className="details-facts is-four">
      <li><b>A rebound is worth {value.value_points.toFixed(2)} points</b>, once the rival's next possession is taken off.</li>
      <li><b>Nobody back is expensive.</b> The rival scores {nobodyBack.quick_points.toFixed(2)} points in transition per rebound; with one back {oneBack.quick_points.toFixed(2)}, with two {twoBack.quick_points.toFixed(2)}.</li>
      <li><b>One more crasher pays.</b> {crashStep ? <>From two crashers to three, per 100 misses: +{(100 * crashStep.gain).toFixed(0)} points in rebounds, −{(100 * crashStep.cost).toFixed(0)} in extra transition, net +{(100 * crashStep.net).toFixed(0)}.</> : "More rebounds outweigh the extra transition."}</li>
      <li><b>Who stays back matters.</b> {oneBackOther && oneBackShooter ? <>With one back, the rival scores in transition after {percent(oneBackOther.quick_score_rate)} of its rebounds if it is a teammate, {percent(oneBackShooter.quick_score_rate)} if it is the shooter left at the arc.</> : "A set teammate protects better than the shooter left at the arc."}</li>
    </ul>
  </section>
  <div className="details-figures">
    <h3 className="details-figures-title">Rival transition points per defensive rebound</h3>
    <div className="evidence-pair">
      <Figure title="By attackers back">
        <Columns label="Rival transition points by attackers back" max={quickPointsMax}
          bars={quick.by_attackers_back.map((row) => ({ label: `${row.label} back`, value: row.quick_points, display: row.quick_points.toFixed(2), note: shots(row.shots), series: "defence" as Series, tip: `${row.label} attackers back: ${row.quick_points.toFixed(2)} rival transition points per defensive rebound` }))} />
      </Figure>
      <Figure title="By where the deepest attacker is">
        <Columns label="Rival transition points by depth of the deepest attacker" max={quickPointsMax}
          bars={quick.by_deepest_attacker.map((row) => ({ label: row.label.replace(" m", "m").replace("arc to", "Arc to").replace("inside", "Inside").replace("beyond", "Beyond"), value: row.quick_points, display: row.quick_points.toFixed(2), note: shots(row.shots), series: "defence" as Series, tip: `Deepest attacker ${row.label}: ${row.quick_points.toFixed(2)} rival transition points per defensive rebound` }))} />
      </Figure>
    </div>
  </div>
  </> };

  const cards: Record<CardId, { title: string; blocks: BlockId[] }> = {
    opportunity: { title: "Rebounds in play", blocks: ["free"] },
    tradeoff: { title: "The risk", blocks: ["risk"] },
    how: { title: "How it is won", blocks: ["how"] },
  };
  const active = open ? cards[open] : undefined;
  const bootstrap = report.scope.interval;
  const methods: Record<CardId, ReactNode[]> = {
    opportunity: [
      <><b>Where the data comes from.</b> SkillCorner tracks every player and the ball in {report.scope.games} games of the Liga Endesa ACB 2025/26, and records each shot and rebound. We use every missed field goal in which all ten players are located on court: {report.scope.missed_field_goals} misses. Misses on free throws are not used, because players line up and nobody chooses whether to crash.</>,
      <><b>What "no attacker near" means.</b> We look at the exact moment a defender catches the rebound and measure how far the closest attacker is from them. If no attacker is within 2 meters, nobody from the shooting team was really fighting for that ball. Rebounds that nobody catches, usually because the ball goes out of bounds, are left out.</>,
      <><b>Short and long rebounds.</b> The distance is measured from the rim to the spot where the ball is caught. We call a rebound long when it is caught 3 meters or more away from the rim.</>,
      <><b>Where "+{potential ? potential.recoverable_per_team_game.toFixed(1) : "2.2"} could be ours" comes from.</b> When an attacker does fight for a rebound, the offense wins it {potential ? percent(potential.contested_win_rate) : "35%"} of the time. We apply that same rate to the {potential ? potential.per_team_game.lost_uncontested.toFixed(1) : "6.3"} rebounds a game that nobody from the offense fought for. It is an upper bound, because it assumes every one of them could have been reached.{potential ? ` Range: ${potential.recoverable_ci[0].toFixed(1)} to ${potential.recoverable_ci[1].toFixed(1)}.` : ""}</>,
      <><b>How sure we are.</b> The ranges above are computed as in the headline: the ten games are redrawn at random 2,000 times and the range is where 95% of the results fall. The full explanation is in the Details next to the headline.</>,
      <><b>Statistics used.</b> No model on this card: the numbers are counts and shares of what happened.</>,
    ],
    how: [
      <><b>The hot zone.</b> A miss from the corner and a layup bounce to different places. So for each miss we look at the rebounds of similar shots, same type (close, mid-range or three) and same side of the court, in the other nine games, and find the smallest area where 75% of them landed. That area is the hot zone for that miss. The game the miss belongs to is never used to draw its own zone.</>,
      <><b>Counting bodies.</b> At the moment the ball hits the rim, we count how many attackers and how many defenders are inside that hot zone, and take the difference.</>,
      <><b>Where "×{hotNet ? hotNet.risk_ratio.toFixed(1) : "1.4"}" comes from.</b> We fit a statistical model that relates the chance of an offensive rebound to that difference in bodies, comparing shots of the same type so that layups and threes are not mixed up. It says that each extra attacker over the defense multiplies the chance of winning the rebound by {hotNet ? hotNet.risk_ratio.toFixed(1) : "1.4"} on average. In statistics this is called a risk ratio; the same effect expressed as odds would be {hotNet ? hotNet.odds_ratio.toFixed(2) : "1.65"}.{hotNet ? ` Range: ${hotNet.risk_ratio_ci[0].toFixed(2)} to ${hotNet.risk_ratio_ci[1].toFixed(2)}.` : ""}</>,
      <><b>Why this way of counting.</b> We tried four ways of counting bodies near the rebound and kept the one that best tells apart the rebounds the offense won from those it lost, testing each game with a model built only from the other nine. Score, where 0.5 would be a coin toss: {zoneOptions ? zoneOptions.measures.map((m) => `${m.title.toLowerCase()} ${m.held_out_auc.toFixed(2)}`).join("; ") : ""}.</>,
      <><b>How sure we are.</b> The ranges above are computed as in the headline: the ten games are redrawn at random 2,000 times and the range is where 95% of the results fall. The full explanation is in the Details next to the headline.</>,
      <><b>Statistics used.</b> The hot zone is drawn with a kernel density estimate: each past rebound spreads a small bump (0.8m wide) over a 0.5m grid, and the bumps are added up. The ×{hotNet ? hotNet.risk_ratio.toFixed(1) : "1.4"} comes from a Poisson regression with a log link, which turns a coefficient into a ratio of probabilities; shot type enters as a control. The odds figure comes from a logistic regression with the same inputs. The comparison of the four counts uses the AUC, the chance that a miss the offense rebounded scores higher than one it lost, each game scored by a model fitted on the other nine (leave-one-game-out).</>,
    ],
    tradeoff: [
      <><b>What counts as a transition.</b> After a defender catches our miss, the rival starts its next attack. SkillCorner labels each attack as transition or not, depending on whether it is played before our defense is set. We count the points the rival scores in those transition attacks, free throws included.</>,
      <><b>Who is "back".</b> An attacker who, at the moment the ball hits the rim, is already past the three-point line on the way to defense.</>,
      <><b>What an offensive rebound is worth ({value ? value.value_points.toFixed(2) : "1.12"} points).</b> Winning the rebound gives us another possession, and we measure what it scores. Either way the rival gets the ball afterwards, so we also take off the difference in what the rival scores next. The result is the real swing between winning and losing a rebound.{value ? ` Range: ${value.value_ci[0].toFixed(2)} to ${value.value_ci[1].toFixed(2)}.` : ""}</>,
      <><b>Why one more crasher pays.</b> A crasher is an attacker within 4m of the rim when the ball hits it. Sending one more player raises the chance of winning the rebound, but if we lose it the rival's break gets a bit more dangerous. We add both effects up per 100 misses, and check the result against the points actually scored and conceded after every miss.</>,
      <><b>How sure we are.</b> The ranges above are computed as in the headline: the ten games are redrawn at random 2,000 times and the range is where 95% of the results fall. The full explanation is in the Details next to the headline.</>,
      <><b>Statistics used.</b> Points by attackers back are averages of what happened. The effect of each extra player back, holding the number of crashers fixed, comes from a linear regression of the rival's transition points on crashers and attackers back. The check that one more crasher pays regresses our points minus the rival's next possession on the number of crashers.</>,
    ],
  };
  const activeBlocks = active ? active.blocks.map((id) => details[id]).filter((block): block is { title: string; body: ReactNode } => !!block) : [];
  const insideNone = inside?.rates[0];
  const insideMany = inside?.rates.at(-1);
  const points = (amount: number, sign: "+" | "−") => `${sign}${amount.toFixed(2)}`;

  return <div className="evidence-page" role="tabpanel" aria-label="Why the offensive rebound matters">
    <header className="evidence-header">
      {headline ? <div className="headline-copy">
        <h1>Win <em>+{headline.extra_offensive_rebounds_per_game.toFixed(0)} offensive rebounds</em> and <em>+{headline.extra_points_per_game.toFixed(1)} points</em> a game.
          <button type="button" className="kpi-details headline-details" aria-expanded={headlineOpen} aria-controls="headline-explainer" onClick={() => setHeadlineOpen((value) => !value)}>Details</button>
        </h1>
        {headlineOpen && <div id="headline-explainer" className="headline-explainer" role="note">
          <p><b>Today</b>, where the ball usually comes down, the defense has {headline.hot_defenders_mean.toFixed(1)} players and the attack {headline.hot_attackers_mean.toFixed(1)}. The offense gets back {percent(headline.offensive_rebound_rate_now)} of its misses: {headline.offensive_rebounds_now_per_game.toFixed(1)} offensive rebounds a game.</p>
          <p><b>Matching the defense's bodies there, with at least one player going back to defense</b>, the offense would get back {percent(headline.offensive_rebound_rate_target)}: about {headline.extra_offensive_rebounds_per_game.toFixed(0)} more offensive rebounds a game.</p>
          <p><b>Each offensive rebound is worth {headline.value_points.toFixed(2)} points</b>, so that is {headline.extra_points_per_game.toFixed(1)} more points a game{frequency ? `, close to the ${frequency.median_margin.toFixed(1)} points that usually separate winner and loser` : ""}.</p>
          <Method items={[
            <><b>Who counts.</b> The attackers and defenders inside the hot zone when the ball hits the rim. The hot zone is the area where 75% of the rebounds of that type of shot, taken from the same side of the court, land in the other games. A player counts as "back" if, at that moment, they are already past the three-point line on the way to defense.</>,
            <><b>How the {percent(headline.offensive_rebound_rate_target)} is estimated.</b> We fit a logistic regression, the standard model when the outcome is yes or no (rebound won or lost), on the {report.scope.missed_field_goals} misses. It learns how the chance of an offensive rebound changes with three things: attackers minus defenders in the hot zone, attackers back, and the type of shot. Then we replay every miss through the model changing only the first two: as many attackers as defenders in the hot zone, and one player back. Everything else stays as it happened, including the type of shot. The average of those {report.scope.missed_field_goals} answers is the {percent(headline.offensive_rebound_rate_target)}.</>,
            <><b>From percentages to rebounds and points.</b> The difference between today's {percent(headline.offensive_rebound_rate_now)} and that {percent(headline.offensive_rebound_rate_target)}, applied to the {headline.misses_per_team_game.toFixed(1)} misses a team has per game, gives +{headline.extra_offensive_rebounds_per_game.toFixed(1)} offensive rebounds. Each one is worth {headline.value_points.toFixed(2)} points, which gives +{headline.extra_points_per_game.toFixed(1)}.</>,
            <><b>How sure we are (a bootstrap).</b> Ten games is a small sample: with ten other games the numbers would come out somewhat different. To measure how much, we build a new set of ten games by drawing at random from ours, with repetition, so some games appear twice and others not at all, and we recompute everything from scratch. We repeat this 2,000 times. Each draw is a plausible "other season", and the spread of the 2,000 results shows how much the answer depends on which games we happened to have. The range is where the middle 95% of them fall: here, between +{headline.extra_offensive_rebounds_ci[0].toFixed(1)} and +{headline.extra_offensive_rebounds_ci[1].toFixed(1)} offensive rebounds a game. We draw whole games, not single plays, because plays from the same game share rival, referees and rhythm; treating them as independent would make the range look narrower than it really is.</>,
            <><b>What it is not.</b> It is an estimate from these ten games, not an experiment: nobody told the teams how many players to send. If teams matched the defense mostly when the play already helped them, for example a shot that left time to get there, the real gain is smaller. If they sent more players when the rebound looked hard, for example against strong rebounders, it is bigger. The model accounts for the type of shot, but not for things like the score or who is on court.</>,
          ]} />
        </div>}
      </div> : <div><span className="eyebrow">The case, before any model</span><h1>One chance in three ends in a rebound. It is won <em>before</em> the bounce.</h1></div>}
      <button type="button" className="primary-button" onClick={onOpenLab}>Open the decision lab →</button>
    </header>

    <section className="kpi-grid idea-grid" aria-label="Key findings">
      {potential && perGame && <Idea kicker="1 · The opportunity" onDetails={() => setOpen("opportunity")}
        takeaway={`${perGame.lost_uncontested.toFixed(0)} rebounds a game given away. Fighting them wins ${potential.recoverable_per_team_game.toFixed(0)} more.`}
        stats={[
          { value: `+${Math.round(100 * potential.recoverable_per_team_game / perGame.won)}%`, label: "more offensive rebounds if the unchallenged ones were fought", series: "attack", aside: `(${perGame.won.toFixed(1)} → ${(perGame.won + potential.recoverable_per_team_game).toFixed(1)} a game)` },
        ]}
        foot={<>{potential.misses_per_team_game.toFixed(0)} misses per game and team.<br />Unchallenged = no attacker within {potential.radius_m.toFixed(0)}m.</>}>
        {transfer}
      </Idea>}

      {hotNet && <Idea kicker="2 · How it is won" onDetails={() => setOpen("how")}
        takeaway="Match the defense where the ball comes down."
        stats={[
          { value: `×${hotNet.risk_ratio.toFixed(1)}`, label: "chance of an offensive rebound per extra attacker over the defense in the hot zone", series: "attack" },
        ]}
        foot={<>Hot zone = where {percent(zoneOptions!.hot_zone_share)} of rebounds of that shot type and side land.</>}>
        <Columns mini label="Offensive-rebound rate by attackers minus defenders in the hot zone" max={rateMax}
          bars={hotNet.rates.map((row, index) => ({ label: NET_LABELS[index] ?? row.label, value: row.rate, display: percent(row.rate), note: shots(row.shots), series: "attack", tip: `Attackers minus defenders in the hot zone ${row.label}: ${percent(row.rate, 1)} over ${row.shots} misses` }))} />
      </Idea>}
      {value && quick && nobodyBack && oneBack && twoBack && <Idea kicker="3 · The risk" onDetails={() => setOpen("tradeoff")}
        takeaway={<>Worth chasing.<br />Keep one back against the break.</>}
        stats={[
          { value: `−${Math.round(100 * (1 - oneBack.quick_points / nobodyBack.quick_points))}%`, label: "transition points conceded with one back vs none", series: "defence" },
        ]}
        foot={<>Cost = rival points in chances tagged as transition.<br />Back = past the three-point line when the ball hits the rim.</>}>
        <Rows mini label="Points won or conceded per rebound" max={axisMax([value.value_points, nobodyBack.quick_points], 0.5)} bars={[
          { label: "Offensive rebound won", value: value.value_points, display: points(value.value_points, "+"), series: "attack", tip: "Net points of winning an offensive rebound, after the rival's next possession" },
          { label: "Rival rebound, 0 back", value: nobodyBack.quick_points, display: points(nobodyBack.quick_points, "−"), series: "defence", tip: `${nobodyBack.shots} defensive rebounds with no attacker back` },
          { label: "Rival rebound, 1 back", value: oneBack.quick_points, display: points(oneBack.quick_points, "−"), series: "defence", tip: `${oneBack.shots} defensive rebounds with one attacker back` },
          { label: "Rival rebound, 2+ back", value: twoBack.quick_points, display: points(twoBack.quick_points, "−"), series: "defence", tip: `${twoBack.shots} defensive rebounds with two or more attackers back` },
        ]} />
      </Idea>}
    </section>


    <p className="evidence-scope">Observed in {report.scope.games} Liga Endesa ACB 2025/26 games (SkillCorner Open Data), {report.scope.missed_field_goals} missed shots. Associations; the headline is a controlled estimate, not an experiment. Open <b>Details</b> on any card for the full evidence and intervals.</p>

    {active && open && <DetailsDialog title={active.title} onClose={closeDetails}>{activeBlocks.map((block) => <div key={block.title} className="details-section">{block.body}</div>)}<div className="details-section details-method"><Method items={methods[open]} /></div></DetailsDialog>}
  </div>;
}
