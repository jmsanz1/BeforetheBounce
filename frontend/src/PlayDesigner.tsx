import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AnalysisPayload, Point, StrategyProfile } from "./types";
import { BASELINE, HOOP_X } from "./court";
import ReboundCanvas from "./ReboundCanvas";

const SCALE = 34;
const sx = (x: number) => 48 + (x - BASELINE) * SCALE;
const sy = (y: number) => 305 - y * SCALE;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const surname = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;
const pct = (value: number) => `${Math.round(value * 100)}%`;
const COURT_MARGIN = 0.15;
// Mirrors clear_of_the_rim in the backend: nobody waits for a rebound under the
// basket or behind it, so the live drag preview must not show it either.
const RIM_KEEP_OUT = 1.25;
const LANE_HALF_WIDTH = 2.45;
function clearOfTheRim(point: Point): Point {
  let [x, y] = point;
  if (x < HOOP_X && Math.abs(y) < LANE_HALF_WIDTH) x = HOOP_X;
  const offsetX = x - HOOP_X;
  const gap = Math.hypot(offsetX, y);
  if (gap >= RIM_KEEP_OUT) return [x, y];
  if (gap <= 1e-6) return [HOOP_X + RIM_KEEP_OUT, y];
  const scale = RIM_KEEP_OUT / gap;
  return [HOOP_X + offsetX * scale, y * scale];
}
const STRATEGIES: { id: StrategyProfile; label: string; detail: string }[] = [
  { id: "aggressive", label: "Aggressive", detail: "5 crash · no safety" },
  { id: "balanced", label: "Balanced", detail: "2 crash · 2 back" },
  { id: "defensive", label: "Defensive", detail: "1 crash · 4 back" },
];

function closeoutPosition(shooter: Point, preferred: Point, shooterGap: number, hoopGap: number): Point {
  const preferredInside = preferred[0] >= BASELINE + COURT_MARGIN
    && preferred[0] <= -COURT_MARGIN
    && Math.abs(preferred[1]) <= 7.62 - COURT_MARGIN;
  if (preferredInside) return clearOfTheRim(preferred);

  const dx = HOOP_X - shooter[0];
  const dy = -shooter[1];
  const centreGap = Math.hypot(dx, dy);
  const direction: Point = centreGap > 0 ? [dx / centreGap, dy / centreGap] : [1, 0];
  const candidates: Point[] = [];
  if (centreGap > 0 && Math.abs(shooterGap - hoopGap) <= centreGap && centreGap <= shooterGap + hoopGap) {
    const along = (shooterGap ** 2 - hoopGap ** 2 + centreGap ** 2) / (2 * centreGap);
    const height = Math.sqrt(Math.max(shooterGap ** 2 - along ** 2, 0));
    const centre: Point = [shooter[0] + along * direction[0], shooter[1] + along * direction[1]];
    candidates.push(
      [centre[0] - height * direction[1], centre[1] + height * direction[0]],
      [centre[0] + height * direction[1], centre[1] - height * direction[0]],
    );
  }
  const compromise = clamp((shooterGap + centreGap - hoopGap) / 2, 0, centreGap);
  candidates.push([shooter[0] + compromise * direction[0], shooter[1] + compromise * direction[1]]);
  const inside = candidates.filter((point) => point[0] >= BASELINE + COURT_MARGIN && point[0] <= -COURT_MARGIN && Math.abs(point[1]) <= 7.62 - COURT_MARGIN);
  const available: Point[] = inside.length ? inside : [[
    clamp(preferred[0], BASELINE + COURT_MARGIN, -COURT_MARGIN),
    clamp(preferred[1], -7.62 + COURT_MARGIN, 7.62 - COURT_MARGIN),
  ]];
  return clearOfTheRim(available.reduce((best, candidate) => {
    const score = (point: Point) => {
      const shooterError = Math.hypot(point[0] - shooter[0], point[1] - shooter[1]) - shooterGap;
      const hoopError = Math.hypot(point[0] - HOOP_X, point[1]) - hoopGap;
      const directionError = Math.hypot(point[0] - preferred[0], point[1] - preferred[1]);
      return shooterError ** 2 + hoopError ** 2 + 0.0025 * directionError ** 2;
    };
    return score(candidate) < score(best) ? candidate : best;
  }));
}

function followingDefenderPosition(attacker: Point, defender: Point, target: Point): Point {
  const originalHoopDistance = Math.max(Math.hypot(attacker[0] - HOOP_X, attacker[1]), 0.001);
  const targetHoopDistance = Math.hypot(target[0] - HOOP_X, target[1]);
  const scale = targetHoopDistance / originalHoopDistance;
  const originalRadial: Point = [
    (attacker[0] - HOOP_X) / originalHoopDistance,
    attacker[1] / originalHoopDistance,
  ];
  const originalTangent: Point = [-originalRadial[1], originalRadial[0]];
  const defenderFromHoop: Point = [defender[0] - HOOP_X, defender[1]];
  const radialComponent = defenderFromHoop[0] * originalRadial[0] + defenderFromHoop[1] * originalRadial[1];
  const tangentComponent = defenderFromHoop[0] * originalTangent[0] + defenderFromHoop[1] * originalTangent[1];
  const targetRadial: Point = targetHoopDistance > 0.001
    ? [(target[0] - HOOP_X) / targetHoopDistance, target[1] / targetHoopDistance]
    : originalRadial;
  const targetTangent: Point = [-targetRadial[1], targetRadial[0]];
  const lateralFactor = Math.abs(attacker[1]) > 0.75
    ? clamp(target[1] / attacker[1], -1, 1)
    : Math.hypot(target[0] - attacker[0], target[1] - attacker[1]) < 0.05
      ? 1
      : clamp(Math.abs(target[1]) / 7.62, 0, 1);
  const attackerGap = Math.hypot(defender[0] - attacker[0], defender[1] - attacker[1]) * scale;
  const hoopGap = Math.hypot(defender[0] - HOOP_X, defender[1]) * scale;
  const targetTangentComponent = scale * lateralFactor * tangentComponent;
  const attackerRadial = targetHoopDistance - Math.sqrt(Math.max(
    attackerGap ** 2 - targetTangentComponent ** 2,
    0,
  ));
  const hoopRadial = Math.sqrt(Math.max(
    hoopGap ** 2 - targetTangentComponent ** 2,
    0,
  ));
  const targetRadialComponent = 0.5 * (attackerRadial + hoopRadial);
  const preferred: Point = [
    HOOP_X + targetRadialComponent * targetRadial[0] + targetTangentComponent * targetTangent[0],
    targetRadialComponent * targetRadial[1] + targetTangentComponent * targetTangent[1],
  ];
  return closeoutPosition(target, preferred, attackerGap, hoopGap);
}

export default function PlayDesigner({
  data,
  pending,
  manualPositions,
  onCommit,
  onMovePlayer,
  strategyProfile,
  onStrategyProfile,
  onReset,
}: {
  data: AnalysisPayload;
  pending: boolean;
  manualPositions: Record<number, Point>;
  onCommit: (point: Point) => void;
  onMovePlayer: (id: number, point: Point) => void;
  strategyProfile: StrategyProfile | null;
  onStrategyProfile: (profile: StrategyProfile) => void;
  onReset: () => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const prefix = useId().replaceAll(":", "");
  const designer = data.designer;
  const [shooterDraft, setShooterDraft] = useState<Point>(designer?.requested ?? data.shotStart);
  const [dragState, setDragState] = useState<{ id: number; point: Point } | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<"edit" | "simulate">("edit");

  useEffect(() => {
    setShooterDraft(designer?.requested ?? data.shotStart);
  }, [data.shot.id, designer?.requested[0], designer?.requested[1], data.shotStart]);

  const shooter = useMemo(
    () => data.attackers.reduce((best, player) => {
      const distance = Math.hypot(player.start[0] - data.shotStart[0], player.start[1] - data.shotStart[1]);
      const bestDistance = Math.hypot(best.start[0] - data.shotStart[0], best.start[1] - data.shotStart[1]);
      return distance < bestDistance ? player : best;
    }, data.attackers[0]),
    [data],
  );
  if (!designer || !shooter) return null;

  const shooterPoint = dragState?.id === shooter.id ? dragState.point : shooterDraft;
  const pointFor = (id: number, fallback: Point): Point => dragState?.id === id ? dragState.point : fallback;
  const draggedAttacker = dragState
    ? data.attackers.find((player) => player.id === dragState.id && player.id !== shooter.id)
    : undefined;
  const draggedAttackerLink = draggedAttacker
    ? designer.defenderLinks.find((link) => link.attackerId === draggedAttacker.id)
    : undefined;
  const defenderPointFor = (id: number, fallback: Point): Point => {
    if (dragState?.id === id) return dragState.point;
    const followsDraggedAttacker = draggedAttackerLink?.defenderId === id
      && !designer.manualPlayerIds.includes(id)
      && !Object.prototype.hasOwnProperty.call(manualPositions, id);
    if (!followsDraggedAttacker || !draggedAttacker || !dragState) return fallback;
    return followingDefenderPosition(draggedAttacker.start, fallback, dragState.point);
  };

  const linkedDefender = data.defenders.find((player) => player.id === designer.linkedDefender.id);
  const draftHoopDistance = Math.hypot(shooterPoint[0] - HOOP_X, shooterPoint[1]);
  const draftScale = draftHoopDistance / Math.max(designer.linkedDefender.shooterHoopDistanceM, 0.001);
  const draftRadial: Point = draftHoopDistance > 0.001
    ? [(shooterPoint[0] - HOOP_X) / draftHoopDistance, shooterPoint[1] / draftHoopDistance]
    : [1, 0];
  const draftTangent: Point = [-draftRadial[1], draftRadial[0]];
  const originalShooterY = designer.linkedDefender.originalShooterYM;
  const atObservedRelease = Math.hypot(
    shooterPoint[0] - designer.baseline.point[0],
    shooterPoint[1] - designer.baseline.point[1],
  ) < 0.05;
  const draftLateralFactor = Math.abs(originalShooterY) > 0.75
    ? clamp(shooterPoint[1] / originalShooterY, -1, 1)
    : atObservedRelease
      ? 1
      : clamp(Math.abs(shooterPoint[1]) / 7.62, 0, 1);
  const draftShooterGap = designer.linkedDefender.distanceM * draftScale;
  const draftHoopGap = designer.linkedDefender.hoopDistanceM * draftScale;
  const draftTangentComponent = draftHoopDistance
    * designer.linkedDefender.tangentRatio
    * draftLateralFactor;
  const shooterRadial = draftHoopDistance - Math.sqrt(Math.max(
    draftShooterGap ** 2 - draftTangentComponent ** 2,
    0,
  ));
  const hoopRadial = Math.sqrt(Math.max(
    draftHoopGap ** 2 - draftTangentComponent ** 2,
    0,
  ));
  const draftRadialComponent = 0.5 * (shooterRadial + hoopRadial);
  const preferredDefender: Point = [
    HOOP_X + draftRadialComponent * draftRadial[0] + draftTangentComponent * draftTangent[0],
    draftRadialComponent * draftRadial[1] + draftTangentComponent * draftTangent[1],
  ];
  const linkedDefenderIsManual = designer.linkedDefender.manual
    || Object.prototype.hasOwnProperty.call(manualPositions, designer.linkedDefender.id);
  const displayDefender: Point | null = linkedDefender
    ? dragState?.id === linkedDefender.id
      ? dragState.point
      : linkedDefenderIsManual || Math.hypot(shooterPoint[0] - designer.requested[0], shooterPoint[1] - designer.requested[1]) < 0.001
        ? linkedDefender.start
        : closeoutPosition(
          shooterPoint,
          preferredDefender,
          draftShooterGap,
          draftHoopGap,
        )
    : null;
  const lateralShade = Math.abs(designer.linkedDefender.lateralFactor) < 0.05
    ? "centred"
    : designer.linkedDefender.lateralFactor > 0
      ? `${Math.round(Math.abs(designer.linkedDefender.lateralFactor) * 100)}% original-side shade`
      : `${Math.round(Math.abs(designer.linkedDefender.lateralFactor) * 100)}% mirrored shade`;
  const editedDelta = designer.expectedPoints.withOffensiveRebound - designer.baseline.withOffensiveRebound;
  const secondChanceShare = designer.expectedPoints.secondChanceAdded;
  const arc = Array.from({ length: 81 }, (_, index) => {
    const y = -6.6 + (13.2 * index) / 80;
    return [HOOP_X + Math.sqrt(6.75 ** 2 - y ** 2), y] as Point;
  });
  const points = (items: Point[]) => items.map((point) => `${sx(point[0])},${sy(point[1])}`).join(" ");

  const pointerPoint = (clientX: number, clientY: number): Point => {
    const svg = svgRef.current;
    if (!svg) return shooterPoint;
    const matrix = svg.getScreenCTM();
    if (!matrix) return shooterPoint;
    const pointer = svg.createSVGPoint();
    pointer.x = clientX;
    pointer.y = clientY;
    const local = pointer.matrixTransform(matrix.inverse());
    return [
      Math.round(clamp((local.x - 48) / SCALE + BASELINE, BASELINE, 0) * 1000) / 1000,
      Math.round(clamp((305 - local.y) / SCALE, -7.45, 7.45) * 1000) / 1000,
    ];
  };

  return <div className="play-designer" role="tabpanel" aria-label="Play designer">
    <section className="designer-court-panel">
      <header className="designer-heading">
        <div><span className="eyebrow">Interactive counterfactual</span><h2>{workspaceMode === "edit" ? "Drag any player to redesign the play" : "Test this positioning"}</h2></div>
        <div className="designer-heading-actions">
          <span>{designer.shotValue}PT · {data.shot.distanceM.toFixed(1)} m{designer.manualPlayerIds.length ? ` · ${designer.manualPlayerIds.length} manual` : ""}{designer.autoMovedDefenderIds.length ? ` · ${designer.autoMovedDefenderIds.length} following` : ""}</span>
          <button type="button" onClick={onReset}>Reset scenario</button>
        </div>
      </header>
      <div className="designer-strategy-bar">
        <div className="designer-strategies" role="group" aria-label="Coaching strategy">
          {STRATEGIES.map((strategy) => <button key={strategy.id} type="button" className={strategyProfile === strategy.id ? "active" : ""} aria-pressed={strategyProfile === strategy.id} onClick={() => onStrategyProfile(strategy.id)}><strong>{strategy.label}</strong><small>{strategy.detail}</small></button>)}
        </div>
        <button type="button" className={`designer-preview-toggle ${workspaceMode === "simulate" ? "active" : ""}`} onClick={() => setWorkspaceMode(mode => mode === "edit" ? "simulate" : "edit")}>{workspaceMode === "edit" ? "▶ Simulate" : "Edit positions"}</button>
      </div>
      {workspaceMode === "simulate" ? <div className="designer-simulation">
        <ReboundCanvas data={data} mode="simulation" compact />
        {pending && <div className="designer-pending" role="status">Recalculating the play…</div>}
      </div> : <div className="designer-court-stage">
        <svg
          ref={svgRef}
          viewBox="-5 -7 625 624"
          role="img"
          aria-label="Interactive half court. Drag the shooter to recalculate the recommended rebound positioning."
          onPointerMove={(event) => {
            if (!dragState) return;
            setDragState({ id: dragState.id, point: pointerPoint(event.clientX, event.clientY) });
          }}
          onPointerUp={(event) => {
            if (!dragState) return;
            const point = pointerPoint(event.clientX, event.clientY);
            const playerId = dragState.id;
            setDragState(null);
            if (playerId === shooter.id) {
              setShooterDraft(point);
              onCommit(point);
            } else {
              onMovePlayer(playerId, point);
            }
          }}
          onPointerCancel={() => setDragState(null)}
        >
          <defs>
            {data.attackers.map((player) => <marker key={player.id} id={`${prefix}-${player.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill={player.colour} /></marker>)}
            <filter id={`${prefix}-glow`}><feGaussianBlur stdDeviation="4" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            <clipPath id={`${prefix}-court`}><rect x={sx(BASELINE)} y={sy(7.62)} width={sx(0) - sx(BASELINE)} height={15.24 * SCALE} /></clipPath>
          </defs>
          <rect x={sx(BASELINE)} y={sy(7.62)} width={sx(0) - sx(BASELINE)} height={15.24 * SCALE} fill="#f4f2e9" />
          <g clipPath={`url(#${prefix}-court)`}>
            {data.surface.filter((cell) => cell[4]).map((cell, index) => <circle key={index} cx={sx(cell[0])} cy={sy(cell[1])} r={7} fill="#e87639" opacity={0.025 + cell[3] * 0.31} />)}
            <rect
              x={sx(designer.cell.center[0] - designer.cell.sizeM / 2)}
              y={sy(designer.cell.center[1] + designer.cell.sizeM / 2)}
              width={designer.cell.sizeM * SCALE}
              height={designer.cell.sizeM * SCALE}
              rx={4}
              fill="#ff7547"
              fillOpacity={0.11}
              stroke="#d65d35"
              strokeWidth={2}
              strokeDasharray="5 4"
            />
          </g>
          <g fill="none" stroke="#9aa19a" strokeWidth={2}>
            <path d={`M${sx(0)},${sy(7.62)} H${sx(BASELINE)} V${sy(-7.62)} H${sx(0)}`} />
            <path d={`M${sx(0)},${sy(7.62)} V${sy(-7.62)}`} />
            <circle cx={sx(0)} cy={sy(0)} r={1.8 * SCALE} />
            <rect x={sx(BASELINE)} y={sy(2.45)} width={sx(-8.525) - sx(BASELINE)} height={4.9 * SCALE} />
            <circle cx={sx(-8.525)} cy={sy(0)} r={1.8 * SCALE} />
            <polyline points={points(arc)} />
            <path d={`M${sx(BASELINE)},${sy(-6.6)}H${sx(arc[0][0])} M${sx(BASELINE)},${sy(6.6)}H${sx(arc[80][0])}`} />
            <path d={`M${sx(-13.2)},${sy(-0.9)}V${sy(0.9)}`} />
            <circle cx={sx(HOOP_X)} cy={sy(0)} r={7} stroke="#c77337" strokeWidth={3} />
          </g>

          <g opacity={0.55}>
            <circle cx={sx(designer.baseline.point[0])} cy={sy(designer.baseline.point[1])} r={13} fill="none" stroke="#4c5965" strokeWidth={2} strokeDasharray="4 4" />
            <text x={sx(designer.baseline.point[0])} y={sy(designer.baseline.point[1]) - 20} textAnchor="middle" fill="#53606b" fontSize={10} fontWeight={700}>OBSERVED</text>
          </g>

          {data.attackers.map((player, index) => {
            if (player.id === shooter.id) return null;
            const start = pointFor(player.id, player.start);
            const route = player.active || player.action === "retreat" ? [start, player.end] : [];
            return <g
              key={player.id}
              className="draggable-player"
              onPointerDown={(event) => {
                event.preventDefault();
                svgRef.current?.setPointerCapture(event.pointerId);
                setDragState({ id: player.id, point: start });
              }}
            >
              {player.active && <circle cx={sx(player.end[0])} cy={sy(player.end[1])} r={22} fill={player.colour} fillOpacity={0.13} stroke={player.colour} strokeWidth={1.5} />}
              {route.length > 1 && <polyline points={points(route)} fill="none" stroke={player.colour} strokeWidth={3} strokeDasharray={player.action === "retreat" ? "3 6" : "9 6"} markerEnd={`url(#${prefix}-${player.id})`} />}
              <circle cx={sx(start[0])} cy={sy(start[1])} r={14} fill={player.colour} stroke="#fff" strokeWidth={2} />
              <text x={sx(start[0])} y={sy(start[1]) + 5} textAnchor="middle" fill="#fff" fontSize={14} fontWeight={800}>{index + 1}</text>
              <text className="designer-player-label" x={sx(start[0])} y={sy(start[1]) - 21} textAnchor="middle">{surname(player.name)}</text>
            </g>;
          })}

          {data.defenders.filter((player) => player.id !== designer.linkedDefender.id).map((player) => {
            const start = defenderPointFor(player.id, player.start);
            return <g
              key={player.id}
              className="draggable-player draggable-defender"
              opacity={0.72}
              onPointerDown={(event) => {
                event.preventDefault();
                svgRef.current?.setPointerCapture(event.pointerId);
                setDragState({ id: player.id, point: start });
              }}
            >
              <rect x={sx(start[0]) - 9} y={sy(start[1]) - 9} width={18} height={18} rx={3} fill="#4f83af" stroke="#fff" strokeWidth={1.5} />
              <text className="designer-player-label defender-label" x={sx(start[0])} y={sy(start[1]) + 24} textAnchor="middle">{surname(player.name)}</text>
            </g>;
          })}
          {draggedAttacker && draggedAttackerLink && (() => {
            const defender = data.defenders.find((player) => player.id === draggedAttackerLink.defenderId);
            if (!defender || designer.manualPlayerIds.includes(defender.id)) return null;
            const defenderPoint = defenderPointFor(defender.id, defender.start);
            return <line
              x1={sx(dragState?.point[0] ?? draggedAttacker.start[0])}
              y1={sy(dragState?.point[1] ?? draggedAttacker.start[1])}
              x2={sx(defenderPoint[0])}
              y2={sy(defenderPoint[1])}
              stroke="#4c83b1"
              strokeWidth={2}
              strokeDasharray="4 4"
              opacity={0.72}
              pointerEvents="none"
            />;
          })()}
          {(shooter.active || shooter.action === "retreat") && Math.hypot(shooterPoint[0] - shooter.end[0], shooterPoint[1] - shooter.end[1]) > 0.05 && <>
            {shooter.active && <circle cx={sx(shooter.end[0])} cy={sy(shooter.end[1])} r={22} fill={shooter.colour} fillOpacity={0.13} stroke={shooter.colour} strokeWidth={1.5} />}
            <polyline points={points([shooterPoint, shooter.end])} fill="none" stroke={shooter.colour} strokeWidth={3} strokeDasharray={shooter.action === "retreat" ? "3 6" : "9 6"} markerEnd={`url(#${prefix}-${shooter.id})`} />
          </>}
          {displayDefender && <line x1={sx(shooterPoint[0])} y1={sy(shooterPoint[1])} x2={sx(displayDefender[0])} y2={sy(displayDefender[1])} stroke="#4c83b1" strokeWidth={2} strokeDasharray="4 4" />}

          <g
            className="draggable-shooter"
            transform={`translate(${sx(shooterPoint[0])} ${sy(shooterPoint[1])})`}
            onPointerDown={(event) => {
              event.preventDefault();
              svgRef.current?.setPointerCapture(event.pointerId);
              setDragState({ id: shooter.id, point: shooterPoint });
            }}
          >
            <circle r={23} fill={shooter.colour} fillOpacity={0.2} filter={`url(#${prefix}-glow)`} />
            <circle r={16} fill={shooter.colour} stroke="#fff" strokeWidth={3} />
            <path d="M-6,-2 L0,-8 L6,-2 M-6,3 L0,9 L6,3" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
            <rect x={-36} y={-43} width={72} height={19} rx={6} fill="#10151c" />
            <text y={-30} textAnchor="middle" fill="#fff" fontSize={10} fontWeight={800}>{surname(shooter.name)}</text>
          </g>
          {displayDefender && <g
            className="draggable-player draggable-defender"
            onPointerDown={(event) => {
              event.preventDefault();
              svgRef.current?.setPointerCapture(event.pointerId);
              setDragState({ id: designer.linkedDefender.id, point: displayDefender });
            }}
          >
            <rect x={sx(displayDefender[0]) - 11} y={sy(displayDefender[1]) - 11} width={22} height={22} rx={4} fill="#3978ad" stroke="#fff" strokeWidth={2} />
            <text className="designer-player-label defender-label" x={sx(displayDefender[0])} y={sy(displayDefender[1]) + 28} textAnchor="middle">{surname(designer.linkedDefender.name)}</text>
          </g>}
        </svg>
        <div className="designer-court-hint"><span>Drag any player · primary defenders follow automatically</span><span>{designer.linkedDefender.manual ? "Manual closeout" : `Closeout: ${surname(designer.linkedDefender.name)} · geometry ${Math.round(designer.linkedDefender.relativeScale * 100)}% · ${lateralShade}`}</span></div>
        {pending && <div className="designer-pending" role="status">Recalculating the play…</div>}
      </div>}
    </section>

    <aside className="designer-insights">
      <div className="designer-kpis">
        <div className="designer-score">
          <span className="eyebrow">Expected possession value</span>
          <div><strong>{designer.expectedPoints.withOffensiveRebound.toFixed(2)}</strong><small>points</small></div>
          <em className={editedDelta >= 0 ? "positive" : "negative"}>{editedDelta >= 0 ? "+" : ""}{editedDelta.toFixed(2)} vs observed play</em>
        </div>
        <div className="designer-score rebound-score">
          <span className="eyebrow">Expected rebound chance</span>
          <div><strong>{pct(designer.probabilities.offensiveRebound)}</strong><small>if the shot misses</small></div>
          <em>with this positioning</em>
        </div>
      </div>
      <div className="ep-breakdown">
        <div><span>Shot value only</span><strong>{designer.expectedPoints.withoutRebound.toFixed(2)}</strong></div>
        <div><span>Offensive-rebound value</span><strong>+{secondChanceShare.toFixed(2)}</strong></div>
        <div className="ep-total"><span>With positioning</span><strong>{designer.expectedPoints.withOffensiveRebound.toFixed(2)}</strong></div>
      </div>
      <div className="designer-probabilities">
        <div><span>P(make)</span><strong>{pct(designer.probabilities.make)}</strong><i style={{ width: pct(designer.probabilities.make) }} /></div>
        <div><span>Second-chance value</span><strong>+{secondChanceShare.toFixed(2)}</strong><i style={{ width: pct(Math.min(secondChanceShare / 0.4, 1)) }} /></div>
      </div>
      <p className="designer-method-note">Positioning is recalculated from the highlighted shot cell. The selected game is excluded from the estimate.</p>
    </aside>
  </div>;
}
