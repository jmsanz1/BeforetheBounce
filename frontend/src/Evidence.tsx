import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import DetailsDialog from "./DetailsDialog";
import { axisMax, barShare, findingById, percent, roundedParts } from "./evidenceMath";
import type {
  FatigueScoreFinding,
  SafetyDepthFinding,
  ByQuarterFinding, CrashCostFinding, CrashSplitsFinding, FlightFinding, FrequencyFinding, InsideFinding, InsightsReport,
  LengthFinding, MatchOneBackFinding, PotentialFinding, QuickStrikeFinding, SecondChanceFinding, TeamsFinding,
  UncontestedFinding, ValueFinding, WeakSideFinding, ZoneOptionsFinding,
} from "./types";

type Series = "attack" | "attack-soft" | "defence" | "defence-soft" | "neutral" | "muted";
interface Bar { label: string; value: number; display: string; note?: string; tip: string; series?: Series; inner?: string }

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
      <span className="evidence-column-track"><span className={`evidence-fill is-${bar.series ?? "neutral"}`} style={{ height: `${100 * barShare(bar.value, max)}%` }}>{bar.inner && <b className="evidence-fill-inner">{bar.inner}</b>}</span></span>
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
  // Shown numbers are rounded so that each bar's parts add up to its total.
  const [defContested, defUncontested] = roundedParts([defensive.contested, defensive.uncontested]);
  const [offContested, offUncontested] = roundedParts([offensive.contested, offensive.uncontested]);
  // A number is printed inside a segment only when it fits.
  // A segment too narrow for its number carries it just below the bar.
  const segment = (value: number, className: string, tip: string, shown = value) => <span className={className} style={{ width: `${pct(value)}%` }} title={tip}>{pct(value) >= 9 ? shown.toFixed(1) : <i className="transfer-below">{shown.toFixed(1)}</i>}</span>;
  // Totals today, struck through, beside what they would be if the
  // unchallenged rebounds were fought at the contested rate.
  const moved = Math.round(10 * recoverable) / 10;
  const total = (now: number, next: number) => moved > 0
    ? <><s>{now.toFixed(1)}</s> {next.toFixed(1)}</>
    : now.toFixed(1);
  return <div className="transfer" role="img" aria-label={label}>
    <span className="transfer-label" style={{ gridRow: 1 }}>Defense</span>
    <div className="transfer-track" style={{ gridRow: 1 }}>
      {segment(defensive.contested, "evidence-fill is-defence", `${defContested.toFixed(1)} defensive rebounds taken with an attacker within ${radius}`, defContested)}
      {segment(kept, "evidence-fill is-defence-soft", `${defUncontested.toFixed(1)} defensive rebounds taken with no attacker within ${radius}`, defUncontested)}
      <span className="transfer-stolen" style={{ width: `${pct(recoverable)}%` }} title={`${winRate} of the ${defensive.uncontested.toFixed(1)} unchallenged defensive rebounds: what fighting them would win`} />
    </div>
    <b className="transfer-total" style={{ gridRow: 1 }}>{total(defContested + defUncontested, defContested + defUncontested - moved)}</b>
    <div className="transfer-link-wrap">
      <svg className="transfer-link" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`${stolenStart},0 ${stolenEnd},0 ${projectedEnd},100 ${offensiveEnd},100`} />
        <line x1={stolenStart} y1="0" x2={offensiveEnd} y2="100" vectorEffect="non-scaling-stroke" />
        <line x1={stolenEnd} y1="0" x2={projectedEnd} y2="100" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
    <span className="transfer-label" style={{ gridRow: 3 }}>Offense</span>
    <div className="transfer-track" style={{ gridRow: 3 }}>
      {segment(offensive.contested, "evidence-fill is-attack", `${offContested.toFixed(1)} offensive rebounds won with a defender within ${radius}`, offContested)}
      {segment(offensive.uncontested, "evidence-fill is-attack-soft", `${offUncontested.toFixed(1)} offensive rebounds won with no defender within ${radius}`, offUncontested)}
      <span className="transfer-projected" style={{ width: `${pct(recoverable)}%` }} title={`+${recoverable.toFixed(1)} if the unchallenged defensive rebounds were fought and won at the contested rate (${winRate})`} />
      <b className="transfer-projected-label">+{moved.toFixed(1)}</b>
    </div>
    <b className="transfer-total" style={{ gridRow: 3 }}>{total(offContested + offUncontested, offContested + offUncontested + moved)}</b>
    <ul className="kpi-split-legend transfer-legend">
      <li><i className="evidence-swatch is-defence" aria-hidden="true" /><i className="evidence-swatch is-attack" aria-hidden="true" />contested</li>
      <li><i className="evidence-swatch is-defence-soft" aria-hidden="true" /><i className="evidence-swatch is-attack-soft" aria-hidden="true" />unchallenged</li>
      <li><i className="evidence-swatch is-projected" aria-hidden="true" />could be offensive</li>
    </ul>
  </div>;
}


type SectionId = "stake" | "how" | "price" | "fatigue";

/** Scrolls to an element without touching the URL hash, which the app uses for routing. */
function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

interface Stat { value: string; label: string; sub?: string }

/** One step of the argument: the coaching rule, one chart and the two numbers that carry it. */
function ArgumentCard({ index, kicker, stats, rule, series, chartTitle, chart, onOpen }: {
  index: number; kicker: string; stats: Stat[]; rule: string; series: Series; chartTitle: string; chart: ReactNode; onOpen: () => void;
}) {
  return <article className={`argument-card is-${series}`}>
    {kicker && <span className="kpi-kicker">{kicker}</span>}
    <h2>{rule}</h2>
    <figure className="argument-chart"><figcaption>{chartTitle}</figcaption>{chart}</figure>
    <dl className="argument-stats">{stats.map((stat) => <div key={stat.label}>{stat.value && <dt>{stat.value}</dt>}<dd>{stat.label}{stat.sub && <span className="argument-stat-sub">{stat.sub}</span>}</dd></div>)}</dl>
    <button type="button" className="argument-link" aria-haspopup="dialog" onClick={onOpen}>See the evidence →</button>
  </article>;
}

/**
 * The evidence behind one card, shown in a dialog with the same layout as the
 * opportunity: a lead sentence, the key points in one row, the chart below.
 */
function EvidenceSection({ id, kicker, title, define, lead, facts, figureTitle, figure, caption, side }: {
  id: SectionId; index: number; kicker: string; title: string; define: ReactNode; lead?: ReactNode; facts: ReactNode[];
  figureTitle: string; figure: ReactNode; caption?: ReactNode;
  side?: { title: string; figure: ReactNode; caption?: ReactNode };
}) {
  const points = facts.filter(Boolean);
  return <div id={`evidence-${id}`} className="stake-detail">
    <header className="stake-head">
      <span className="eyebrow">{kicker}</span>
      <h2>{title}</h2>
      <p className="stake-define">{define}</p>
    </header>
    {lead && <p className="stake-key">{lead}</p>}
    <section className="stake-block stake-split is-text">
      <ul className="details-facts" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>{points.map((fact, item) => <li key={item}>{fact}</li>)}</ul>
    </section>
    <div className={`stake-figures ${side ? "has-side" : ""}`} style={side ? { gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` } : undefined}>
      <figure className="evidence-section-figure stake-figure" style={side ? { gridColumn: `span ${Math.max(1, points.length - 1)}` } : undefined}>
        <figcaption>{figureTitle}</figcaption>
        {figure}
        {caption && <p className="evidence-caption">{caption}</p>}
      </figure>
      {side && <figure className="evidence-section-figure stake-figure is-side">
        <figcaption>{side.title}</figcaption>
        {side.figure}
        {side.caption && <p className="evidence-caption">{side.caption}</p>}
      </figure>}
    </div>
  </div>;
}

/** One dot per team and game: crashers per miss against offensive-rebound rate, with the least-squares line. */
function TeamScatter({ rows, r }: { r: number; rows: Array<{ team: string; opponent?: string; game_id?: number; crashers: number; offensive_rebound_rate: number; shots: number }> }) {
  const width = 520, height = 200, left = 40, right = 12, top = 10, bottom = 20;
  const xs = rows.map((row) => row.crashers), ys = rows.map((row) => row.offensive_rebound_rate);
  const x0 = Math.floor(Math.min(...xs) * 10) / 10 - 0.05, x1 = Math.ceil(Math.max(...xs) * 10) / 10 + 0.05;
  const y0 = 0.1, y1 = Math.ceil(Math.max(...ys) * 10) / 10;
  const px = (x: number) => left + (x - x0) / (x1 - x0) * (width - left - right);
  const py = (y: number) => top + (1 - (y - y0) / (y1 - y0)) * (height - top - bottom);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const slope = xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) / xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  const line = (x: number) => my + slope * (x - mx);
  const xTicks: number[] = []; for (let x = Math.ceil(x0 * 4) / 4; x <= x1; x += 0.25) xTicks.push(x);
  const yTicks: number[] = []; for (let y = y0; y <= y1 + 1e-9; y += 0.1) yTicks.push(y);
  return <svg className="team-scatter" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Crashers per miss against offensive-rebound rate, one dot per team">
    {yTicks.map((y) => <g key={y}><line x1={left} x2={width - right} y1={py(y)} y2={py(y)} className="grid" /><text x={left - 6} y={py(y) + 3} textAnchor="end">{Math.round(100 * y)}%</text></g>)}
    {xTicks.map((x) => <text key={x} x={px(x)} y={height - bottom + 14} textAnchor="middle">{x.toFixed(2).replace(/0$/, "")}</text>)}
    <line x1={px(x0)} y1={py(line(x0))} x2={px(x1)} y2={py(line(x1))} className="trend" />
    <text x={width - right - 4} y={py(0.4) + 14} textAnchor="end" className="r-value"><tspan fontStyle="italic">r</tspan> = {r.toFixed(2)}</text>
    {rows.map((row) => <circle key={`${row.team}-${row.game_id ?? ""}`} cx={px(row.crashers)} cy={py(row.offensive_rebound_rate)} r={4.5}><title>{`${row.team}${row.opponent ? ` (vs ${row.opponent})` : ""}: ${row.crashers.toFixed(2)} crashers, ${percent(row.offensive_rebound_rate)} OR rate, ${row.shots} misses`}</title></circle>)}
  </svg>;
}

/** Crasher groups shown as plain counts: "0-1" reads as 1 and "3+" as 3 (the caption says so). */
const crasherCount = (label: string) => label === "0-1" ? "1" : label === "3+" ? "3" : label;

/** Net points per 100 misses by crashers, with one player back against nobody back. */
function CoverColumns({ rows, width = 900 }: { width?: number; rows: Array<{ label: string; covered: { net: number; shots: number }; open: { net: number; shots: number } }> }) {
  const height = 170, left = 40, right = 8, top = 22, bottom = 26;
  const values = rows.flatMap((row) => [row.covered.net, row.open.net]);
  const max = Math.max(10, Math.ceil(Math.max(...values) / 10) * 10), min = Math.min(0, Math.floor(Math.min(...values) / 10) * 10);
  const py = (v: number) => top + (max - v) / (max - min) * (height - top - bottom);
  const groupWidth = (width - left - right) / rows.length;
  const bar = Math.min(64, groupWidth / 4);
  const ticks: number[] = []; for (let v = min; v <= max; v += 10) ticks.push(v);
  const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v)}`;
  return <>
    <ul className="evidence-legend split-legend"><li><i className="evidence-swatch paired-swatch-a" aria-hidden="true" />1 or more back</li><li><i className="evidence-swatch cover-swatch-open" aria-hidden="true" />nobody back</li></ul>
    <svg className="team-scatter crash-steps" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Net points per 100 misses by crashers, with and without a player back">
      {ticks.map((v) => <g key={v}><line x1={left} x2={width - right} y1={py(v)} y2={py(v)} className={v === 0 ? "zero" : "grid"} /><text x={left - 6} y={py(v) + 3} textAnchor="end">{signed(v)}</text></g>)}
      {rows.map((row, index) => {
        const center = left + groupWidth * (index + 0.5);
        return <g key={row.label}>
          {([["covered", row.covered, center - bar - 4], ["open", row.open, center + 4]] as const).map(([kind, cell, x]) => <g key={kind}>
            <title>{`${row.label}, ${kind === "covered" ? "1 or more back" : "nobody back"}: net ${signed(cell.net)} points per 100 misses (${cell.shots} misses)`}</title>
            <rect x={x} width={bar} y={py(Math.max(0, cell.net))} height={Math.max(1.5, Math.abs(py(cell.net) - py(0)))} rx={3} className={`cover-${kind}`} />
            <text x={x + bar / 2} y={cell.net >= 0 ? py(cell.net) - 5 : py(cell.net) + 13} textAnchor="middle" className="step-value">{signed(cell.net)}</text>
          </g>)}
          <text x={center} y={height - 6} textAnchor="middle" className="step-label">{row.label}</text>
        </g>;
      })}
    </svg>
  </>;
}

interface SplitColumn { label: string; given: number; shots: number }

/** For each set of rebounds, the share fought for and the share given away, side by side. */
function SplitColumns({ columns, label }: { columns: SplitColumn[]; label: string }) {
  return <div className="split-columns" role="img" aria-label={label} style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
    {columns.map((column) => <div key={column.label} className="split-column" title={`${column.label}: ${percent(1 - column.given, 1)} fought for, ${percent(column.given, 1)} given away, n=${column.shots}`}>
      <span className="split-pair">
        {([["fought", 1 - column.given], ["given", column.given]] as const).map(([kind, share], index) => <span key={kind} className={`split-bar is-${kind}`}>
          <i>{roundedParts([100 * (1 - column.given), 100 * column.given], 0)[index]}%</i>
          <span style={{ height: `${100 * share}%` }} />
        </span>)}
      </span>
      <span className="evidence-column-label">{column.label}</span>
      <span className="evidence-column-note">n={column.shots}</span>
    </div>)}
  </div>;
}

function SplitLegend() {
  return <ul className="evidence-legend split-legend"><li><i className="evidence-swatch split-swatch-fought" aria-hidden="true" />fought</li><li><i className="evidence-swatch split-swatch-given" aria-hidden="true" />given away</li></ul>;
}

/**
 * The final margin of every game as a dot, against the modeled extra points
 * from offensive rebounds. Only the extra points can move a margin: the
 * offensive-rebound points both teams already score are inside it.
 */
type StripGame = FrequencyFinding["games"][number];

/**
 * One column per game, its height the final margin, sorted from the closest.
 * The horizontal line is the modeled offensive-rebound gain per game; columns
 * under it (games decided by less) are highlighted.
 */
function GamesStrip({ games, extra, range }: { games: StripGame[]; extra: number; range?: [number, number] }) {
  const width = 680; const left = 64; const right = 8; const top = 16; const plot = 88; const bottom = 30;
  const max = Math.max(25, Math.ceil(Math.max(...games.map((game) => game.margin)) / 5) * 5);
  const sorted = [...games].sort((a, b) => a.margin - b.margin);
  const slot = (width - left - right) / sorted.length; const bar = Math.min(40, slot * 0.62);
  const axis = top + plot;
  const y = (value: number) => axis - plot * value / max;
  const closer = sorted.filter((game) => game.margin < extra).length;
  return <svg className="games-strip is-columns" viewBox={`0 0 ${width} ${axis + bottom}`} role="img" aria-label={`Final margin of each of ${games.length} games. ${closer} were decided by fewer than the ${extra.toFixed(1)} points.`}>
    {range && <rect className="games-strip-range" x={left} y={y(range[1])} width={width - left - right} height={y(range[0]) - y(range[1])} />}
    <line className="games-strip-line" x1={left} x2={width - right} y1={y(extra)} y2={y(extra)} />
    {sorted.map((game, index) => {
      const flipped = game.margin < extra;
      const cx = left + slot * (index + 0.5);
      return <g key={game.game_id} className={`games-strip-game ${flipped ? "is-flipped" : ""}`} tabIndex={0}>
        <title>{gameSummary(game)}</title>
        <rect x={cx - bar / 2} y={y(game.margin)} width={bar} height={axis - y(game.margin)} rx={3} />
        <text className="games-strip-margin" x={cx} y={y(game.margin) - 6} textAnchor="middle">{game.margin}</text>
        <text className="games-strip-score" x={cx} y={axis + 15} textAnchor="middle">{game.home_points ?? game.winner_points}–{game.away_points ?? game.loser_points}</text>
      </g>;
    })}
    <line className="games-strip-axis" x1={left} x2={width - right} y1={axis} y2={axis} />
    <text className="games-strip-line-label" x={left - 8} y={y(extra) - 3} textAnchor="end"><tspan className="is-value">+{extra.toFixed(1)}</tspan><tspan x={left - 8} dy={12}>pts a game</tspan></text>
    <text className="games-strip-axis-label" x={left} y={axis + 30}>Final margin of each game</text>
  </svg>;
}

function gameSummary(game: StripGame) {
  return game.home ? `${game.home} vs ${game.away}` : game.winner ? `${game.winner} vs ${game.loser}` : `${game.winner_points}–${game.loser_points}`;
}

/**
 * Why it matters. `methodRequest` increases each time the header's Data &
 * method button is pressed, which opens the method panel; with `methodOnly`
 * only that panel is rendered, so the button works on every screen.
 */
export default function Evidence({ report, methodRequest, methodOnly = false }: { report: InsightsReport; methodRequest: number; methodOnly?: boolean }) {
  const [open, setOpen] = useState<SectionId | null>(null);
  // false when closed; otherwise the method section to show first, or "top".
  const [methodOpen, setMethodOpen] = useState<string | false>(false);
  const closeEvidence = useCallback(() => setOpen(null), []);
  const closeMethod = useCallback(() => setMethodOpen(false), []);
  // Only presses after this screen opened count, not ones from an earlier visit.
  const seenRequest = useRef(methodRequest);
  useEffect(() => {
    if (methodRequest !== seenRequest.current) { seenRequest.current = methodRequest; setMethodOpen("top"); }
  }, [methodRequest]);
  useEffect(() => {
    if (methodOpen && methodOpen !== "top") requestAnimationFrame(() => document.getElementById(`method-${methodOpen}`)?.scrollIntoView({ block: "start" }));
  }, [methodOpen]);
  const importance = <T,>(id: string) => findingById(report.importance, id) as unknown as T | undefined;
  const finding = <T,>(id: string) => findingById(report.findings, id) as unknown as T | undefined;
  const frequency = importance<FrequencyFinding>("frequency");
  const second = importance<SecondChanceFinding>("second_chance");
  const potential = importance<PotentialFinding>("potential");
  const zoneOptions = importance<ZoneOptionsFinding>("zone_options");
  const quick = importance<QuickStrikeFinding>("quick_strike");
  const free = importance<UncontestedFinding>("uncontested");
  const crashSplits = importance<CrashSplitsFinding>("crash_splits");
  const headline = importance<MatchOneBackFinding>("match_one_back");
  const quarters = importance<ByQuarterFinding>("by_quarter");
  const fatigue = importance<FatigueScoreFinding>("fatigue_score");
  const safety = importance<SafetyDepthFinding>("safety_depth");
  const value = finding<ValueFinding>("value");
  const flight = finding<FlightFinding>("flight");
  const crashCost = finding<CrashCostFinding>("crash_cost");
  const weakSide = finding<WeakSideFinding>("weak_side");
  const length = finding<LengthFinding>("length");
  const teams = finding<TeamsFinding>("teams");

  const hotNet = zoneOptions?.measures.find((measure) => measure.id === "hot_net");
  const times = (ratio: number) => `×${ratio.toFixed(1)}`;
  const range = ([low, high]: [number, number], digits = 1) => `${low.toFixed(digits)}–${high.toFixed(digits)}`;
  const nobodyBack = quick?.by_attackers_back[0];
  const oneBack = quick?.by_attackers_back[1];
  const twoBack = quick?.by_attackers_back.at(-1);
  const firstQuarter = quarters?.rows[0];
  const lastQuarter = quarters?.rows.at(-1);
  const radius = potential ? `${potential.radius_m.toFixed(0)}m` : "2m";
  const exceeded = frequency?.games_second_chance_points_exceed_margin;

  // Share of the defense's rebounds with no attacker near, beyond 3m and closer in.
  const freeShare = (long: boolean) => free ? (() => {
    const rows = free.by_rebound_length.filter((row) => (row.label.startsWith("3") || row.label.startsWith("over")) === long);
    const total = rows.reduce((sum, row) => sum + row.shots, 0);
    return total ? rows.reduce((sum, row) => sum + row.share * row.shots, 0) / total : null;
  })() : null;
  const longFree = freeShare(true);
  const shortFree = freeShare(false);

  // What one more crasher buys, with the extra rebounds and the extra
  // transition risk both priced. Change in expected points per miss =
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
    return { gain, cost, net: gain - cost };
  })();

  // Net points per 100 misses for each crasher level, with and without a player back:
  //   offensive-rebound rate x value of the rebound - defensive-rebound rate x rival transition points.
  const coverRows = crashSplits?.by_cover && value ? (["0-1", "2", "3+"] as const).map((level) => {
    const cell = (back: "0" | "1+") => {
      const row = crashSplits.by_cover?.find((item) => item.crashers === level && item.back === back);
      if (!row || row.transition_points === null) return null;
      const rate = row.offensive_rebound_rate;
      return { net: Math.round(100 * (rate * value.value_points - (1 - rate) * row.transition_points)), shots: row.shots };
    };
    const covered = cell("1+"), open = cell("0");
    return covered && open ? { label: `${crasherCount(level)} crasher${level === "0-1" ? "" : "s"}`, covered, open } : null;
  }).filter((row): row is { label: string; covered: { net: number; shots: number }; open: { net: number; shots: number } } => !!row) : [];

  const byContest = potential?.by_contest_per_team_game;
  const transfer = byContest && potential ? <Transfer
    offensive={{ contested: byContest.offensive_contested, uncontested: byContest.offensive_uncontested }}
    defensive={{ contested: byContest.defensive_contested, uncontested: byContest.defensive_uncontested }}
    recoverable={potential.recoverable_per_team_game}
    radius={radius}
    winRate={percent(potential.contested_win_rate)}
    label="Offensive and defensive rebounds of a team's misses per game, contested or unchallenged, with the unchallenged defensive ones projected onto possible offensive rebounds"
  /> : null;



  // The hot-zone chart marks where the attack is on average now (-1) and the
  // target (even); the other balances are muted.
  const hotZoneRole = (label: string) => label === "-1" ? "avg" : label === "0" ? "target" : null;
  const hotZoneChart = (card: boolean) => hotNet ? <Columns label="Offensive-rebound rate by attackers minus defenders in the hot zone, with the average now and the target marked" max={axisMax(hotNet.rates.map((row) => row.rate), 0.1)}
    bars={hotNet.rates.map((row, index) => {
      const role = hotZoneRole(row.label);
      return { label: NET_LABELS[index] ?? row.label, value: row.rate, display: percent(row.rate),
        note: card ? (role ?? " ") : `${role ? `${role} · ` : ""}n=${row.shots}`,
        series: role === "target" ? "attack" : role === "avg" ? "neutral" : "muted",
        tip: `Attackers minus defenders in the hot zone ${row.label}: ${percent(row.rate, 1)} over ${row.shots} misses` };
    })} /> : null;

  const backChart = nobodyBack && oneBack && twoBack ? <Rows label="Rival transition points per defensive rebound, by attackers back" max={axisMax([nobodyBack.quick_points], 0.2)} bars={[
    { label: "Nobody back", value: nobodyBack.quick_points, display: nobodyBack.quick_points.toFixed(2), series: "defence", tip: `${nobodyBack.shots} defensive rebounds with no attacker back` },
    { label: "One back", value: oneBack.quick_points, display: oneBack.quick_points.toFixed(2), series: "defence", tip: `${oneBack.shots} defensive rebounds with one attacker back` },
    { label: "Two or more back", value: twoBack.quick_points, display: twoBack.quick_points.toFixed(2), series: "defence", tip: `${twoBack.shots} defensive rebounds with two or more attackers back` },
  ]} /> : null;

  // The observed rate when the attack is level in the hot zone, as in the chart.
  const hotEven = hotNet?.rates.find((row) => row.label === "0");
  // Share of the defense's rebounds an attacker fights for, by where the rebound is caught.
  const contestZones = free ? (() => {
    const zone = (label: string, rows: typeof free.by_rebound_length) => {
      const shots = rows.reduce((sum, row) => sum + row.shots, 0);
      const given = shots ? rows.reduce((sum, row) => sum + row.share * row.shots, 0) / shots : 0;
      return { label, given, shots };
    };
    const rows = free.by_rebound_length;
    return [
      zone("Under 1.5m", rows.filter((row) => row.label.startsWith("under"))),
      zone("1.5–3m", rows.filter((row) => row.label.startsWith("1.5"))),
      zone("Beyond 3m", rows.filter((row) => row.label.startsWith("3") || row.label.startsWith("over"))),
    ];
  })() : [];
  const givenAwayChart = contestZones.length ? <SplitColumns label="Defensive rebounds fought for and given away, by distance from the rim where the ball is caught" columns={contestZones} /> : null;

  // Share of the defense's rebounds an attacker fights for, by shot type, short and long.
  const byShot = (["close", "mid", "three"] as const).map((name) => {
    const rows = free?.by_shot_class_and_length?.filter((row) => row.shot_class === name) ?? [];
    return { name: SHOT_NAMES[name], short: rows.find((row) => row.length === "short"), long: rows.find((row) => row.length === "long") };
  }).filter((row) => row.short && row.long);
  // The same rebounds by the shot that was missed, short and long together.
  const byShotTotal = (["close", "mid", "three"] as const).map((name) => {
    const row = free?.by_shot_class?.find((item) => item.label === name);
    return row ? { label: SHOT_NAMES[name] as string, given: row.share, shots: row.shots } : null;
  }).filter((row): row is SplitColumn => !!row);
  const byShotChart = byShotTotal.length ? <SplitColumns label="Defensive rebounds fought for and given away, by the shot that was missed" columns={byShotTotal} /> : null;
  // Offensive-rebound rate by quarter, with the attackers in the hot zone under each bar.
  const quarterChart = quarters ? <Columns label="Offensive-rebound rate by quarter" max={axisMax(quarters.rows.map((row) => row.offensive_rebound_rate), 0.1)}
    bars={quarters.rows.map((row, index) => ({ label: row.label, value: row.offensive_rebound_rate, display: percent(row.offensive_rebound_rate),
      note: `n=${row.shots}`, inner: row.hot_attackers_mean.toFixed(1), series: row.label === "Q4" ? "attack" : "attack-soft",
      tip: `${row.label}: ${percent(row.offensive_rebound_rate, 1)} OR rate over ${row.shots} misses, ${row.hot_attackers_mean.toFixed(2)} attackers in the hot zone` }))} /> : null;
  // Teams that crash most against those that crash least, half and half, misses pooled.
  const crashGroups = teams && teams.table.length >= 4 ? (() => {
    const sorted = [...teams.table].sort((a, b) => a.crashers - b.crashers);
    const size = Math.floor(sorted.length / 2);
    const pool = (rows: typeof sorted) => {
      const shots = rows.reduce((sum, row) => sum + row.shots, 0);
      return { crashers: rows.reduce((sum, row) => sum + row.crashers, 0) / rows.length, rate: rows.reduce((sum, row) => sum + row.offensive_rebound_rate * row.shots, 0) / shots };
    };
    return { size, low: pool(sorted.slice(0, size)), high: pool(sorted.slice(-size)) };
  })() : null;
  const teamScatter = teams ? <TeamScatter rows={teams.table} r={teams.correlation} /> : null;
  // The risk: rival transition points by attackers back, and what each extra crasher buys and costs.
  const backColumns = nobodyBack && oneBack && twoBack ? <Columns label="Rival transition points per defensive rebound, by attackers back" max={axisMax([nobodyBack.quick_points], 0.2)}
    bars={[["Nobody back", nobodyBack], ["1 back", oneBack], ["2+ back", twoBack]].map(([name, row]) => {
      const cell = row as typeof nobodyBack;
      return { label: name as string, value: cell.quick_points, display: cell.quick_points.toFixed(2), note: `n=${cell.shots}`, series: name === "1 back" ? "defence" : "defence-soft", tip: `${name}: ${cell.quick_points.toFixed(2)} rival transition points per DR over ${cell.shots} DR` };
    })} /> : null;
  const safetyNames: Record<string, string> = { "inside the arc": "Inside the arc", "6.75-9m": "6.75–9m", "beyond 9m": "Beyond 9m" };
  const safetyChart = safety?.rows.length ? <Columns label="Rival transition points per defensive rebound, by how deep our deepest attacker is" max={axisMax(safety.rows.map((row) => row.transition_points), 0.2)}
    bars={safety.rows.map((row, index) => ({ label: safetyNames[row.label] ?? row.label, value: row.transition_points, display: row.transition_points.toFixed(2), note: `n=${row.defensive_rebounds}`,
      series: index === safety.rows.length - 1 ? "defence" : "defence-soft", tip: `${safetyNames[row.label] ?? row.label}: ${row.transition_points.toFixed(2)} rival transition points per DR, transition on ${percent(row.transition_rate)} of ${row.defensive_rebounds} DR` }))} /> : null;
  const stintFirst = fatigue?.stint[0], stintLast = fatigue?.stint.at(-1);
  const inside = fatigue?.spots?.find((row) => row.label === "inside"), outside = fatigue?.spots?.find((row) => row.label === "outside");
  const stintChart = fatigue?.stint.length ? <Columns label="Share of attackers crashing, by minutes in a row on court, each player against their own average" max={axisMax(fatigue.stint.map((row) => row.within_player_rate), 0.1)}
    bars={fatigue.stint.map((row) => ({ label: `${row.label.replace("-", "–")} min`, value: row.within_player_rate, display: percent(row.within_player_rate), note: `n=${row.attackers}`, series: "attack-soft",
      tip: `${row.label} minutes in a row: ${percent(row.within_player_rate)} crash against each player's own average (${percent(row.rate)} for everyone pooled), ${row.attackers} attackers, ${row.players} players` }))} /> : null;
  const marginNames: Record<string, string> = { "trail 8+": "Down 8+", "trail 3-7": "Down 3–7", "within 2": "±2", "lead 3-7": "Up 3–7", "lead 8+": "Up 8+" };
  const marginChart = fatigue?.margin.length ? <Columns label="Players crashing per miss, by the score" max={axisMax(fatigue.margin.map((row) => row.crashers), 0.5)}
    bars={fatigue.margin.map((row) => ({ label: marginNames[row.label] ?? row.label, value: row.crashers, display: row.crashers.toFixed(1), inner: percent(row.offensive_rebound_rate), note: `n=${row.shots}`,
      series: row.label === "within 2" ? "attack" : "attack-soft", tip: `${marginNames[row.label] ?? row.label}: ${row.crashers.toFixed(2)} players crashing per miss, ${percent(row.offensive_rebound_rate)} OR rate, ${row.shots} misses` }))} /> : null;
  const close = fatigue?.margin.find((row) => row.label === "within 2");
  const trailing = fatigue?.margin.find((row) => row.label === "trail 8+");
  const transitionCut = nobodyBack && oneBack ? Math.round(100 * (1 - oneBack.quick_points / nobodyBack.quick_points)) : null;
  const headlinePoints = headline ? headline.extra_points_per_game.toFixed(1) : "";

  const methodSections: Array<{ id: string; title: string; items: ReactNode[] }> = [
    { id: "data", title: "Data", items: [
      <><b>Source.</b> SkillCorner tracks every player and the ball in {report.scope.games} games of the Liga Endesa ACB 2025/26 and records each shot and rebound. We use every missed field goal in which all ten players are located on court: {report.scope.missed_field_goals} misses. Missed free throws are left out, because players line up and nobody chooses whether to crash.</>,
      <><b>Only what is known at the shot.</b> The model inputs describe the court at release or when the ball reaches the rim; nothing that happens after the rebound is used to explain it.</>,
    ] },
    { id: "definitions", title: "Definitions", items: [
      <><b>DR, OR.</b> Defensive rebound, offensive rebound.</>,
      <><b>No attacker near.</b> At the moment a defender catches the rebound, no attacker is within {radius} of them. Rebounds nobody catches, usually because the ball goes out of bounds, are left out.</>,
      <><b>Long rebound.</b> Caught 3 meters or more from the rim.{free?.by_shot_class_and_length?.length ? <> Share with no attacker near, short and long: {(["close", "mid", "three"] as const).map((name) => { const rows = (free.by_shot_class_and_length ?? []).filter((row) => row.shot_class === name); const short = rows.find((row) => row.length === "short"); const long = rows.find((row) => row.length === "long"); return short && long ? `${SHOT_NAMES[name].toLowerCase()} ${percent(short.share)} and ${percent(long.share)}` : null; }).filter(Boolean).join("; ")}.</> : null}</>,
      <><b>Hot zone.</b> A miss from the corner and a layup bounce to different places. For each miss we take the rebounds of similar shots (same type: close, mid-range or three; same side of the court) in the other nine games and find the smallest area where {zoneOptions ? percent(zoneOptions.hot_zone_share) : "75%"} of them landed. The game a miss belongs to is never used to draw its own zone.</>,
      <><b>Bodies in the hot zone.</b> Attackers and defenders inside the hot zone when the ball hits the rim.</>,
      <><b>Crasher.</b> An attacker within 4m of the rim when the ball hits it.</>,
      <><b>Back.</b> An attacker already past the three-point line, on the way to defense, when the ball hits the rim.</>,
      <><b>Transition.</b> The rival's next attack after it rebounds our miss, labeled by SkillCorner as transition when it is played before our defense is set. Its points include free throws.</>,
      <><b>Weak side.</b> For shots taken more than 2.5m from the center line, the half of the court opposite the shot. Rebounds caught within {weakSide ? `${(100 * weakSide.central_band_m).toFixed(0)}cm` : "30cm"} of the center line are left out.</>,
    ] },
    ...(headline ? [{ id: "headline", title: `The +${headlinePoints} points`, items: [
      <><b>The model.</b> A logistic regression on the {report.scope.missed_field_goals} misses relates the chance of an offensive rebound to three things: attackers minus defenders in the hot zone, attackers back, and the type of shot.</>,
      <><b>The counterfactual.</b> We replay every miss through the model changing only the first two: as many attackers as defenders in the hot zone, and one player back. Everything else stays as it happened. The average of those answers is the {percent(headline.offensive_rebound_rate_target)}, against {percent(headline.offensive_rebound_rate_now)} today.</>,
      <><b>From rates to points.</b> The difference, applied to the {headline.misses_per_team_game.toFixed(1)} misses a team has per game, gives +{headline.extra_offensive_rebounds_per_game.toFixed(1)} offensive rebounds (range {range(headline.extra_offensive_rebounds_ci)}). Each is worth {headline.value_points.toFixed(2)} points: +{headlinePoints} points.</>,
      headline.extra_offensive_rebounds_with_game_context !== undefined ? <><b>Game context.</b> Adding quarter and score state to the model gives +{headline.extra_offensive_rebounds_with_game_context.toFixed(1)} rebounds, almost the same.</> : null,
    ] }] : []),
    { id: "stake", title: "Opportunity: uncontested rebounds", items: [
      frequency ? <><b>Second-chance points.</b> Points scored on possessions that start with an offensive rebound: {frequency.second_chance_points_per_team_game.toFixed(1)} per team and game, {percent(frequency.second_chance_share_of_points)} of all points (range {percent(frequency.second_chance_share_ci[0])}–{percent(frequency.second_chance_share_ci[1])}). They exceeded the final margin in {exceeded?.[0]} of {exceeded?.[1]} games; the median margin was {frequency.median_margin.toFixed(1)}.</> : null,
      potential ? <><b>"+{potential.recoverable_per_team_game.toFixed(1)} could be offensive".</b> When an attacker does fight for a rebound, the offense wins it {percent(potential.contested_win_rate)} of the time. We apply that rate to the {potential.per_team_game.lost_uncontested.toFixed(1)} rebounds a game nobody fought for (range {range(potential.recoverable_ci)}). It counts only those; the headline also adds bodies where the offense was already fighting, which is why it is larger.</> : null,
      second ? <><b>Quick shots.</b> A shot within {second.putback_window_s.toFixed(0)} s of the offensive rebound.</> : null,
    ] },
    { id: "how", title: "Opportunity: contested rebounds", items: [
      hotNet ? <><b>"{times(hotNet.risk_ratio)} per body".</b> A Poisson regression with a log link relates the chance of an offensive rebound to attackers minus defenders in the hot zone, controlling for shot type. Each extra attacker over the defense multiplies the chance by {hotNet.risk_ratio.toFixed(2)} (range ×{hotNet.risk_ratio_ci[0].toFixed(2)} to ×{hotNet.risk_ratio_ci[1].toFixed(2)}); as odds, {hotNet.odds_ratio.toFixed(2)}.</> : null,
      zoneOptions?.joint ? <><b>"Nearly doubles".</b> With both counts in one model, one more body in the hot zone multiplies the chance by {zoneOptions.joint.hot_net_risk_ratio.toFixed(2)}, and being nearer the rim than your own defender (by at least 35cm, within 3.5m of the rim) by {zoneOptions.joint.inside_risk_ratio.toFixed(2)} on top: {times(zoneOptions.joint.both_risk_ratio)} together (range ×{zoneOptions.joint.both_risk_ratio_ci[0].toFixed(2)} to ×{zoneOptions.joint.both_risk_ratio_ci[1].toFixed(2)}).</> : null,
      zoneOptions ? <><b>Why the hot zone.</b> We tried four ways of counting bodies near the rebound and kept the one that best separates rebounds won from lost, testing each game with a model fitted on the other nine (AUC, where 0.5 is a coin toss): {zoneOptions.measures.map((m) => `${m.title.toLowerCase()} ${m.held_out_auc.toFixed(2)}`).join("; ")}. The zone itself is a kernel density estimate: each past rebound spreads a 0.8m bump over a 0.5m grid.</> : null,
      teams ? <><b>Teams.</b> For each of the {teams.teams} teams, the average number of crashers per miss against its offensive-rebound rate: correlation {teams.correlation.toFixed(2)} (range {range(teams.correlation_ci, 2)}, teams redrawn at random). Each team has only {Math.min(...teams.table.map((row) => row.shots))}–{Math.max(...teams.table.map((row) => row.shots))} misses, so single team rates are noisy.</> : null,
      quarters && quarters.fourth_minus_first !== null ? <><b>Quarters.</b> Overtime is shown apart and has very few misses. The fourth-quarter rate minus the first is {(100 * quarters.fourth_minus_first).toFixed(1)} percentage points (range {(100 * quarters.fourth_minus_first_ci[0]).toFixed(1)} to {(100 * quarters.fourth_minus_first_ci[1]).toFixed(1)}).</> : null,
      flight ? <><b>The flight.</b> The team of the player nearest the spot where the ball is caught wins it {percent(flight.release.nearest_team_wins)} of the time measured at the shot and {percent(flight.rim.nearest_team_wins)} when the ball reaches the rim.</> : null,
    ] },
    { id: "price", title: "The risk", items: [
      value ? <><b>What an offensive rebound is worth ({value.value_points.toFixed(2)} points).</b> Winning the rebound gives us another possession, and we measure what it scores. Either way the rival gets the ball afterwards, so we also subtract the difference in what the rival scores next (range {range(value.value_ci, 2)}).</> : null,
      <><b>Attackers back.</b> Rival transition points per defensive rebound are averages of what happened. The effect of each extra player back, with the number of crashers held fixed, comes from a linear regression of those points on crashers and attackers back.</>,
      coverRows.length ? <><b>Crashing with and without one back.</b> For each number of crashers (1 includes misses with none, 3 includes 4 or more), net points per miss = offensive-rebound rate × {value?.value_points.toFixed(2)} − defensive-rebound rate × the rival's transition points after a defensive rebound. These are averages of what happened, split by whether at least one attacker was back; only {coverRows.reduce((sum, row) => sum + row.open.shots, 0)} misses had nobody back, so that row is a tendency, not a precise figure.</> : null,
      safety?.rows.length ? <><b>How deep the last attacker is.</b> For each DR, the attacker farthest from our rim, measured along the court when the ball reaches it. Beyond 9m against inside the arc: {safety.deep_minus_shallow !== null ? `${safety.deep_minus_shallow.toFixed(2)} rival transition points per DR (range ${range(safety.deep_minus_shallow_ci, 2)})` : ""}.</> : null,
      crashStep ? <><b>A third crasher.</b> From two crashers to three, per 100 misses: +{(100 * crashStep.gain).toFixed(0)} points from more rebounds, −{(100 * crashStep.cost).toFixed(0)} from the rival's extra transition. We check it against a regression of our points minus the rival's next possession on the number of crashers.</> : null,
    ] },
    { id: "checks", title: "Not fatigue, not the score", items: [
      fatigue ? <><b>Minutes in a row.</b> A stint starts when a player appears in a chance after missing the previous one, and counts minutes of play. A crash is any attacker other than the shooter within {fatigue.crash_radius_m.toFixed(0)}m of the rim when the ball reaches it. To compare each player with themselves, we subtract their own crash rate and add back the overall {percent(fatigue.crash_rate)}. Change per extra minute, same player: {fatigue.within_pp_per_minute >= 0 ? "+" : ""}{fatigue.within_pp_per_minute.toFixed(1)} percentage points (range {fatigue.within_pp_per_minute_ci[0].toFixed(1)} to {fatigue.within_pp_per_minute_ci[1].toFixed(1)}).</> : null,
      fatigue ? <><b>The score.</b> The shooting team's lead when the chance started. Change in players crashing per point of margin, closer to farther: {fatigue.crashers_per_point_of_margin >= 0 ? "+" : ""}{fatigue.crashers_per_point_of_margin.toFixed(3)} (range {range(fatigue.crashers_per_point_of_margin_ci, 3)}). Few misses fall in each band, so these are tendencies.</> : null,
    ] },
    { id: "uncertainty", title: "How sure we are", items: [
      <><b>The ranges are a game bootstrap.</b> Ten games is a small sample. We build a new set of ten by drawing games at random from ours, with repetition, and recompute everything from scratch, 2,000 times. Each range is where the middle 95% of those results fall. We draw whole games, not single plays, because plays from the same game share rival, referees and rhythm.</>,
    ] },
    { id: "limits", title: "Limits", items: [
      <><b>Observed, not tested.</b> Every number is an association in {report.scope.games} games. The +{headlinePoints} is a modeled counterfactual, not the result of an experiment; the real gain could be lower or higher.</>,
      frequency ? <><b>Rebounding is not winning.</b> The team with the higher offensive-rebound rate won {frequency.games_higher_rate_team_won[0]} of {frequency.games_higher_rate_team_won[1]} games. Rebounds add possessions; they do not decide a game on their own.</> : null,
      second ? <><b>A second chance is not a better chance.</b> Per chance, second-chance possessions score {second.by_kind.second_chance.points_per_chance.toFixed(2)} points, the same as half-court ones ({second.by_kind.half_court.points_per_chance.toFixed(2)}). The value of the rebound is the extra possession, not a better shot.</> : null,
      <><b>Crashing is chosen.</b> Teams may crash more when a shot already looks likely to give a reachable rebound; the controls for shot type cannot rule that out.</>,
    ] },
  ];

  const methodDialog = methodOpen && <DetailsDialog title="Data and method" onClose={closeMethod}>
        <div className="method-panel">
          <header className="method-panel-head">
            <span className="eyebrow">Data &amp; method</span>
            <h2>How every number on this page is computed</h2>
            <nav aria-label="Method sections">{methodSections.map((section) => <button key={section.id} type="button" onClick={() => scrollToId(`method-${section.id}`)}>{section.title}</button>)}</nav>
          </header>
          {methodSections.map((section) => <section key={section.id} id={`method-${section.id}`} className="method-panel-section">
            <h3>{section.title}</h3>
            <ul>{section.items.filter(Boolean).map((item, index) => <li key={index}>{item}</li>)}</ul>
          </section>)}
        </div>
      </DetailsDialog>;
  // On the lab screen only the method panel is used.
  if (methodOnly) return methodDialog || null;

  // Games decided by fewer points than the offensive rebound puts within reach.
  const swingable = headline && frequency ? frequency.games.filter((game) => game.margin < headline.extra_points_per_game).length : 0;

  return <div className="evidence-page is-story" role="tabpanel" aria-label="Why the offensive rebound matters">
    {headline && frequency
      ? <h1 className="evidence-title"><em>{swingable} of {frequency.games.length} games</em> could be won on the offensive rebound.</h1>
      : <h1 className="evidence-title">Offensive rebounds can <em>win games</em>.</h1>}

    {headline && frequency && <section className="evidence-hero is-bar" aria-label="The opportunity">
      <p className="games-strip-lead">Better positioning on misses is worth an estimated <b>+{headline.extra_points_per_game.toFixed(1)} points a game</b>. <b>{swingable} games</b> were decided by less.</p>
      <GamesStrip games={frequency.games} extra={headline.extra_points_per_game}
        range={[headline.extra_offensive_rebounds_ci[0] * headline.value_points, headline.extra_offensive_rebounds_ci[1] * headline.value_points]} />
    </section>}

    <section className="argument-grid" aria-label="The opportunity and the risk">
      <div className="argument-group">
      <span className="argument-group-title">The opportunity</span>
      <div className="argument-group-cards is-two">
      {frequency && free && <ArgumentCard index={1} kicker="" series="attack" onOpen={() => setOpen("stake")}
        rule="Fight the balls nobody is fighting for."
        chartTitle="Rebounds per game"
        chart={transfer}
        stats={[
          { value: percent(free.uncontested_defensive_share), label: `of DR come with no attacker near, only ${percent(free.uncontested_offensive_share)} of OR.` },
          ...(potential ? [{ value: "", label: `Fighting those DR could give the attack ${(Math.round(10 * potential.recoverable_per_team_game) / 10).toFixed(1)} extra rebounds.` }] : []),
        ]} />}
      {headline && <ArgumentCard index={2} kicker="" series="attack" onOpen={() => setOpen("how")}
        rule="Match their bodies in the hot zone."
        chartTitle="OR rate by attackers minus defenders"
        chart={hotZoneChart(true)}
        stats={[
          { value: `${headline.hot_defenders_mean.toFixed(1)} defenders vs ${headline.hot_attackers_mean.toFixed(1)} attackers`, label: "on average in rebounds now." },
          ...(crashSplits ? [{ value: "", label: `The attack is outnumbered on ${percent(crashSplits.outnumbered_share)} of misses.` }] : []),
        ]} />}
      </div>
      </div>
      <div className="argument-group is-risk">
      <span className="argument-group-title">The risk</span>
      <div className="argument-group-cards">
      {nobodyBack && oneBack && <ArgumentCard index={3} kicker="" series="defence" onOpen={() => setOpen("price")}
        rule="Crash, but keep one back."
        chartTitle="Rival transition points per DR"
        chart={backChart}
        stats={[
          { value: "", label: `With nobody back, the rival scores ${nobodyBack.quick_points.toFixed(2)} points in transition.` },
          ...(transitionCut !== null ? [{ value: "", label: `With 1 player back, ${transitionCut}% less.` }] : []),
        ]} />}
      </div>
      </div>
    </section>

    {fatigue && stintFirst && stintLast && close && trailing && <details className="evidence-checks" aria-label="Not fatigue, not the score">
      <summary className="stake-head">
        <span className="eyebrow">Two things could be important, but they are not</span>
        <h2>Not fatigue, not the score</h2>
      </summary>
      <ul className="details-facts checks-facts">
        <li><b>Tired players still crash.</b>The same players crash {percent(stintFirst.within_player_rate)} of the time in their first 2 minutes on court and {percent(stintLast.within_player_rate)} after 8 in a row.</li>
        <li><b>A close game does not bring more crashing.</b>Within 2 points, {close.crashers.toFixed(1)} players crash per miss; down 8 or more, {trailing.crashers.toFixed(1)}.</li>
      </ul>
      <div className="checks-figures">
        <figure className="evidence-section-figure stake-figure">
          <figcaption>Attackers crashing, by minutes in a row on court</figcaption>
          {stintChart}
          <button type="button" className="argument-link" aria-haspopup="dialog" onClick={() => setOpen("fatigue")}>See the evidence →</button>
        </figure>
        <figure className="evidence-section-figure stake-figure">
          <figcaption>Players crashing per miss, by the score</figcaption>
          {marginChart}
          <p className="evidence-caption">Score when the shot is taken, from the shooting team's side. Inside each bar: OR rate.</p>
        </figure>
      </div>
    </details>}

    {open === "fatigue" && fatigue && stintFirst && stintLast && <DetailsDialog title="Tired players still crash" onClose={closeEvidence}>
      <div className="stake-detail">
        <header className="stake-head">
          <span className="eyebrow">Not fatigue</span>
          <h2>Crashing drops after many minutes in a row because different players are on court</h2>
          <p className="stake-define"><b>Crash</b> = an attacker other than the shooter within {fatigue.crash_radius_m.toFixed(0)}m of the rim when the ball gets there.<br /><b>Minutes in a row</b> = minutes of play since the player last came on.</p>
        </header>
        <section className="stake-block stake-split is-text">
          <div>
          <h3>What the games show</h3>
          <ul className="details-facts">
            <li><b>The two comparisons disagree.</b><span className="fact-lines"><span>All players together, it drops: {percent(stintFirst.rate)} crash in their first 2 minutes, {percent(stintLast.rate)} after 8 in a row.</span><span>Each player against themselves, it does not: {percent(stintFirst.within_player_rate)} and {percent(stintLast.within_player_rate)}.</span></span></li>
            {inside && outside ? <li><b>Those who play longest in a row rarely crash.</b><span className="fact-lines is-plain"><span>Players who usually stand farthest from the rim (probably guards) crash only {percent(outside.crash_rate)}, and they stay on the court longest.</span><span>Those nearest it (probably bigs) crash {percent(inside.crash_rate)} and usually sit earlier.</span><span>So the average is made mostly of players who barely crash, and it drops.</span></span></li> : null}
            <li><b>Not a final answer.</b><span className="fact-lines is-plain"><span>Only {stintLast.players} players and {stintLast.attackers} chances reach 8 minutes in a row.</span><span>Fatigue does not show in these games, but with so few cases it cannot be fully ruled out.</span></span></li>
          </ul>
          </div>
        </section>
        <section className="stake-block stake-split is-text">
          <div>
          <h3>How each player is compared with themselves</h3>
          <ul className="details-facts">
            <li><b>Without the adjustment</b>A big who crashes 60% and a guard who crashes 10% start the stint together: 35%. After 8 minutes only the guard is left: 10%.</li>
            <li><b>With the adjustment</b>Each player is measured against their own rate, so both stay level. Only a player crashing less than they usually do moves the line down.</li>
            <li><b>The arithmetic</b><span className="fact-lines is-plain"><span>Crash rate − the player's own rate + everyone's {percent(fatigue.crash_rate)}.</span><span>Big at 60%: 60 − 60 + {Math.round(100 * fatigue.crash_rate)} = {Math.round(100 * fatigue.crash_rate)}%.</span><span>Guard at 10%: 10 − 10 + {Math.round(100 * fatigue.crash_rate)} = {Math.round(100 * fatigue.crash_rate)}%.</span><span>A tired guard at 5%: 5 − 10 + {Math.round(100 * fatigue.crash_rate)} = {Math.round(100 * fatigue.crash_rate) - 5}%. Only this one lowers the line.</span></span></li>
          </ul>
          </div>
        </section>
      </div>
    </DetailsDialog>}

    {open === "stake" && frequency && free && headline && <DetailsDialog title="Uncontested rebounds" onClose={closeEvidence}>
      <div className="stake-detail">
        <header className="stake-head">
          <span className="eyebrow">The opportunity · uncontested rebounds</span>
          <h2>Second chances swing games, and many rebounds are simply given away</h2>
          <p className="stake-define"><b>Given away</b> = no attacker within {radius} of the defender at the moment the ball is caught.</p>
        </header>

        <section className="stake-block stake-split is-text">
          <div>
            <h3>Where they are given away</h3>
            <ul className="details-facts">
              {contestZones.length === 3 ? <li><b>Long rebounds are the free ones.</b> The farther from the rim the ball is caught, the more it is given away: {percent(contestZones[0].given)} under 1.5m, {percent(contestZones[2].given)} beyond 3m.</li> : null}
              <li><b>Crashers stay home.</b> Only {percent(free.in_range_reached_zone)} of attackers <span className="nowrap">3–6m</span> from the rim at shot release reach 3m before the ball lands.</li>
              <li><b>Attackers stand still.</b> From the shot until the ball hits the rim, {percent(free.attackers_closing_under_half_metre)} of attackers move less than half a meter toward it.</li>
            </ul>
          </div>
        </section>
        <section className="stake-block stake-compare">
          <figure className="evidence-section-figure">
            <figcaption>Defensive rebounds, by where the ball is caught</figcaption>
            <SplitLegend />
            {givenAwayChart}
            <p className="evidence-caption">Distance from the rim to where the defender catches the ball.</p>
          </figure>
          <figure className="evidence-section-figure">
            <figcaption>Defensive rebounds, by the shot that was missed</figcaption>
            <SplitLegend />
            {byShotChart}
            <p className="evidence-caption">Close shots = under 3m from the rim; mid-range twos = 3m to the arc.</p>
          </figure>
        </section>
      </div>
    </DetailsDialog>}

    {open === "how" && headline && hotNet && <DetailsDialog title="Contested rebounds" onClose={closeEvidence}><EvidenceSection id="how" index={2} kicker="The opportunity · contested rebounds"
      title="Where the ball comes down, the defense has more bodies"
      define={<><b>Hot zone</b> = where {zoneOptions ? percent(zoneOptions.hot_zone_share) : "75%"} of the rebounds of that type of shot, from that side, land.<br /><b>Crasher</b> = an attacker within 4m of the rim when the ball gets there, wherever it comes down.</>}
      facts={[
        <><b>Every body counts.</b> Each extra attacker in the hot zone multiplies the chance of the rebound by {hotNet.risk_ratio.toFixed(1)}.{zoneOptions?.joint ? <><br />If that attacker also beats their man to the rim, it nearly doubles ({times(zoneOptions.joint.both_risk_ratio)}).</> : null}</>,
        teams && crashGroups ? <><b>It's a choice.</b> The {crashGroups.size} teams that crash most ({crashGroups.high.crashers.toFixed(1)} crashers per miss) win {percent(crashGroups.high.rate)} of their misses.<br />The {crashGroups.size} that crash least ({crashGroups.low.crashers.toFixed(1)}) win {percent(crashGroups.low.rate)}.</> : null,
      ]}
      figureTitle="Crashers per miss vs OR rate, by team"
      figure={teamScatter}
      caption={teams ? <>Each dot is a team, its games pooled.</> : null}
      side={{ title: "OR rate by quarter", figure: quarterChart, caption: <>Inside each bar: attackers in the hot zone when the ball reaches the rim.</> }} /></DetailsDialog>}

    {open === "price" && value && nobodyBack && oneBack && twoBack && <DetailsDialog title="The risk" onClose={closeEvidence}><EvidenceSection id="price" index={3} kicker="The risk"
      title="Crashing gives up transition, unless one player gets back"
      define={<><b>Back</b> = an attacker already past the three-point line, heading to defense, when the ball hits the rim.<br /><b>Transition</b> = the rival's next attack, played before our defense is set.</>}
      facts={[
        <><b>An offensive rebound is worth {value.value_points.toFixed(2)} points.</b>The swing between winning and losing it, counting the rival's answer.</>,
        transitionCut !== null ? <><b>The first one back cuts it by {transitionCut}%.</b>{nobodyBack.quick_points.toFixed(2)} → {oneBack.quick_points.toFixed(2)} rival transition points per DR.</> : null,
        coverRows.length === 3 ? <><b>With one back, every crasher pays.</b>Per 100 misses: {coverRows.map((row) => `${row.covered.net > 0 ? "+" : ""}${row.covered.net}`).join(", ")} with 1, 2 and 3 crashers. With nobody back, close to nothing.</> : null,
      ]}
      figureTitle="Net points per 100 misses, by players crashing"
      figure={coverRows.length ? <CoverColumns rows={coverRows} width={safetyChart ? 620 : 900} /> : backColumns}
      caption={coverRows.length ? <>Net = points from our OR minus the rival's transition points after its DR. Nobody back is rare: {coverRows.reduce((sum, row) => sum + row.open.shots, 0)} misses.</> : undefined}
      side={safetyChart ? { title: "And the deeper, the better", figure: safetyChart, caption: <>Rival transition points per DR, by how far from the rim our last attacker is when the ball hits it.</> } : undefined} /></DetailsDialog>}

    <p className="evidence-scope">Observed in {report.scope.games} Liga Endesa ACB 2025/26 games (SkillCorner Open Data), {report.scope.missed_field_goals} missed shots. Associations, not experiments. <button type="button" className="inline-link" onClick={() => setMethodOpen("top")}>Data &amp; method</button> explains every number, its range and its limits.</p>

    {methodDialog}
  </div>;
}
