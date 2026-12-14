import { surname } from "./names";
import { useId, useState } from "react";
import type { AnalysisPayload, Point } from "./types";
import { HOOP_X, BASELINE, displayPosition } from "./court";
import { observedRoute, routeLength } from "./observed";

const COURT_CENTRE_X = 482;
const COURT_SCALE = 31;
const SCALE_X = COURT_SCALE;
const SCALE_Y = COURT_SCALE;
const HALF_WIDTH = 7.62;
const BOARD_X = 13.2;
const FREE_THROW_X = 8.525;
const sx = (x: number) => COURT_CENTRE_X + x * SCALE_X;
const sy = (y: number) => 305 - y * SCALE_Y;
type LabelBox = { x: number; y: number; width: number; height: number };
const overlap = (a: LabelBox, b: LabelBox) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

export default function CourtOverview({ data, kind, pending = false }: { data: AnalysisPayload; kind: "actual" | "recommended"; pending?: boolean }) {
  const prefix = useId().replaceAll(":", "");
  const [showRealMovement, setShowRealMovement] = useState(false);
  const actual = kind === "actual";
  const orientation = data.orientation || 1;
  const present = (point: Point): Point => [orientation * point[0], orientation * point[1]];
  const pointX = (point: Point) => sx(present(point)[0]);
  const pointY = (point: Point) => sy(present(point)[1]);
  const line = (points: Point[]) => points.map(point => `${pointX(point)},${pointY(point)}`).join(" ");
  const routes = data.attackers.map(player => actual ? observedRoute(player.track, data.actualReboundTime) : player.action !== "hold" || Math.hypot(player.end[0] - player.start[0], player.end[1] - player.start[1]) > 0.1 ? [player.start, player.end] : []);
  const observedRoutes = data.attackers.map(player => observedRoute(player.track, data.actualReboundTime));
  const showObserved = !actual && showRealMovement && observedRoutes.some(route => route.length > 1);
  const courtMinX = -Math.abs(BASELINE);
  const courtMaxX = Math.abs(BASELINE);
  const halfCourtPadding = 15;
  const courtTop = sy(HALF_WIDTH);
  const courtBottom = sy(-HALF_WIDTH);
  const halfCourtWidth = sx(0) - sx(courtMinX);
  const recommendedViewBox = `${orientation > 0 ? sx(courtMinX) - halfCourtPadding : sx(0) - halfCourtPadding} ${courtTop - halfCourtPadding} ${halfCourtWidth + halfCourtPadding * 2} ${courtBottom - courtTop + halfCourtPadding * 2}`;
  const actualLabels = new Map<number, LabelBox>();

  if (actual) {
    const occupied: LabelBox[] = [
      ...data.attackers.map(player => {
        const point = present(displayPosition(data, player.name, player.start));
        return { x: sx(point[0]) - 17, y: sy(point[1]) - 17, width: 34, height: 34 };
      }),
      ...data.defenders.map(player => {
        const point = present(player.start);
        return { x: sx(point[0]) - 11, y: sy(point[1]) - 11, width: 22, height: 22 };
      }),
    ];
    data.attackers.forEach(player => {
      const point = present(displayPosition(data, player.name, player.start));
      const x = sx(point[0]); const y = sy(point[1]);
      const width = Math.max(48, (surname(player.name)?.length ?? 0) * 7 + 14); const height = 22;
      const candidates = [
        { x: x - width / 2, y: y - 43 }, { x: x - width / 2, y: y + 20 },
        { x: x + 20, y: y - 11 }, { x: x - width - 20, y: y - 11 },
        { x: x - width / 2, y: y - 67 }, { x: x - width / 2, y: y + 43 },
      ].map(box => ({ x: Math.max(34, Math.min(930 - width, box.x)), y: Math.max(42, Math.min(548, box.y)), width, height }));
      const score = (box: LabelBox) => occupied.reduce((total, other) => total + overlap(box, other), 0);
      const chosen = candidates.reduce((best, candidate) => score(candidate) < score(best) ? candidate : best);
      actualLabels.set(player.id, chosen); occupied.push(chosen);
    });
  }

  const basketGeometry = (side: -1 | 1) => {
    const baseline = side * Math.abs(BASELINE);
    const hoop = side * Math.abs(HOOP_X);
    const board = side * BOARD_X;
    const freeThrow = side * FREE_THROW_X;
    const cornerBreak = hoop - side * Math.sqrt(6.75 ** 2 - 6.6 ** 2);
    const arc = Array.from({ length: 81 }, (_, index) => {
      const y = -6.6 + 13.2 * index / 80;
      return [hoop - side * Math.sqrt(Math.max(0, 6.75 ** 2 - y ** 2)), y] as Point;
    });
    return { baseline, hoop, board, freeThrow, cornerBreak, arc };
  };
  const left = basketGeometry(-1);
  const right = basketGeometry(1);

  return (
    <figure aria-busy={pending} className={`tactical-sheet ${actual ? "observed-sheet" : "suggested-sheet"} ${pending ? "is-updating" : ""}`}>
      <figcaption className="sheet-heading">
        <h2>{actual ? "Real movement" : "Recommended positioning"}</h2>
        {!actual && <button type="button" className="movement-toggle" aria-pressed={showRealMovement} onClick={() => setShowRealMovement(value => !value)}>{showRealMovement ? "Hide real movement" : "Show real movement"}</button>}
        <p>{actual ? `Release to real rebound · ${data.actualReboundTime.toFixed(2)} s` : pending ? "Updating positions…" : `${data.metrics.crashers} to rebound · choose each role`}</p>
      </figcaption>
      <svg className="sheet-court" viewBox={actual ? "0 0 1000 610" : recommendedViewBox} preserveAspectRatio={actual ? "none" : "xMidYMid meet"} role="img" aria-label={actual ? "Full-court map of actual attacker tracking" : `${orientation > 0 ? "Left" : "Right"} half-court map of recommended attacker positions`}>
        <defs>
          {data.attackers.map(player => <marker key={player.id} id={`${prefix}-${player.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill={player.colour}/></marker>)}
          <clipPath id={`${prefix}-court`}><rect x={sx(courtMinX)} y={sy(HALF_WIDTH)} width={sx(courtMaxX) - sx(courtMinX)} height={HALF_WIDTH * 2 * SCALE_Y}/></clipPath>
        </defs>
        <rect x={sx(courtMinX)} y={sy(HALF_WIDTH)} width={sx(courtMaxX) - sx(courtMinX)} height={HALF_WIDTH * 2 * SCALE_Y} fill="#f6f5ed"/>
        {!actual && <g clipPath={`url(#${prefix}-court)`} opacity={showObserved ? 0.28 : 1}>{data.surface.filter(cell => cell[4]).map((cell, index) => {
          const point = present([cell[0], cell[1]]);
          return <circle key={index} cx={sx(point[0])} cy={sy(point[1])} r={7} fill="#ee9940" opacity={cell[3] * 0.34}/>;
        })}</g>}
        <g fill="none" stroke="#a4aaa2" strokeWidth={2}>
          <rect x={sx(courtMinX)} y={sy(HALF_WIDTH)} width={sx(courtMaxX) - sx(courtMinX)} height={HALF_WIDTH * 2 * SCALE_Y}/>
          <path d={`M${sx(0)},${sy(HALF_WIDTH)}V${sy(-HALF_WIDTH)}`}/>
          <ellipse cx={sx(0)} cy={sy(0)} rx={1.8 * SCALE_X} ry={1.8 * SCALE_Y}/>
          {[left, right].map((end, index) => <g key={index}>
            <rect x={Math.min(sx(end.baseline), sx(end.freeThrow))} y={sy(2.45)} width={Math.abs(sx(end.freeThrow) - sx(end.baseline))} height={4.9 * SCALE_Y}/>
            <ellipse cx={sx(end.freeThrow)} cy={sy(0)} rx={1.8 * SCALE_X} ry={1.8 * SCALE_Y}/>
            <polyline points={end.arc.map(point => `${sx(point[0])},${sy(point[1])}`).join(" ")}/>
            <path d={`M${sx(end.baseline)},${sy(-6.6)}H${sx(end.cornerBreak)} M${sx(end.baseline)},${sy(6.6)}H${sx(end.cornerBreak)}`}/>
            <path d={`M${sx(end.board)},${sy(-0.9)}V${sy(0.9)}`}/>
            <circle cx={sx(end.hoop)} cy={sy(0)} r={7} stroke="#c77337" strokeWidth={3}/>
          </g>)}
        </g>
        {data.defenders.map(player => {
          const point = present(player.start);
          return <rect key={player.id} x={sx(point[0]) - 8} y={sy(point[1]) - 8} width={16} height={16} rx={2} fill="#6f879c" opacity={showObserved ? 0.28 : 0.5}><title>{player.name} at release</title></rect>;
        })}
        {data.attackers.map((player, index) => {
          const route = routes[index]; const end = route.at(-1);
          const start = present(displayPosition(data, player.name, player.start));
          const shownEnd = end ? present(end) : null;
          const label = actualLabels.get(player.id);
          return <g key={player.id} opacity={showObserved ? 0.2 : 1}>
            <title>{player.name}: {actual ? route.length ? `${routeLength(route).toFixed(1)}m observed travel` : "Tracking unavailable" : player.active ? "Recommended rebound route" : player.action === "retreat" ? "Transition cover towards half court" : "Holds position"}</title>
            {!actual && player.active && shownEnd && <circle cx={sx(shownEnd[0])} cy={sy(shownEnd[1])} r={25} fill={player.colour} fillOpacity={0.14} stroke={player.colour} strokeWidth={2}/>}
            {route.length > 1 && <polyline points={line(route)} fill="none" stroke={player.colour} strokeWidth={3.5} strokeDasharray={actual ? undefined : player.action === "retreat" ? "3 6" : "9 6"} strokeLinejoin="round" strokeLinecap="round" markerEnd={`url(#${prefix}-${player.id})`}/>}
            {actual && shownEnd && <circle cx={sx(shownEnd[0])} cy={sy(shownEnd[1])} r={5} fill={player.colour}/>}
            <circle cx={sx(start[0])} cy={sy(start[1])} r={15} fill={player.colour} stroke="white" strokeWidth={2}/>
            {actual && label ? <>
              <line x1={sx(start[0])} y1={sy(start[1])} x2={label.x + label.width / 2} y2={label.y + label.height / 2} stroke="#657283" strokeWidth={1}/>
              <rect x={label.x} y={label.y} width={label.width} height={label.height} rx={5} fill="#07090d" fillOpacity={0.94} stroke="#343b46"/>
              <text x={label.x + label.width / 2} y={label.y + 15} textAnchor="middle" fill="#e9edf1" fontSize={11} fontWeight={650}>{surname(player.name)}</text>
            </> : !actual && <text x={sx(start[0])} y={sy(start[1]) + 6} textAnchor="middle" fill="white" fontSize={17} fontWeight={800}>{index + 1}</text>}
          </g>;
        })}
        {showObserved && <g className="real-movement-overlay">
          {observedRoutes.map((route, index) => {
            if (route.length < 2) return null;
            const player = data.attackers[index];
            const start = present(displayPosition(data, player.name, player.start));
            const end = present(route.at(-1)!);
            return <g key={player.id}>
              <title>{player.name}: real movement</title>
              <polyline points={line(route)} fill="none" stroke="#17202a" strokeOpacity={0.78} strokeWidth={5.5} strokeLinejoin="round" strokeLinecap="round"/>
              <polyline points={line(route)} fill="none" stroke={player.colour} strokeWidth={2.75} strokeLinejoin="round" strokeLinecap="round" markerEnd={`url(#${prefix}-${player.id})`}/>
              <circle cx={sx(start[0])} cy={sy(start[1])} r={17} fill="#17202a" fillOpacity={0.82}/>
              <circle cx={sx(start[0])} cy={sy(start[1])} r={15} fill={player.colour} stroke="white" strokeWidth={2}/>
              <text x={sx(start[0])} y={sy(start[1]) + 6} textAnchor="middle" fill="white" fontSize={17} fontWeight={800}>{index + 1}</text>
              <circle cx={sx(end[0])} cy={sy(end[1])} r={8} fill={player.colour} stroke="#17202a" strokeWidth={3}/>
              <text x={sx(start[0])} y={sy(start[1]) - 25} textAnchor="middle" fill="#17202a" stroke="#f6f5ed" strokeWidth={4} paintOrder="stroke" fontSize={12} fontWeight={800}>{surname(player.name)}</text>
            </g>;
          })}
        </g>}
        {actual && data.actualLanding && (() => { const landing = present(data.actualLanding); return <g><circle cx={sx(landing[0])} cy={sy(landing[1])} r={18} fill="none" stroke="#b56b24" strokeWidth={2} strokeDasharray="4 3"/><title>Observed rebound location</title></g>; })()}
      </svg>
      <div className="sheet-note">{actual ? "Solid arrows = observed paths. Squares = defenders at release." : "Up to 5 rebounders · Get back: towards half court within available time."}</div>
    </figure>
  );
}
