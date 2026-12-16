import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ATTACK_COLOR, loadShotMap } from "./api";
import DetailsDialog from "./DetailsDialog";
import { BASELINE, CORNER_Y, HALF_WIDTH, HOOP_X, THREE_RADIUS } from "./court";
import type { Point, ShotMapJob, ShotMapOption, ShotMapPayload, ShotMapRole } from "./types";

// Half court in meters, upright: the baseline and the rim at the top, half court at the bottom,
// so the ball's flight and the landing heat read from the shooter toward the rim.
// sx turns court x (baseline to half court) into the screen's vertical, sy court y into its horizontal:
// positive y, the attack's left as SkillCorner defines it, on the left of the screen.
const SCALE = 31;
const PAD = 12;
const LENGTH = -BASELINE;
const sx = (x: number) => PAD + (x - BASELINE) * SCALE;
const sy = (y: number) => PAD + (HALF_WIDTH - y) * SCALE;
const WIDTH = 2 * HALF_WIDTH * SCALE + 2 * PAD;
const HEIGHT = LENGTH * SCALE + 2 * PAD;
const DEFAULT_SHOT: Point = [HOOP_X + 7.3, 0];
// Display only: an attacker's dot (11px) and a defender's square (7px) touch below this.
const DRAWN_GAP_M = 19 / SCALE;
/** Where to draw a defender so no attacker's dot covers them: pushed out from the dot, rim side when on top of it. */
function visibleBeside(point: Point, attackers: Point[]): Point {
  let place: Point = [point[0], point[1]];
  for (let pass = 0; pass < 3; pass += 1) {
    attackers.forEach(attacker => {
      const dx = place[0] - attacker[0], dy = place[1] - attacker[1];
      const gap = Math.hypot(dx, dy);
      if (gap >= DRAWN_GAP_M) return;
      const toRim: Point = [HOOP_X - attacker[0], -attacker[1]];
      const [ux, uy] = gap > 1e-6 ? [dx / gap, dy / gap] : [toRim[0] / (Math.hypot(...toRim) || 1), toRim[1] / (Math.hypot(...toRim) || 1)];
      place = [attacker[0] + ux * DRAWN_GAP_M, attacker[1] + uy * DRAWN_GAP_M];
    });
  }
  return place;
}
const FREE_THROW_X = -8.525;
const BOARD_X = -13.2;

/** Role lines as in Real play: crash within 4m of the rim, get back behind the 6.75m line. */
const CRASH_LINE_M = 4;
const BACK_LINE_M = 6.75;
const ROLE_NAMES: Record<ShotMapRole, string> = { rebound: "Crash", hold: "Long rebound", retreat: "Get back" };
// What each player is told, in a coach's words.
const JOB_NAMES: Record<ShotMapJob, string> = {
  peak: "Take the most likely spot",
  crash: "Crash and box out",
  balance: "Long rebound, first back",
  step: "One step in, then hold",
  safety: "Get back",
};
// One attack color; the job list and the dash pattern tell the roles apart.
const ROLE_COLORS: Record<ShotMapRole, string> = { rebound: ATTACK_COLOR, hold: ATTACK_COLOR, retreat: ATTACK_COLOR };
const SETUP_ATTACK = ATTACK_COLOR;
const DEFENSE = "#3d6d99";
const percent = (value: number) => `${Math.round(100 * value)}%`;
// Positions by number, as a coach calls them.
const POSITIONS: Array<[number, string]> = [[1, "PG"], [2, "SG"], [3, "SF"], [4, "PF"], [5, "C"]];
// The numbers left once the shooter has one: the farthest from the rim gets the lowest, so the bigs sit inside.
const numbersFor = (teammates: Point[], shooter: number): number[] => {
  const left = POSITIONS.map(([number]) => number).filter((number) => number !== shooter);
  const order = teammates.map((point, index) => ({ index, gap: distance(point, [HOOP_X, 0]) })).sort((a, b) => b.gap - a.gap);
  const numbers = new Array<number>(teammates.length);
  order.forEach(({ index }, rank) => { numbers[index] = left[rank]; });
  return numbers;
};
// Landing heat on the dark court: dim ember for unlikely cells to a bright glow where the ball most often comes down.
const HEAT_STOPS: Array<[number, [number, number, number]]> = [[0, [120, 48, 20]], [0.5, [255, 120, 56]], [1, [255, 214, 150]]];
const heatColor = (value: number) => {
  const v = Math.min(1, Math.max(0, value));
  const upper = HEAT_STOPS.findIndex(([stop]) => stop >= v);
  const [s1, c1] = HEAT_STOPS[Math.max(0, upper - 1)]; const [s2, c2] = HEAT_STOPS[Math.max(0, upper)];
  const t = s2 === s1 ? 0 : (v - s1) / (s2 - s1);
  return `rgb(${c1.map((channel, index) => Math.round(channel + t * (c2[index] - channel))).join(",")})`;
};
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(0)}`;
const regionName = (region: string) => region === "ra" ? "At the rim" : region === "key" ? "In the paint" : region.charAt(0).toUpperCase() + region.slice(1);
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const toward = (from: Point, to: Point, step: number): Point => {
  const gap = distance(from, to);
  return gap <= step ? to : [from[0] + (to[0] - from[0]) * step / gap, from[1] + (to[1] - from[1]) * step / gap];
};
const clampPoint = ([x, y]: Point): Point => [Math.min(-0.2, Math.max(BASELINE + 0.2, x)), Math.min(HALF_WIDTH - 0.2, Math.max(-HALF_WIDTH + 0.2, y))];

type Setup = { teammates: Point[]; defenders: Point[] };
type Drag = { kind: "shooter" | "teammate" | "defender"; index: number; point: Point };

function Court({ id, children }: { id: string; children?: ReactNode }) {
  const cornerBreak = HOOP_X + Math.sqrt(THREE_RADIUS ** 2 - CORNER_Y ** 2);
  const arc = Array.from({ length: 81 }, (_, index) => {
    const y = -CORNER_Y + 2 * CORNER_Y * index / 80;
    return `${sy(y)},${sx(HOOP_X + Math.sqrt(Math.max(0, THREE_RADIUS ** 2 - y ** 2)))}`;
  }).join(" ");
  return <>
    <defs><clipPath id={`${id}-clip`}><rect x={sy(HALF_WIDTH)} y={sx(BASELINE)} width={2 * HALF_WIDTH * SCALE} height={LENGTH * SCALE} /></clipPath></defs>
    <rect x={sy(HALF_WIDTH)} y={sx(BASELINE)} width={2 * HALF_WIDTH * SCALE} height={LENGTH * SCALE} fill="#090b0f" />
    {children}
    <g fill="none" stroke="rgba(238,241,244,.55)" strokeWidth={1.5} clipPath={`url(#${id}-clip)`} pointerEvents="none">
      <rect x={sy(HALF_WIDTH)} y={sx(BASELINE)} width={2 * HALF_WIDTH * SCALE} height={LENGTH * SCALE} />
      <rect x={sy(2.45)} y={sx(BASELINE)} width={4.9 * SCALE} height={(FREE_THROW_X - BASELINE) * SCALE} />
      <circle cx={sy(0)} cy={sx(FREE_THROW_X)} r={1.8 * SCALE} />
      <polyline points={arc} />
      <path d={`M${sy(CORNER_Y)},${sx(BASELINE)}V${sx(cornerBreak)} M${sy(-CORNER_Y)},${sx(BASELINE)}V${sx(cornerBreak)}`} />
      <circle cx={sy(0)} cy={sx(0)} r={1.8 * SCALE} />
      <path d={`M${sy(-0.9)},${sx(BOARD_X)}H${sy(0.9)}`} />
      <circle cx={sy(0)} cy={sx(HOOP_X)} r={7} stroke="#ff7847" strokeWidth={3} />
    </g>
  </>;
}

// A lob in a top-down view: the curve bows toward the top of the screen as if the ball rose on the way.
function lob(from: [number, number], to: [number, number], rise: number): string {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - rise * length];
  return `M${from[0]},${from[1]} Q${mid[0]},${mid[1]} ${to[0]},${to[1]}`;
}

// The shot's flight seen from above: a gentle bow to one side, the same way for every shot.
function arc(from: [number, number], to: [number, number], bow: number): string {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const mid: [number, number] = [(from[0] + to[0]) / 2 + bow * dy, (from[1] + to[1]) / 2 - bow * dx];
  return `M${from[0]},${from[1]} Q${mid[0]},${mid[1]} ${to[0]},${to[1]}`;
}

function Arrow({ from, to, color, dashed, marker }: { from: Point; to: Point; color: string; dashed?: string; marker: string }) {
  if (distance(from, to) < 0.35) return null;
  return <line x1={sy(from[1])} y1={sx(from[0])} x2={sy(to[1])} y2={sx(to[0])} stroke={color} strokeWidth={2.75} strokeDasharray={dashed} strokeLinecap="round" markerEnd={`url(#${marker})`} />;
}

/**
 * Shot map: place the shot, and if you like every other player, at release.
 * Left: the setup, draggable. Right: where similar misses come down and where
 * each player gets to by the time the ball reaches the rim, attackers on the
 * modeled best response and defenders reacting to them. Not tied to any
 * tracked play.
 */
// A basketball, so it is clear at a glance who has it.
function Ball({ x, y, faded = false }: { x: number; y: number; faded?: boolean }) {
  return <g className="shotmap-ball" opacity={faded ? 0.55 : 1} pointerEvents="none">
    <circle cx={x} cy={y} r={10} />
    <path d={`M${x - 10},${y} H${x + 10} M${x},${y - 10} V${y + 10} M${x - 7},${y - 7} Q${x - 2.2},${y} ${x - 7},${y + 7} M${x + 7},${y - 7} Q${x + 2.2},${y} ${x + 7},${y + 7}`} />
  </g>;
}

export default function ShotMap() {
  const [shot, setShot] = useState<Point>(DEFAULT_SHOT);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [rebounders, setRebounders] = useState<number | null>(null);
  // Who has the ball, by position number, and the teammates' numbers once the setup is edited (so nobody is renumbered).
  const [shooterNumber, setShooterNumber] = useState(1);
  const [fixedNumbers, setFixedNumbers] = useState<number[] | null>(null);
  // The coach's own roles, shooter first, once one player's role is changed; null follows the model.
  const [customRoles, setCustomRoles] = useState<ShotMapRole[] | null>(null);
  const [data, setData] = useState<ShotMapPayload | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [howOpen, setHowOpen] = useState(false);
  const closeHow = useCallback(() => setHowOpen(false), []);
  const svgRef = useRef<SVGSVGElement>(null);
  const moved = useRef(false);
  const pressedHandle = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true); setError("");
    loadShotMap(shot, setup, rebounders, controller.signal, customRoles)
      .then((payload) => { setData(payload); setPending(false); })
      .catch((reason: Error) => { if (reason.name !== "AbortError") { setError(reason.message); setPending(false); } });
    return () => controller.abort();
  }, [shot, setup, rebounders, customRoles]);

  const courtPoint = (event: { clientX: number; clientY: number }): Point | null => {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return null;
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [BASELINE + (local.y - PAD) / SCALE, HALF_WIDTH - (local.x - PAD) / SCALE];
  };
  // The setup on screen: the user's, or the default the server chose for this shot.
  const shown: Setup | null = setup ?? (data ? data.setup : null);
  const teammateNumbers = fixedNumbers ?? (shown ? numbersFor(shown.teammates, shooterNumber) : [2, 3, 4, 5]);
  const numberOf = (index: number) => index === 0 ? shooterNumber : teammateNumbers[index - 1];
  // Give the ball to another player where they stand: they become the shooter, the old shooter takes his spot, and so do their defenders.
  const chooseShooter = (number: number) => {
    const spot = teammateNumbers.indexOf(number);
    if (!shown || number === shooterNumber || spot < 0) return;
    const teammates = [...shown.teammates]; const defenders = [...shown.defenders]; const numbers = [...teammateNumbers];
    const ball = teammates[spot];
    teammates[spot] = shot; numbers[spot] = shooterNumber;
    [defenders[0], defenders[spot + 1]] = [defenders[spot + 1], defenders[0]];
    setShot(ball); setSetup({ teammates, defenders }); setFixedNumbers(numbers); setShooterNumber(number);
    // A new shooter changes the whole plan: start again from the model, then edit.
    setCustomRoles(null);
  };
  const moveShot = (point: Point) => {
    const next = clampPoint(point);
    setShot(next);
    // Once the setup is edited, the shooter's defender follows the shooter.
    if (setup) setSetup({ ...setup, defenders: [toward(next, [HOOP_X, 0], 1.2), ...setup.defenders.slice(1)] });
  };
  // The drag lives in a ref so fast pointer events never read a stale state; the state only redraws.
  const dragRef = useRef<Drag | null>(null);
  const updateDrag = (next: Drag | null) => { dragRef.current = next; setDrag(next); };
  const startDrag = (event: ReactPointerEvent, kind: Drag["kind"], index: number, point: Point) => {
    event.stopPropagation();
    svgRef.current?.setPointerCapture(event.pointerId);
    moved.current = false; pressedHandle.current = true;
    updateDrag({ kind, index, point });
  };
  const moveDrag = (event: ReactPointerEvent) => {
    const current = dragRef.current;
    if (!current) return;
    const point = courtPoint(event);
    if (point) { moved.current = true; updateDrag({ ...current, point: clampPoint(point) }); }
  };
  const endDrag = (event: ReactPointerEvent) => {
    const current = dragRef.current;
    if (!current) return;
    const point = courtPoint(event);
    const final = point && moved.current ? clampPoint(point) : current.point;
    updateDrag(null);
    if (!moved.current || !shown) return;
    if (current.kind === "shooter") { moveShot(final); return; }
    const next: Setup = { teammates: [...shown.teammates], defenders: [...shown.defenders] };
    if (current.kind === "teammate") {
      // Their defender comes along, keeping the same gap.
      const from = shown.teammates[current.index];
      const guard = shown.defenders[current.index + 1];
      next.teammates[current.index] = final;
      next.defenders[current.index + 1] = clampPoint([guard[0] + final[0] - from[0], guard[1] + final[1] - from[1]]);
    } else next.defenders[current.index] = final;
    if (!fixedNumbers) setFixedNumbers(teammateNumbers);
    setSetup(next);
  };
  const clickCourt = (event: React.MouseEvent<SVGSVGElement>) => {
    // A click on a player, or one that ends a drag, is not a new shot.
    if (pressedHandle.current) { pressedHandle.current = false; return; }
    const point = courtPoint(event);
    if (point && point[0] >= BASELINE && point[0] <= 0 && Math.abs(point[1]) <= HALF_WIDTH) moveShot(point);
  };
  const at = (kind: Drag["kind"], index: number, point: Point): Point => drag && drag.kind === kind && drag.index === index ? drag.point : point;

  const step = data?.heatmap.step ?? 0.28;
  // Every miss the heatmap is built from.
  const origins = useMemo(() => data?.evidence.origins ?? [], [data]);
  // The landing spot with the most mass, smoothed over its neighbors so a single noisy cell does not win.
  const peak = useMemo(() => {
    if (data?.peak) return data.peak;
    const cells = data?.heatmap.cells ?? [];
    let best: Point | null = null; let bestValue = -1;
    for (const [x, y] of cells) {
      const value = cells.reduce((sum, [ox, oy, ov]) => sum + (Math.hypot(ox - x, oy - y) <= 0.8 ? ov : 0), 0);
      if (value > bestValue) { bestValue = value; best = [x, y]; }
    }
    return best;
  }, [data]);
  const planOption = data?.options.find((option) => option.rebounders === data.rebounders);
  const selected = (customRoles && data?.custom) || planOption;
  const shownRoles: ShotMapRole[] = customRoles ?? data?.attackers.map((player) => player.role) ?? [];
  const setRole = (index: number, role: ShotMapRole) => {
    if (!shownRoles.length) return;
    const next = [...shownRoles]; next[index] = role; setCustomRoles(next);
  };
  // A role the run cannot complete still shows the move as far as it gets, and how much closer the start would need to be.
  const shortOfRole = (index: number): string | null => {
    const player = data?.attackers[index];
    if (!player || player.role !== shownRoles[index]) return null;
    const rim = Math.hypot(player.end[0] - HOOP_X, player.end[1]);
    const depth = player.end[0] - HOOP_X;
    const step = player.shooter ? " The shooter only takes a step or two after the shot: move the shot instead." : "";
    const m = (value: number) => `${(Math.ceil(value * 10) / 10).toFixed(1)}m`;
    if (player.role === "retreat" && depth < BACK_LINE_M - 0.05) return `Doesn't get back in time: stops ${m(BACK_LINE_M - depth)} short of the 6.75m line. Start them about ${m(BACK_LINE_M - depth)} further up the court and they make it.${step}`;
    if (player.role === "rebound" && rim > CRASH_LINE_M + 0.05) return `Doesn't reach the rim in time: stops ${m(rim - CRASH_LINE_M)} outside the 4m line. Start them about ${m(rim - CRASH_LINE_M)} closer and they make it.${step}`;
    if (player.role === "hold" && rim < CRASH_LINE_M - 0.05) return `Can't get out to a long rebound in time: stops ${m(CRASH_LINE_M - rim)} inside the 4m line.${step}`;
    if (player.role === "hold" && depth > BACK_LINE_M + 0.05) return `Can't come in to a long rebound in time: stops ${m(depth - BACK_LINE_M)} behind the 6.75m line.${step}`;
    return null;
  };
  const recommended = data?.options.find((option) => option.rebounders === data.recommendedRebounders);
  // Per 100 misses: points the offensive rebounds bring, points the rival scores in transition, and the net.
  const gained = (option: ShotMapOption) => 100 * option.offensiveReboundChance * (data?.reboundValue ?? 1.12);
  const conceded = (option: ShotMapOption) => 100 * (option.transitionPointsPerMiss ?? 0);
  const shooterPoint = at("shooter", 0, shot);
  const choose = (count: number) => { setCustomRoles(null); setRebounders(count === data?.recommendedRebounders ? null : count); };
  const best = data?.options.find((option) => option.rebounders === data.bestNetRebounders);
  const shooterRole = !data ? "" : data.shot.shooterCanGetBack
    ? "The shooter gets back."
    : data.options.some((option) => option.rebounders === 0)
      ? "The shooter holds."
      : "The shooter is already at the rim.";
  // Why not a number that scores more: worded as Real play words it.
  const reason = !data || !recommended || !best || best.rebounders === recommended.rebounders ? ""
    : best.back === 0 && (best.netPointsPerMiss ?? 0) - (recommended.netPointsPerMiss ?? 0) > 0.005
      ? `${best.rebounders} scores more, but leaves nobody back.`
      : data.evidenceCap != null && best.rebounders > data.evidenceCap
        ? `${best.rebounders} scores more, but too few real plays to price it.`
        : recommended.rebounders >= 2 && recommended.rebounders <= 3
          ? `${best.rebounders} scores the same within half a point; the games back 2 or 3.`
          : `${best.rebounders} scores within half a point, with more players off balance.`;

  return <div className="shotmap-layout">
    <aside className="shotmap-panel panel">
      <div className="shotmap-panel-body">
        <header className="shotmap-setup-heading">
          <h2>Your setup</h2>
          {data ? <p><b>{regionName(data.shot.region)}</b> · {data.shot.distance.toFixed(1)}m · ball at the rim in {data.shot.flightS.toFixed(1)}s</p> : <p>Click to place the shot.</p>}
        </header>
        <div className="shotmap-setup-foot">
          {setup && <button type="button" className="reset-recommendation shotmap-reset" onClick={() => { setSetup(null); setFixedNumbers(null); setShooterNumber(1); setShot(DEFAULT_SHOT); setCustomRoles(null); }}>Reset</button>}
        </div>

        <div className="shotmap-control">
          <span>Who has the ball</span>
          <div className="shotmap-counts shotmap-shooter" role="group" aria-label="Who has the ball">
            {POSITIONS.map(([number, name]) => <button key={number} type="button" className={number === shooterNumber ? "active" : ""} aria-pressed={number === shooterNumber} onClick={() => chooseShooter(number)} title={`Give the ball to the ${number} (${name}) where they stand`}>
              <b>{number}</b><small>{name}</small>
            </button>)}
          </div>
        </div>

        <div className="shotmap-control">
          <span>Players at the rim, shooter included · net pts per 100 misses · % OR</span>
          <div className="shotmap-counts" role="group" aria-label="Players at the rim">
            {[0, 1, 2, 3, 4, 5].map((count) => {
              const option = data?.options.find((item) => item.rebounders === count);
              return <button key={count} type="button" disabled={!option} className={`${!customRoles && count === data?.rebounders ? "active" : ""} ${count === data?.recommendedRebounders ? "is-recommended" : ""}`} aria-pressed={!customRoles && count === data?.rebounders} onClick={() => choose(count)}
                title={option ? `${count} at the rim: +${gained(option).toFixed(0)} scored after OR, −${conceded(option).toFixed(0)} conceded in transition per 100 misses` : undefined}>
                <b>{count}</b>
                <small>{option?.netPointsPerMiss == null ? "—" : signed(100 * option.netPointsPerMiss)}{option && <><i> · </i>{Math.round(100 * option.offensiveReboundChance)}%</>}</small>
              </button>;
            })}
          </div>
          {data && recommended && !customRoles && <p className="shotmap-advice"><b>Recommended: {recommended.rebounders} at the rim, {recommended.back} back.</b> {shooterRole}{reason ? ` ${reason}` : ""}</p>}
        </div>

        {data && <div className="shotmap-control">
          <div className="shotmap-roles-head"><span>Who does what{customRoles ? " · your roles" : " · model plan"}</span>{customRoles && <button type="button" className="reset-recommendation" onClick={() => setCustomRoles(null)}>↺ Model plan</button>}</div>
          <div className="shotmap-roles">
            {shownRoles.map((role, index) => ({ role, index })).sort((a, b) => numberOf(a.index) - numberOf(b.index)).map(({ role, index }) => <div key={index} className="shotmap-role-row">
              <i>{numberOf(index)}</i>
              <div className="role-picker" role="group" aria-label={`Role for the ${numberOf(index)}`}>
                {(["rebound", "hold", "retreat"] as ShotMapRole[]).map((option) => {
                  const short = role === option ? shortOfRole(index) : null;
                  return <button key={option} type="button" className={`${role === option ? "active" : ""}${short ? " is-short" : ""}`} aria-pressed={role === option} title={short ?? undefined} onClick={() => setRole(index, option)}>{short ? "⚠ " : ""}{ROLE_NAMES[option]}</button>;
                })}
              </div>
            </div>)}
          </div>
        </div>}

        <div className="lab-detail-buttons shotmap-details" role="group" aria-label="More detail">
          <button type="button" aria-haspopup="dialog" title="How the Whiteboard plans the players and prices the plan" onClick={() => setHowOpen(true)}>+ How it is modeled</button>
        </div>
      </div>
    </aside>

    <section className={`shotmap-main panel ${pending ? "is-updating" : ""}`} aria-busy={pending}>
      {selected && <div className="shotmap-metrics">
        <div><span>Offensive rebound</span><strong>{percent(selected.offensiveReboundChance)}</strong></div>
        <div className="is-gained"><span>Scored after OR</span><strong>+{gained(selected).toFixed(0)}</strong><small>pts per 100 misses</small></div>
        <div className="is-conceded"><span>Conceded in transition</span><strong>−{conceded(selected).toFixed(0)}</strong><small>pts per 100 misses</small></div>
        <div className="is-net"><span>Net</span><strong>{selected.netPointsPerMiss === null ? "—" : signed(100 * selected.netPointsPerMiss)}</strong><small>pts per 100 misses</small></div>
        {data && <div className="is-sample" title="The heatmap comes only from real misses shot this close to your shot; the closest count a little more. The shaded zone and the dots on the setup court show where they were shot from."><span>Sample</span><strong>{data.evidence.usedShots ?? data.evidence.nearbyShots}</strong><small>real misses within {(data.evidence.radiusM ?? 2.5).toFixed(1)}m{(data.evidence.radiusM ?? 2.5) > 2.55 ? " · nearest 20" : ""}</small></div>}
      </div>}
      <header className="shotmap-court-heading shotmap-pair-heading">
        <div><h2>Your setup</h2><p>at the shot · click to move the shot, drag any player</p></div>
        <div><h2>Ideal positioning</h2><p>{pending ? "Recalculating…" : "when the ball reaches the rim"}</p></div>
      </header>
      <div className="shotmap-pair">
        <svg ref={svgRef} className="shotmap-svg shotmap-setup is-editable" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Half court setup at release: drag the players, click to move the shot" onClick={clickCourt} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <Court id="shotmap-setup">
            {/* The misses the heatmap is built from, where they were shot: a faint zone, and a dot each, stronger the more they count. */}
            {origins.length > 0 && <g pointerEvents="none" clipPath="url(#shotmap-setup-clip)">
              <g filter="url(#shotmap-origin-blur)">{origins.map(([x, y, weight], index) => <circle key={index} cx={sy(y)} cy={sx(x)} r={0.9 * SCALE} fill="#9fb3c8" opacity={0.07 * weight} />)}</g>
              {origins.map(([x, y, weight], index) => <circle key={index} cx={sy(y)} cy={sx(x)} r={2.6} fill="#c9d3de" opacity={0.15 + 0.55 * weight} />)}
            </g>}
            {/* The shot to the rim, then a soft lob from the rim to where each of those misses was rebounded:
                a faint glow and a dot each, as soft as the shot zone, stronger the closer the shot. */}
            {origins.length > 0 && <g pointerEvents="none" fill="none">
              <path d={arc([sy(shot[1]), sx(shot[0])], [sy(0), sx(HOOP_X)], 0.2)} stroke="#ff9a6b" strokeWidth={1.6} strokeDasharray="5 5" opacity={0.5} />
              <g filter="url(#shotmap-lob-blur)">{origins.map(([, , weight, rx, ry], index) => <path key={index} d={lob([sy(0), sx(HOOP_X)], [sy(ry), sx(rx)], 0.45)} stroke="#ffb48a" strokeWidth={0.9} opacity={0.06 + 0.24 * weight} />)}</g>
              <g filter="url(#shotmap-origin-blur)">{origins.map(([, , weight, rx, ry], index) => <circle key={index} cx={sy(ry)} cy={sx(rx)} r={0.7 * SCALE} fill="#ff9a6b" opacity={0.08 * weight} />)}</g>
              {origins.map(([, , weight, rx, ry], index) => <circle key={index} cx={sy(ry)} cy={sx(rx)} r={2.4} fill="#ffc6a6" opacity={0.15 + 0.5 * weight} />)}
            </g>}
          </Court>
          <defs>
            <filter id="shotmap-origin-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9" /></filter>
            <filter id="shotmap-lob-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="0.6" /></filter>
          </defs>
          {shown?.defenders.map((point, index) => {
            const place = at("defender", index, point);
            return <rect key={index} className="shotmap-handle" x={sy(place[1]) - 7} y={sx(place[0]) - 7} width={14} height={14} rx={3} fill={DEFENSE} stroke="#fff" strokeWidth={1.5} onPointerDown={(event) => startDrag(event, "defender", index, point)}>
              <title>{index === 0 ? "Shooter's defender" : `Defender on the ${numberOf(index)}`}</title>
            </rect>;
          })}
          {shown?.teammates.map((point, index) => {
            const place = at("teammate", index, point);
            return <g key={index} className="shotmap-handle" onPointerDown={(event) => startDrag(event, "teammate", index, point)}>
              <title>{`The ${teammateNumbers[index]}`}</title>
              <circle cx={sy(place[1])} cy={sx(place[0])} r={11} fill={SETUP_ATTACK} stroke="#fff" strokeWidth={1.6} />
              <text x={sy(place[1])} y={sx(place[0]) + 4.5} textAnchor="middle" className="shotmap-player-number">{teammateNumbers[index]}</text>
            </g>;
          })}
          <g className="shotmap-handle" onPointerDown={(event) => startDrag(event, "shooter", 0, shot)}>
            <title>{`Shooter, the ${shooterNumber}: drag to move the shot`}</title>
            <circle cx={sy(shooterPoint[1])} cy={sx(shooterPoint[0])} r={11} fill={SETUP_ATTACK} stroke="#fff" strokeWidth={2.5} />
            <text x={sy(shooterPoint[1])} y={sx(shooterPoint[0]) + 4.5} textAnchor="middle" className="shotmap-player-number">{shooterNumber}</text>
            <Ball x={sy(shooterPoint[1]) + 15} y={sx(shooterPoint[0]) - 15} />
          </g>
        </svg>
      <svg className="shotmap-svg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Half court: landing heatmap and attacker routes on the modeled best response">
        <defs>
          <filter id="shotmap-blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3" /></filter>
          {(Object.keys(ROLE_COLORS) as ShotMapRole[]).map((role) => <marker key={role} id={`shotmap-arrow-${role}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill={ROLE_COLORS[role]} /></marker>)}
        </defs>
        <Court id="shotmap-ideal">
          <g clipPath="url(#shotmap-ideal-clip)"><g filter="url(#shotmap-blur)">
            {data?.heatmap.cells.map(([x, y, value], index) => <rect key={index} x={sy(y + step / 2)} y={sx(x - step / 2)} width={step * SCALE + 0.5} height={step * SCALE + 0.5} fill={heatColor(value)} opacity={0.1 + 0.75 * Math.pow(value, 0.8)} />)}
          </g></g>
        </Court>
        {data?.defenders.map((player, index) => {
          // Drawn clear of any attacker's dot, so a defender tight on their man still shows beside them.
          const place = visibleBeside(player.end, data.attackers.map(item => item.end));
          return <g key={`d${index}`}>
            <title>{index === 0 ? "Shooter's defender" : `Defender on the ${numberOf(index)}`}</title>
            <rect x={sy(place[1]) - 7} y={sx(place[0]) - 7} width={14} height={14} rx={3} fill={DEFENSE} stroke="#fff" strokeWidth={1.5} />
          </g>;
        })}
        {data?.attackers.map((player, index) => <g key={index}>
          <title>{`${player.shooter ? `Shooter, the ${numberOf(index)}` : `The ${numberOf(index)}`}: ${player.job ? JOB_NAMES[player.job] : ROLE_NAMES[player.role]}, ${distance(player.start, player.end).toFixed(1)}m`}</title>
          <circle cx={sy(player.start[1])} cy={sx(player.start[0])} r={6} fill={ROLE_COLORS[player.role]} opacity={0.3} />
          {player.shooter && <Ball x={sy(player.start[1]) + 12} y={sx(player.start[0]) - 12} faded />}
          <Arrow from={player.start} to={player.end} color={ROLE_COLORS[player.role]} dashed={player.role === "retreat" ? "3 6" : "9 6"} marker={`shotmap-arrow-${player.role}`} />
          <circle cx={sy(player.end[1])} cy={sx(player.end[0])} r={11} fill={ROLE_COLORS[player.role]} stroke={player.shooter ? "#fff" : "#090b0f"} strokeWidth={player.shooter ? 2.5 : 1.6} />
          <text x={sy(player.end[1])} y={sx(player.end[0]) + 4.5} textAnchor="middle" className="shotmap-player-number">{numberOf(index)}</text>
        </g>)}
        {peak && <g className="shotmap-peak" pointerEvents="none">
          <circle cx={sy(peak[1])} cy={sx(peak[0])} r={19} />
          <text x={sy(peak[1])} y={sx(peak[0]) - 24} textAnchor="middle">most likely</text>
        </g>}
      </svg>
      </div>
      {error && <p className="shotmap-error" role="alert">{error}</p>}
    </section>
    {howOpen && <DetailsDialog title="How it is modeled" onClose={closeHow} wide={false}>
      <div className="lab-dialog-body shotmap-how-body">
        <span className="eyebrow">Whiteboard</span><h2>How it is modeled</h2>
        <p>A modeled counterfactual for a generic shot, not an observed play. Each player gets as far as the ball's flight allows, going round the defenders in the way, as in Real play. Defenders notice their attacker move a moment late and close towards the spot between him and the rim while the ball flies, the rule fitted on real matchups; two defenders stay at least 1m apart. The most likely spot goes to the nearest teammate who gets there in time; the other rebounders spread over the heat, at least 1.5m apart, never behind the rim, without crossing paths. The chosen spots go to whoever wins most rebound with them and, when that is about even, to the shortest runs, so the nearest players fill the heat; the same applies when you set the roles yourself. Long rebound players move to a spot 4.5-6m out. The rebound chance is anchored to the data: with two at the rim it is the observed rate for this kind of shot, and each extra player up to three adds what one more crasher adds in the games (22.6% with 0-1, 33.3% with 2, 42.7% with 3 or more). The games barely show four, so a fourth or fifth adds only what the contest gives them. Transition points are what rivals scored after defensive rebounds with as many crashers and players back. Recommended, as in Real play: the plan worth most net points per 100 misses that keeps one player back and has at most three at the rim; among plans within half a point, the fewest at the rim.</p>
      </div>
    </DetailsDialog>}
  </div>;
}
