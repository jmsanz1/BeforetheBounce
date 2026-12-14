import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { loadShotMap } from "./api";
import { BASELINE, CORNER_Y, HALF_WIDTH, HOOP_X, THREE_RADIUS } from "./court";
import type { Point, ShotMapJob, ShotMapOption, ShotMapPayload, ShotMapRole } from "./types";

// Half court in meters, baseline on the left as in Real play.
const SCALE = 31;
const PAD = 12;
const LENGTH = -BASELINE;
const sx = (x: number) => PAD + (x - BASELINE) * SCALE;
const sy = (y: number) => PAD + (HALF_WIDTH - y) * SCALE;
const WIDTH = LENGTH * SCALE + 2 * PAD;
const HEIGHT = 2 * HALF_WIDTH * SCALE + 2 * PAD;
const DEFAULT_SHOT: Point = [HOOP_X + 7.3, 0];
const FREE_THROW_X = -8.525;
const BOARD_X = -13.2;

const ROLE_NAMES: Record<ShotMapRole, string> = { rebound: "Rebound", hold: "Hold", retreat: "Get back" };
// What each player is told, in a coach's words.
const JOB_NAMES: Record<ShotMapJob, string> = {
  peak: "Take the most likely spot",
  crash: "Crash and box out",
  balance: "Balance: long rebound, first back",
  step: "One step in, then hold",
  safety: "Get back",
};
const ROLE_COLORS: Record<ShotMapRole, string> = { rebound: "#e4572e", hold: "#c99a2e", retreat: "#3f9a6b" };
const SETUP_ATTACK = "#d1495b";
const DEFENSE = "#3d6d99";
const percent = (value: number) => `${Math.round(100 * value)}%`;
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
    return `${sx(HOOP_X + Math.sqrt(Math.max(0, THREE_RADIUS ** 2 - y ** 2)))},${sy(y)}`;
  }).join(" ");
  return <>
    <defs><clipPath id={`${id}-clip`}><rect x={sx(BASELINE)} y={sy(HALF_WIDTH)} width={LENGTH * SCALE} height={2 * HALF_WIDTH * SCALE} /></clipPath></defs>
    <rect x={sx(BASELINE)} y={sy(HALF_WIDTH)} width={LENGTH * SCALE} height={2 * HALF_WIDTH * SCALE} fill="#090b0f" />
    {children}
    <g fill="none" stroke="rgba(238,241,244,.55)" strokeWidth={1.5} clipPath={`url(#${id}-clip)`} pointerEvents="none">
      <rect x={sx(BASELINE)} y={sy(HALF_WIDTH)} width={LENGTH * SCALE} height={2 * HALF_WIDTH * SCALE} />
      <rect x={sx(BASELINE)} y={sy(2.45)} width={(FREE_THROW_X - BASELINE) * SCALE} height={4.9 * SCALE} />
      <circle cx={sx(FREE_THROW_X)} cy={sy(0)} r={1.8 * SCALE} />
      <polyline points={arc} />
      <path d={`M${sx(BASELINE)},${sy(CORNER_Y)}H${sx(cornerBreak)} M${sx(BASELINE)},${sy(-CORNER_Y)}H${sx(cornerBreak)}`} />
      <circle cx={sx(0)} cy={sy(0)} r={1.8 * SCALE} />
      <path d={`M${sx(BOARD_X)},${sy(-0.9)}V${sy(0.9)}`} />
      <circle cx={sx(HOOP_X)} cy={sy(0)} r={7} stroke="#ff7847" strokeWidth={3} />
    </g>
  </>;
}

function Arrow({ from, to, color, dashed, marker }: { from: Point; to: Point; color: string; dashed?: string; marker: string }) {
  if (distance(from, to) < 0.35) return null;
  return <line x1={sx(from[0])} y1={sy(from[1])} x2={sx(to[0])} y2={sy(to[1])} stroke={color} strokeWidth={2.75} strokeDasharray={dashed} strokeLinecap="round" markerEnd={`url(#${marker})`} />;
}

/**
 * Shot map: place the shot, and if you like every other player, at release.
 * Left: the setup, draggable. Right: where similar misses come down and where
 * each player gets to by the time the ball reaches the rim, attackers on the
 * modeled best response and defenders reacting to them. Not tied to any
 * tracked play.
 */
export default function ShotMap() {
  const [shot, setShot] = useState<Point>(DEFAULT_SHOT);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [rebounders, setRebounders] = useState<number | null>(null);
  const [data, setData] = useState<ShotMapPayload | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const moved = useRef(false);
  const pressedHandle = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true); setError("");
    loadShotMap(shot, setup, rebounders, controller.signal)
      .then((payload) => { setData(payload); setPending(false); })
      .catch((reason: Error) => { if (reason.name !== "AbortError") { setError(reason.message); setPending(false); } });
    return () => controller.abort();
  }, [shot, setup, rebounders]);

  const courtPoint = (event: { clientX: number; clientY: number }): Point | null => {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return null;
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [BASELINE + (local.x - PAD) / SCALE, HALF_WIDTH - (local.y - PAD) / SCALE];
  };
  // The setup on screen: the user's, or the default the server chose for this shot.
  const shown: Setup | null = setup ?? (data ? data.setup : null);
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
  const selected = data?.options.find((option) => option.rebounders === data.rebounders);
  const recommended = data?.options.find((option) => option.rebounders === data.recommendedRebounders);
  // Per 100 misses: points the offensive rebounds bring, points the rival scores in transition, and the net.
  const gained = (option: ShotMapOption) => 100 * option.offensiveReboundChance * (data?.reboundValue ?? 1.12);
  const conceded = (option: ShotMapOption) => 100 * (option.transitionPointsPerMiss ?? 0);
  const shooterPoint = at("shooter", 0, shot);
  const choose = (count: number) => setRebounders(count === data?.recommendedRebounders ? null : count);
  const best = data?.options.find((option) => option.rebounders === data.bestNetRebounders);
  const shooterRole = !data ? "" : data.shot.shooterCanGetBack
    ? "The shooter gets back."
    : data.options.some((option) => option.rebounders === 0)
      ? "The shooter holds."
      : "The shooter is already at the rim.";
  const reason = !data || !recommended || !best || best.rebounders === recommended.rebounders ? ""
    : best.back === 0 && (best.netPointsPerMiss ?? 0) - (recommended.netPointsPerMiss ?? 0) >= 0.02
      ? `${best.rebounders} scores more but leaves nobody back.`
      : `${best.rebounders} scores within 2 points, with more players off balance.`;

  return <div className="shotmap-layout">
    <aside className="shotmap-panel panel">
      <div className="shotmap-panel-body">
        <header className="shotmap-setup-heading">
          <h2>Your setup</h2>
          {data ? <p><b>{regionName(data.shot.region)}</b> · {data.shot.distance.toFixed(1)}m · ball at the rim in {data.shot.flightS.toFixed(1)}s</p> : <p>Click to place the shot.</p>}
        </header>
        <svg ref={svgRef} className="shotmap-svg shotmap-setup is-editable" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Half court setup at release: drag the players, click to move the shot" onClick={clickCourt} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <Court id="shotmap-setup" />
          {shown?.defenders.map((point, index) => {
            const place = at("defender", index, point);
            return <rect key={index} className="shotmap-handle" x={sx(place[0]) - 9} y={sy(place[1]) - 9} width={18} height={18} rx={3} fill={DEFENSE} stroke="#fff" strokeWidth={1.5} onPointerDown={(event) => startDrag(event, "defender", index, point)}>
              <title>{index === 0 ? "Shooter's defender" : `Defender on player ${index + 1}`}</title>
            </rect>;
          })}
          {shown?.teammates.map((point, index) => {
            const place = at("teammate", index, point);
            return <g key={index} className="shotmap-handle" onPointerDown={(event) => startDrag(event, "teammate", index, point)}>
              <title>{`Player ${index + 2}`}</title>
              <circle cx={sx(place[0])} cy={sy(place[1])} r={15} fill={SETUP_ATTACK} stroke="#fff" strokeWidth={2} />
              <text x={sx(place[0])} y={sy(place[1]) + 6} textAnchor="middle" className="shotmap-player-number">{index + 2}</text>
            </g>;
          })}
          <g className="shotmap-handle" onPointerDown={(event) => startDrag(event, "shooter", 0, shot)}>
            <title>Shooter: drag to move the shot</title>
            <circle cx={sx(shooterPoint[0])} cy={sy(shooterPoint[1])} r={15} fill={SETUP_ATTACK} stroke="#fff" strokeWidth={3.5} />
            <text x={sx(shooterPoint[0])} y={sy(shooterPoint[1]) + 6} textAnchor="middle" className="shotmap-player-number">1</text>
            <circle cx={sx(shooterPoint[0]) + 12} cy={sy(shooterPoint[1]) - 12} r={6} className="shotmap-ball" />
          </g>
        </svg>
        <div className="shotmap-setup-foot">
          <span>Click to move the shot, drag any player.</span>
          {setup && <button type="button" className="reset-recommendation shotmap-reset" onClick={() => setSetup(null)}>Reset</button>}
        </div>

        <div className="shotmap-control">
          <span>Players at the rim, shooter included</span>
          <div className="shotmap-counts" role="group" aria-label="Players at the rim">
            {[0, 1, 2, 3, 4, 5].map((count) => {
              const option = data?.options.find((item) => item.rebounders === count);
              return <button key={count} type="button" disabled={!option} className={`${count === data?.rebounders ? "active" : ""} ${count === data?.recommendedRebounders ? "is-recommended" : ""}`} aria-pressed={count === data?.rebounders} onClick={() => choose(count)}
                title={option ? `${count} at the rim: +${gained(option).toFixed(0)} scored after OR, −${conceded(option).toFixed(0)} conceded in transition per 100 misses` : undefined}>
                <b>{count}</b>
                <small>{option?.netPointsPerMiss == null ? "—" : signed(100 * option.netPointsPerMiss)}</small>
              </button>;
            })}
          </div>
          {data && recommended && <p className="shotmap-advice"><b>Recommended: {recommended.rebounders} at the rim, {recommended.back} back.</b> {shooterRole}{reason ? ` ${reason}` : ""}</p>}
        </div>

        <details className="shotmap-how">
          <summary>How it is modeled</summary>
          <p>A modeled counterfactual for a generic shot, not an observed play. Each player gets as far as the ball's flight allows, and defenders react to their attacker. The most likely spot goes to the nearest teammate who gets there in time; the other rebounders spread over the heat, never behind the rim, without crossing paths. Hold players move to a balance spot 4.5-6m out. The rebound chance is anchored to the data: with two at the rim it is the observed rate for this kind of shot, and each extra player adds what one more crasher adds in the data. Transition points are what rivals scored after defensive rebounds with as many crashers and players back. Recommended: the fewest players at the rim within 2 points per 100 misses of the best plan that keeps one player back.</p>
        </details>
      </div>
    </aside>

    <section className={`shotmap-main panel ${pending ? "is-updating" : ""}`} aria-busy={pending}>
      {selected && <div className="shotmap-metrics">
        <div><span>Offensive rebound</span><strong>{percent(selected.offensiveReboundChance)}</strong></div>
        <div className="is-gained"><span>Scored after OR</span><strong>+{gained(selected).toFixed(0)}</strong><small>pts per 100 misses</small></div>
        <div className="is-conceded"><span>Conceded in transition</span><strong>−{conceded(selected).toFixed(0)}</strong><small>pts per 100 misses</small></div>
        <div className="is-net"><span>Net</span><strong>{selected.netPointsPerMiss === null ? "—" : signed(100 * selected.netPointsPerMiss)}</strong><small>pts per 100 misses</small></div>
      </div>}
      <header className="shotmap-court-heading">
        <h2>Ideal positioning</h2>
        <p>{pending ? "Recalculating…" : "Where each player should be when the ball reaches the rim."}</p>
      </header>
      <svg className="shotmap-svg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Half court: landing heatmap and attacker routes on the modeled best response">
        <defs>
          <filter id="shotmap-blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3" /></filter>
          {(Object.keys(ROLE_COLORS) as ShotMapRole[]).map((role) => <marker key={role} id={`shotmap-arrow-${role}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill={ROLE_COLORS[role]} /></marker>)}
        </defs>
        <Court id="shotmap-ideal">
          <g clipPath="url(#shotmap-ideal-clip)"><g filter="url(#shotmap-blur)">
            {data?.heatmap.cells.map(([x, y, value], index) => <rect key={index} x={sx(x - step / 2)} y={sy(y + step / 2)} width={step * SCALE + 0.5} height={step * SCALE + 0.5} fill={heatColor(value)} opacity={0.1 + 0.75 * Math.pow(value, 0.8)} />)}
          </g></g>
        </Court>
        {data?.defenders.map((player, index) => <g key={`d${index}`}>
          <title>{index === 0 ? "Shooter's defender" : `Defender on player ${index + 1}`}</title>
          <rect x={sx(player.end[0]) - 8} y={sy(player.end[1]) - 8} width={16} height={16} rx={3} fill={DEFENSE} stroke="#fff" strokeWidth={1.5} />
        </g>)}
        {data?.attackers.map((player, index) => <g key={index}>
          <title>{`${player.shooter ? "Shooter" : `Player ${index + 1}`}: ${player.job ? JOB_NAMES[player.job] : ROLE_NAMES[player.role]}, ${distance(player.start, player.end).toFixed(1)}m`}</title>
          <circle cx={sx(player.start[0])} cy={sy(player.start[1])} r={9} fill={ROLE_COLORS[player.role]} opacity={0.3} />
          <Arrow from={player.start} to={player.end} color={ROLE_COLORS[player.role]} dashed={player.role === "retreat" ? "3 6" : "9 6"} marker={`shotmap-arrow-${player.role}`} />
          <circle cx={sx(player.end[0])} cy={sy(player.end[1])} r={15} fill={ROLE_COLORS[player.role]} stroke={player.shooter ? "#fff" : "#090b0f"} strokeWidth={player.shooter ? 3.5 : 2} />
          <text x={sx(player.end[0])} y={sy(player.end[1]) + 6} textAnchor="middle" className="shotmap-player-number">{index + 1}</text>
        </g>)}
        {peak && <g className="shotmap-peak" pointerEvents="none">
          <circle cx={sx(peak[0])} cy={sy(peak[1])} r={19} />
          <text x={sx(peak[0])} y={sy(peak[1]) - 24} textAnchor="middle">most likely</text>
        </g>}
      </svg>
      {data && <ol className="shotmap-jobs">
        {data.attackers.map((player, index) => <li key={index}>
          <i style={{ background: ROLE_COLORS[player.role] }}>{index + 1}</i>
          {player.job ? JOB_NAMES[player.job] : ROLE_NAMES[player.role]}
        </li>)}
      </ol>}
      {error && <p className="shotmap-error" role="alert">{error}</p>}
    </section>
  </div>;
}
