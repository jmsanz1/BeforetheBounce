import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { axisMax, barShare, findingById, interval, percent, signed } from "./evidenceMath";
import type {
  BodiesFinding, FlightFinding, FrequencyFinding, HelpersFinding, InsideFinding, InsightsReport, PotentialFinding,
  PresenceFinding, QuickStrikeFinding, SecondChanceFinding, UncontestedFinding, ValueFinding,
} from "./types";

type Series = "attack" | "defence" | "neutral" | "muted";
interface Bar { label: string; value: number; display: string; note?: string; tip: string; series?: Series }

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
function Split({ parts, label }: { parts: Array<{ label: string; value: number; display: string; series: Series; tip: string }>; label: string }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0) || 1;
  return <div className="kpi-split" role="img" aria-label={label}>
    <div className="kpi-split-bar">{parts.map((part) => <span key={part.label} className={`evidence-fill is-${part.series}`} style={{ width: `${100 * part.value / total}%` }} title={part.tip} />)}</div>
    <ul className="kpi-split-legend">{parts.map((part) => <li key={part.label} title={part.tip}><i className={`evidence-swatch is-${part.series}`} aria-hidden="true" /><b>{part.display}</b> {part.label}</li>)}</ul>
  </div>;
}

function Legend({ items }: { items: Array<[Series | "marker", string]> }) {
  return <ul className="evidence-legend">{items.map(([series, text]) => <li key={text}><i className={`evidence-swatch is-${series}`} aria-hidden="true" />{text}</li>)}</ul>;
}

function Block({ kicker, title, lead, children, note }: { kicker: string; title: string; lead: ReactNode; children: ReactNode; note?: ReactNode }) {
  return <section className="evidence-block">
    <div className="evidence-block-copy"><span className="eyebrow">{kicker}</span><h2>{title}</h2><p>{lead}</p>{note && <small>{note}</small>}</div>
    <div className="evidence-block-figure">{children}</div>
  </section>;
}

function Figure({ title, children, caption }: { title: string; children: ReactNode; caption?: ReactNode }) {
  return <figure className="evidence-figure"><figcaption>{title}</figcaption>{children}{caption && <p className="evidence-caption">{caption}</p>}</figure>;
}

function Kpi({ kicker, value, label, sub, children, onDetails }: {
  kicker: string; value: string; label: string; sub: ReactNode; children: ReactNode; onDetails: () => void;
}) {
  return <article className="kpi-card">
    <header><span className="kpi-kicker">{kicker}</span><button type="button" className="kpi-details" aria-haspopup="dialog" onClick={onDetails}>Details</button></header>
    <strong className="kpi-value">{value}</strong>
    <p className="kpi-label">{label}</p>
    <div className="kpi-chart">{children}</div>
    <small className="kpi-sub">{sub}</small>
  </article>;
}

function DetailsDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); opener?.focus?.(); };
  }, [onClose]);
  return <div className="kpi-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="kpi-dialog" role="dialog" aria-modal="true" aria-label={title}>
      <button ref={closeButton} type="button" className="kpi-close" onClick={onClose} aria-label="Close details">×</button>
      {children}
    </div>
  </div>;
}

type CardId = "potential" | "value" | "helpers" | "quick" | "free" | "inside";
const shots = (count: number) => `n=${count}`;

export default function Evidence({ report, onOpenLab }: { report: InsightsReport; onOpenLab: () => void }) {
  const [open, setOpen] = useState<CardId | null>(null);
  const closeDetails = useCallback(() => setOpen(null), []);
  const importance = <T,>(id: string) => findingById(report.importance, id) as unknown as T | undefined;
  const finding = <T,>(id: string) => findingById(report.findings, id) as unknown as T | undefined;
  const frequency = importance<FrequencyFinding>("frequency");
  const second = importance<SecondChanceFinding>("second_chance");
  const potential = importance<PotentialFinding>("potential");
  const helpers = importance<HelpersFinding>("helpers");
  const presence = importance<PresenceFinding>("presence");
  const quick = importance<QuickStrikeFinding>("quick_strike");
  const free = importance<UncontestedFinding>("uncontested");
  const value = finding<ValueFinding>("value");
  const bodies = finding<BodiesFinding>("bodies");
  const inside = finding<InsideFinding>("inside");
  const flight = finding<FlightFinding>("flight");

  const games = frequency ? [...frequency.games].sort((a, b) => a.margin - b.margin) : [];
  const gameMax = axisMax(games.flatMap((game) => [game.margin, game.second_chance_points]), 5);
  const quickMax = quick ? axisMax([...quick.by_attackers_back, ...quick.by_crashers, ...quick.by_deepest_attacker, ...quick.one_back_by_who].map((row) => row.quick_score_rate), 0.05) : 0.25;
  const rateMax = axisMax([
    ...(helpers?.rates ?? []), ...(helpers?.by_class.flatMap((row) => row.rates) ?? []), ...(inside?.rates ?? []),
    ...(bodies?.rates ?? []), ...(bodies?.release_rates ?? []),
  ].map((row) => row.rate), 0.1);
  const nobodyBack = quick?.by_attackers_back[0];
  const twoBack = quick?.by_attackers_back.at(-1);
  const oneBackOther = quick?.one_back_by_who.find((row) => row.label === "another player");
  const oneBackShooter = quick?.one_back_by_who.find((row) => row.label === "the shooter");
  const perGame = potential?.per_team_game;

  const potentialParts = perGame && potential ? [
    { label: "won", value: perGame.won, display: perGame.won.toFixed(1), series: "attack" as Series, tip: `${perGame.won.toFixed(1)} offensive rebounds won per team and game` },
    { label: "lost in a contest", value: perGame.lost_contested, display: perGame.lost_contested.toFixed(1), series: "muted" as Series, tip: `${perGame.lost_contested.toFixed(1)} lost with an attacker within ${potential.radius_m.toFixed(0)} m of the rebounder` },
    { label: "given away", value: perGame.lost_uncontested, display: perGame.lost_uncontested.toFixed(1), series: "defence" as Series, tip: `${perGame.lost_uncontested.toFixed(1)} secured by the defence with no attacker within ${potential.radius_m.toFixed(0)} m` },
    { label: "out of play", value: perGame.lost_out_of_play, display: perGame.lost_out_of_play.toFixed(1), series: "neutral" as Series, tip: `${perGame.lost_out_of_play.toFixed(1)} team rebounds to the defence, mostly out of bounds` },
  ] : [];

  const details: Partial<Record<CardId, { title: string; body: ReactNode }>> = {};

  if (potential && perGame) details.potential = { title: "Rebounds in play", body: <Block kicker="Rebounds in play" title={`${potential.misses_per_team_game.toFixed(0)} misses a game, ${perGame.won.toFixed(0)} won back`}
    lead={<>Per team and game in these ten matches the offence misses {potential.misses_per_team_game.toFixed(1)} field goals and wins back {perGame.won.toFixed(1)}. Of the rest, {perGame.lost_contested.toFixed(1)} are lost with an attacker within {potential.radius_m.toFixed(0)} m of the rebounder, {perGame.lost_uncontested.toFixed(1)} are taken with nobody that near, and {perGame.lost_out_of_play.toFixed(1)} go out of play.</>}
    note={frequency && <>{percent(frequency.missed_field_goal_share_of_chances)} of all chances end in a missed field goal. Second-chance points average {frequency.second_chance_points_per_team_game.toFixed(1)} per team and game, and exceed the final margin in {frequency.games_second_chance_points_exceed_margin[0]} of {frequency.games_second_chance_points_exceed_margin[1]} games; the better rebounding team still won only {frequency.games_higher_rate_team_won[0]}. The cohort is the {report.scope.missed_field_goals} misses with every player located, so counts are slightly below the box score.</>}>
    <Figure title="What happens to a team's misses, per game"><Split parts={potentialParts} label="Own misses per team and game by outcome" /></Figure>
    {games.length > 0 && <Figure title="Second-chance points in each game, against its final margin" caption="Games ordered by final margin. Points, both teams combined.">
      <div className="evidence-games" role="img" aria-label="Second-chance points and final margin per game" style={{ gridTemplateColumns: `repeat(${games.length}, minmax(0, 1fr))` }}>
        {games.map((game, index) => <div key={game.game_id} className="evidence-column" title={`Game ${index + 1}: ${game.second_chance_points} second-chance points, final margin ${game.margin}`}>
          <span className="evidence-column-value">{game.second_chance_points}</span>
          <span className="evidence-column-track">
            <span className="evidence-fill is-attack" style={{ height: `${100 * barShare(game.second_chance_points, gameMax)}%` }} />
            <span className="evidence-marker" style={{ bottom: `${100 * barShare(game.margin, gameMax, 0)}%` }} />
          </span>
          <span className="evidence-column-label">{game.margin}</span>
        </div>)}
      </div>
      <Legend items={[["attack", "Second-chance points"], ["marker", "Final margin (also the label under each bar)"]]} />
    </Figure>}
  </Block> };

  if (value && second) details.value = { title: "What an offensive rebound is worth", body: <Block kicker="What it is worth" title={`About ${value.value_points.toFixed(1)} points per offensive rebound`}
    lead={<>An offensive rebound gives you an extra possession worth {value.points_after_offensive_rebound.toFixed(2)} points. Either way the rival gets the ball afterwards: straight away if you lose the rebound ({value.points_after_defensive_rebound.toFixed(2)} points), after your extra possession if you win it ({value.opponent_points_after_extra_possession.toFixed(2)}). Net of that, winning the rebound is worth {value.value_points.toFixed(2)} points {interval(value.value_ci, 1, 2)}, positive in {value.value_stable_games[0]} of {value.value_stable_games[1]} leave-one-game-out samples.</>}
    note={<>A defensive rebound does not hand the rival a better possession: {second.points_per_possession_after_defensive_rebound.toFixed(2)} points against {second.points_per_possession.toFixed(2)} for an average possession. Ten points of offensive-rebound rate is about {value.points_per_team_game_per_10pp.toFixed(1)} points per game. A second chance scores like a fresh half-court chance ({signed(second.second_chance_minus_half_court, 2)} per chance) in {second.by_kind.second_chance.median_duration_s.toFixed(1)} s instead of {second.by_kind.half_court.median_duration_s.toFixed(1)} s.</>}>
    <div className="evidence-pair">
      <Figure title="Points per possession">
        <Rows label="Points per possession" max={axisMax([value.points_after_offensive_rebound, second.points_per_possession], 0.5)} bars={[
          { label: "Your extra possession after an OREB", value: value.points_after_offensive_rebound, display: value.points_after_offensive_rebound.toFixed(2), series: "attack", tip: "Rest of the possession after an offensive rebound" },
          { label: "Rival's possession after a DREB", value: value.points_after_defensive_rebound, display: value.points_after_defensive_rebound.toFixed(2), series: "defence", tip: "The rival's possession that starts with the defensive rebound" },
          { label: "Rival's possession after your extra one", value: value.opponent_points_after_extra_possession, display: value.opponent_points_after_extra_possession.toFixed(2), series: "defence", tip: "The rival's next possession once your extra possession ends" },
          { label: "Any possession", value: second.points_per_possession, display: second.points_per_possession.toFixed(2), series: "muted", tip: `Average over ${second.possessions} possessions` },
        ]} />
      </Figure>
      <Figure title="Median length of the chance, seconds">
        <Rows label="Median chance length" max={axisMax([second.by_kind.half_court.median_duration_s], 5)} bars={[
          { label: "After an offensive rebound", value: second.by_kind.second_chance.median_duration_s, display: `${second.by_kind.second_chance.median_duration_s.toFixed(1)} s`, series: "attack", tip: `${second.by_kind.second_chance.chances} chances` },
          { label: "Half court, first chance", value: second.by_kind.half_court.median_duration_s, display: `${second.by_kind.half_court.median_duration_s.toFixed(1)} s`, series: "muted", tip: `${second.by_kind.half_court.chances} chances` },
          { label: "Transition", value: second.by_kind.transition.median_duration_s, display: `${second.by_kind.transition.median_duration_s.toFixed(1)} s`, series: "muted", tip: `${second.by_kind.transition.chances} chances` },
        ]} />
      </Figure>
    </div>
  </Block> };

  if (helpers) details.helpers = { title: "Each teammate in the rebounding zone", body: <Block kicker="Bodies in the zone" title={`+${helpers.pp_per_helper.toFixed(0)} percentage points of offensive rebound per teammate`}
    lead={<>Counted when the ball reaches the rim, each teammate of the shooter inside the rebounding zone adds {helpers.pp_per_helper.toFixed(1)} percentage points {interval(helpers.pp_per_helper_ci, 1, 1)} to the offensive-rebound rate, shot type held fixed; positive in {helpers.stable_games[0]} of {helpers.stable_games[1]} leave-one-game-out samples.</>}
    note={<>The zone depends on the shot: the circle around the rim that holds three in four rebounds of that type, {helpers.zone_radius_m.close} m on shots from under {helpers.close_shot_m} m and {helpers.zone_radius_m.three} m on mid-range twos and threes. The shooter is not counted, because on a missed layup they are under the rim anyway: they take {percent(helpers.by_class[0]?.shooter_share_of_offensive_rebounds ?? 0)} of the offensive rebounds on close shots and {percent(helpers.by_class[2]?.shooter_share_of_offensive_rebounds ?? 0)} on threes. Mid-range twos show no clear gradient on {helpers.by_class[1]?.shots} shots. The lab goes one step further and uses each shot's own landing heatmap.{presence ? ` Overall the defence has more bodies in the zone on ${percent(presence.outnumbered_share)} of misses.` : ""}</>}>
    <Figure title="Offensive-rebound rate by teammates of the shooter in the zone, by shot type">
      <Columns label="Offensive rebound rate by teammates in the zone and shot type" groups={3} max={rateMax}
        bars={helpers.by_class.flatMap((group) => group.rates.map((row) => ({ label: `${row.label}`, value: row.rate, display: percent(row.rate), note: shots(row.shots), series: "attack" as Series, tip: `${SHOT_NAMES[group.label]}, ${row.label} teammates within ${group.radius_m} m: ${percent(row.rate, 1)} over ${row.shots} misses` })))} />
      <div className="evidence-group-labels">{helpers.by_class.map((group) => <span key={group.label}>{SHOT_NAMES[group.label]} · {group.radius_m} m zone</span>)}</div>
    </Figure>
  </Block> };

  if (quick) details.quick = { title: "The quick basket after a defensive rebound", body: <Block kicker="What it costs" title="It depends on who stays back"
    lead={<>A quick basket is a rival score from a shot within {quick.window_s.toFixed(0)} s of their defensive rebound. "Back" means at least {quick.back_depth_m.toFixed(2)} m from the hoop along the court, beyond the top of the arc, when the ball reaches the rim. Holding the number of crashers fixed, each attacker back changes the quick-score rate by {signed(quick.quick_score_pp_per_attacker_back)} points {interval(quick.quick_score_pp_per_attacker_back_ci, 1, 1)}; each extra crasher by {signed(quick.quick_score_pp_per_crasher)} {interval(quick.quick_score_pp_per_crasher_ci, 1, 1)}.</>}
    note={<>Who it is matters: with one player back, a teammate leaves the rival {oneBackOther ? percent(oneBackOther.quick_score_rate) : "—"}, the shooter left standing at the arc {oneBackShooter ? percent(oneBackShooter.quick_score_rate) : "—"} ({oneBackShooter?.shots} cases, indicative). Counted against the rival's players already beyond the arc, being level leaves {percent(quick.by_surplus_over_defenders_back[0]?.quick_score_rate ?? 0)}, one more {percent(quick.by_surplus_over_defenders_back[1]?.quick_score_rate ?? 0)}. Going deeper than 9 m adds little over standing just beyond the arc.</>}>
    <div className="evidence-pair">
      <Figure title="Rival quick-score rate: crashers × attackers back" caption="Rows are attackers within 4 m of the rim when the ball arrives; small cells are indicative.">
        <table className="evidence-grid">
          <thead><tr><th>Crashers</th>{["0", "1", "2+"].map((back) => <th key={back}>{back} back</th>)}</tr></thead>
          <tbody>{["0-1", "2", "3+"].map((crash) => <tr key={crash}><th>{crash}</th>{["0", "1", "2+"].map((back) => {
            const cell = quick.grid.find((row) => row.crashers === crash && row.back === back);
            return <td key={back} style={{ ["--level" as string]: cell ? Math.min(1, cell.quick_score_rate / quickMax) : 0 }} title={cell ? `${crash} crashing, ${back} back: ${percent(cell.quick_score_rate, 1)} over ${cell.shots} defensive rebounds` : "No cases"}>
              {cell ? <><b>{percent(cell.quick_score_rate)}</b><small>{shots(cell.shots)}</small></> : "—"}
            </td>;
          })}</tr>)}</tbody>
        </table>
      </Figure>
      <Figure title="Rival quick-score rate by where the deepest attacker is">
        <Columns label="Quick-score rate by depth of the deepest attacker" max={quickMax}
          bars={quick.by_deepest_attacker.map((row) => ({ label: row.label, value: row.quick_score_rate, display: percent(row.quick_score_rate), note: shots(row.shots), series: "defence", tip: `Deepest attacker ${row.label}: ${percent(row.quick_score_rate, 1)}, ${row.quick_points.toFixed(2)} quick points per defensive rebound` }))} />
      </Figure>
    </div>
  </Block> };

  if (free) details.free = { title: "Rebounds given away", body: <Block kicker="The room to act" title={`${percent(free.uncontested_defensive_share)} of defensive rebounds are taken unchallenged`}
    lead={<>No attacker within {free.radius_m.toFixed(0)} m of the defender when they secure the ball. The reverse almost never happens: {percent(free.uncontested_offensive_share)} of offensive rebounds. The longer the rebound, the more often nobody is there.</>}
    note={<>During the flight {percent(free.attackers_closing_under_half_metre)} of attackers close less than half a metre on the rim, and only {percent(free.in_range_reached_zone)} of the non-shooters standing 3 to 6 m out at release are in the zone when the ball arrives.</>}>
    <div className="evidence-pair">
      <Figure title="Given away, by shot type">
        <Rows label="Uncontested defensive rebounds by shot type" max={1} bars={free.by_shot_class.map((row) => ({ label: SHOT_NAMES[row.label as keyof typeof SHOT_NAMES] ?? row.label, value: row.share, display: percent(row.share), series: "defence", tip: `${percent(row.share, 1)} of ${row.shots} defensive rebounds` }))} />
      </Figure>
      <Figure title="Given away, by where the rebound is secured">
        <Rows label="Uncontested defensive rebounds by distance from the rim" max={1} bars={free.by_rebound_length.map((row) => ({ label: `${row.label} from the rim`, value: row.share, display: percent(row.share), series: "defence", tip: `${percent(row.share, 1)} of ${row.shots} defensive rebounds` }))} />
      </Figure>
    </div>
  </Block> };

  if (inside && bodies && flight) details.inside = { title: "Winning the inside of your matchup", body: <Block kicker="How it is won" title="Beat your own defender to the rim side"
    lead={<>An attacker wins the inside when, as the ball reaches the rim, they are at least {inside.margin_m.toFixed(2)} m nearer the rim than the defender guarding them, and within 3.5 m of it. Count how many attackers do that on each miss: none, one, or two or more. The offensive-rebound rate climbs with that count, and each attacker who wins the inside multiplies the odds by {inside.odds_ratio_per_attacker.toFixed(2)} {interval(inside.odds_ratio_ci, 1, 2)}, shot type and distance held fixed.</>}
    note={<>The timing is the point: the team nearest the rebound spot wins it {percent(flight.release.nearest_team_wins)} of the time measured at the shot and {percent(flight.rim.nearest_team_wins)} measured when the ball reaches the rim. The second of flight is the window the lab plans.</>}>
    <div className="evidence-pair">
      <Figure title="Offensive-rebound rate by attackers who win the inside">
        <Columns label="Offensive rebound rate by attackers inside their matchup" max={rateMax}
          bars={inside.rates.map((row) => ({ label: `${row.label} inside`, value: row.rate, display: percent(row.rate), note: shots(row.shots), series: "attack", tip: `${row.label} attackers inside their matchup: ${percent(row.rate, 1)} over ${row.shots} misses` }))} />
      </Figure>
      <Figure title="Attackers near the rim: counted at the shot or at arrival" caption={<>Within {bodies.release_radius_m.toFixed(0)} m at the shot, within {bodies.radius_m.toFixed(0)} m when the ball arrives.</>}>
        <Columns label="Offensive rebound rate by attackers near the rim, at the shot and at arrival" groups={2} max={rateMax}
          bars={bodies.rates.flatMap((row, index) => [
            { label: row.label, value: bodies.release_rates[index]?.rate ?? 0, display: percent(bodies.release_rates[index]?.rate ?? 0), series: "muted" as Series, tip: `${row.label} attackers at the shot: ${percent(bodies.release_rates[index]?.rate ?? 0, 1)}` },
            { label: row.label, value: row.rate, display: percent(row.rate), series: "attack" as Series, tip: `${row.label} attackers at arrival: ${percent(row.rate, 1)} (${row.shots} misses)` },
          ])} />
        <Legend items={[["muted", "At the shot"], ["attack", "When the ball arrives"]]} />
      </Figure>
    </div>
  </Block> };

  const active = open ? details[open] : undefined;
  const insideNone = inside?.rates[0];
  const insideMany = inside?.rates.at(-1);

  return <div className="evidence-page" role="tabpanel" aria-label="Why the offensive rebound matters">
    <header className="evidence-header">
      <div><span className="eyebrow">The case, before any model</span><h1>One chance in three ends in a rebound. It is won <em>before</em> the bounce.</h1></div>
      <button type="button" className="primary-button" onClick={onOpenLab}>Open the decision lab →</button>
    </header>

    <section className="kpi-grid" aria-label="Key findings">
      {potential && perGame && <Kpi kicker="Rebounds in play" value={`${perGame.won.toFixed(0)} of ${potential.misses_per_team_game.toFixed(0)}`} label="own misses won back per game" onDetails={() => setOpen("potential")}
        sub={<>Another <b>{perGame.lost_uncontested.toFixed(0)} a game</b> go to the rival with nobody within {potential.radius_m.toFixed(0)} m</>}>
        <Split parts={potentialParts} label="Own misses per team and game by outcome" />
      </Kpi>}

      {value && second && <Kpi kicker="What it is worth" value={`${value.value_points.toFixed(1)} pts`} label="per offensive rebound won" onDetails={() => setOpen("value")}
        sub={<>+10 points of offensive-rebound rate ≈ <b>{value.points_per_team_game_per_10pp.toFixed(1)} points a game</b></>}>
        <Rows mini label="Points per possession" max={axisMax([value.points_after_offensive_rebound, second.points_per_possession], 0.5)} bars={[
          { label: "Your extra possession", value: value.points_after_offensive_rebound, display: value.points_after_offensive_rebound.toFixed(2), series: "attack", tip: "Points on the rest of the possession after an offensive rebound" },
          { label: "Rival after a DREB", value: value.points_after_defensive_rebound, display: value.points_after_defensive_rebound.toFixed(2), series: "defence", tip: "The rival's possession that starts with the defensive rebound: not better than an average one" },
          { label: "Any possession", value: second.points_per_possession, display: second.points_per_possession.toFixed(2), series: "muted", tip: `Average over ${second.possessions} possessions` },
        ]} />
      </Kpi>}

      {helpers && <Kpi kicker="Bodies in the zone" value={`+${helpers.pp_per_helper.toFixed(0)} pp`} label="offensive-rebound rate per teammate in the zone" onDetails={() => setOpen("helpers")}
        sub={<>Zone sized to the shot: <b>{helpers.zone_radius_m.close} m</b> on close shots, <b>{helpers.zone_radius_m.three} m</b> on jumpers. Shooter not counted.</>}>
        <Columns mini label="Offensive-rebound rate by teammates of the shooter in the zone" max={rateMax}
          bars={helpers.rates.map((row) => ({ label: `${row.label} in zone`, value: row.rate, display: percent(row.rate), series: "attack", tip: `${row.label} teammates of the shooter in the zone when the ball arrives: ${percent(row.rate, 1)} over ${row.shots} misses` }))} />
      </Kpi>}

      {quick && nobodyBack && twoBack && <Kpi kicker="What it costs" value={`${percent(nobodyBack.quick_score_rate)} → ${percent(twoBack.quick_score_rate)}`} label="rival quick baskets, nobody back vs two back" onDetails={() => setOpen("quick")}
        sub={<>One teammate back: <b>{oneBackOther ? percent(oneBackOther.quick_score_rate) : "—"}</b>. The shooter left at the arc: <b>{oneBackShooter ? percent(oneBackShooter.quick_score_rate) : "—"}</b></>}>
        <Columns mini label="Rival quick-score rate by attackers back" max={quickMax}
          bars={quick.by_attackers_back.map((row) => ({ label: `${row.label} back`, value: row.quick_score_rate, display: percent(row.quick_score_rate), series: "defence", tip: `${row.label} attackers beyond the arc: rival scores within ${quick.window_s.toFixed(0)} s on ${percent(row.quick_score_rate, 1)} of ${row.shots} defensive rebounds` }))} />
      </Kpi>}

      {free && <Kpi kicker="Given away" value={percent(free.uncontested_defensive_share)} label="of defensive rebounds taken with no attacker within 2 m" onDetails={() => setOpen("free")}
        sub={<>{free.by_shot_class.map((row, index) => <span key={row.label}>{index ? " · " : ""}{SHOT_NAMES[row.label as keyof typeof SHOT_NAMES] ?? row.label} <b>{percent(row.share)}</b></span>)}</>}>
        <Rows mini label="Uncontested defensive rebounds by distance from the rim" max={1} bars={free.by_rebound_length.slice(0, 3).map((row) => ({ label: `Secured ${row.label} out`, value: row.share, display: percent(row.share), series: "defence", tip: `${percent(row.share, 1)} of ${row.shots} defensive rebounds secured ${row.label} from the rim had no attacker within 2 m` }))} />
      </Kpi>}

      {inside && insideNone && insideMany && <Kpi kicker="How it is won" value={`${percent(insideNone.rate)} → ${percent(insideMany.rate)}`} label="offensive rebounds, 0 vs 2+ attackers inside their man" onDetails={() => setOpen("inside")}
        sub={<>Inside = <b>nearer the rim than your own defender</b> when the ball arrives</>}>
        <Columns mini label="Offensive-rebound rate by attackers who win the inside" max={rateMax}
          bars={inside.rates.map((row) => ({ label: `${row.label} inside`, value: row.rate, display: percent(row.rate), series: "attack", tip: `${row.label} attackers inside their matchup: ${percent(row.rate, 1)} over ${row.shots} misses` }))} />
      </Kpi>}
    </section>

    <p className="evidence-scope">Observed in {report.scope.games} ACB games, {report.scope.missed_field_goals} missed shots. Associations, not model outputs. Open <b>Details</b> on any card for the full evidence and intervals.</p>

    {active && <DetailsDialog title={active.title} onClose={closeDetails}>{active.body}</DetailsDialog>}
  </div>;
}
