import { useId, useState } from "react";
import type { AnalysisPayload, Point } from "./types";
import { HOOP_X, BASELINE, displayPosition } from "./court";
import { observedRoute, routeLength } from "./observed";

const scale = 34;
const sx = (x: number) => 48 + (x - BASELINE) * scale;
const sy = (y: number) => 305 - y * scale;
const line = (points: Point[]) => points.map(p => `${sx(p[0])},${sy(p[1])}`).join(" ");
const surname = (name: string) => name.trim().split(/\s+/).at(-1);
type LabelBox = { x: number; y: number; width: number; height: number };
const overlap = (a: LabelBox, b: LabelBox) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

export default function CourtOverview({ data, kind, pending = false }: { data: AnalysisPayload; kind: "actual" | "recommended"; pending?: boolean }) {
  const prefix = useId().replaceAll(":", "");
  const [showRealMovement, setShowRealMovement] = useState(false);
  const actual = kind === "actual";
  const routes = data.attackers.map(player => actual ? observedRoute(player.track, data.actualReboundTime) : player.active || player.action === "retreat" ? [player.start, player.end] : []);
  const observedRoutes = data.attackers.map(player => observedRoute(player.track, data.actualReboundTime));
  const showObserved = !actual && showRealMovement && observedRoutes.some(route => route.length > 1);
  const actualLabels = new Map<number, LabelBox>();
  if (actual) {
    const occupied: LabelBox[] = [
      ...data.attackers.map(player => {
        const point = displayPosition(data, player.name, player.start);
        return { x: sx(point[0]) - 17, y: sy(point[1]) - 17, width: 34, height: 34 };
      }),
      ...data.defenders.map(player => ({ x: sx(player.start[0]) - 11, y: sy(player.start[1]) - 11, width: 22, height: 22 })),
    ];
    data.attackers.forEach(player => {
      const point = displayPosition(data, player.name, player.start);
      const x = sx(point[0]); const y = sy(point[1]);
      const width = Math.max(48, (surname(player.name)?.length ?? 0) * 7 + 14); const height = 22;
      const candidates = [
        { x: x - width / 2, y: y - 43 }, { x: x - width / 2, y: y + 20 },
        { x: x + 20, y: y - 11 }, { x: x - width - 20, y: y - 11 },
        { x: x - width / 2, y: y - 67 }, { x: x - width / 2, y: y + 43 },
      ].map(box => ({ x: Math.max(36, Math.min(626 - width, box.x)), y: Math.max(42, Math.min(548, box.y)), width, height }));
      const score = (box: LabelBox) => occupied.reduce((total, other) => total + overlap(box, other), 0);
      const chosen = candidates.reduce((best, candidate) => score(candidate) < score(best) ? candidate : best);
      actualLabels.set(player.id, chosen); occupied.push(chosen);
    });
  }
  const arc = Array.from({length:81}, (_, i) => {
    const y = -6.6 + 13.2 * i / 80;
    return [HOOP_X + Math.sqrt(6.75 ** 2 - y ** 2), y] as Point;
  });
  return (
    <figure aria-busy={pending} className={`tactical-sheet ${actual ? "observed-sheet" : "suggested-sheet"} ${pending ? "is-updating" : ""}`}>
      <figcaption className="sheet-heading">
        <h2>{actual ? "Real movement" : "Recommended positioning"}</h2>
        {!actual && <button type="button" className="movement-toggle" aria-pressed={showRealMovement} onClick={() => setShowRealMovement(value => !value)}>{showRealMovement ? "Hide real movement" : "Show real movement"}</button>}
        <p>{actual ? `Release → real rebound · ${data.actualReboundTime.toFixed(2)} s` : pending ? "Updating positions…" : `${data.metrics.crashers} to rebound · choose each role`}</p>
      </figcaption>
      <svg className="sheet-court" viewBox="-161.6 -7 960 624" role="img" aria-label={actual ? "Static map of actual attacker tracking from release to rebound" : "Static map of recommended attacker positions"}>
        <defs>
          {data.attackers.map(player => <marker key={player.id} id={`${prefix}-${player.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill={player.colour}/></marker>)}
          <clipPath id={`${prefix}-court`}><rect x={sx(BASELINE)} y={sy(7.62)} width={sx(1.9)-sx(BASELINE)} height={15.24*scale}/></clipPath>
        </defs>
        <rect x={sx(BASELINE)} y={sy(7.62)} width={sx(1.9)-sx(BASELINE)} height={15.24*scale} fill="#f6f5ed"/>
        {!actual && <g clipPath={`url(#${prefix}-court)`} opacity={showObserved ? 0.28 : 1}>{data.surface.filter(c => c[4]).map((c,i) => <circle key={i} cx={sx(c[0])} cy={sy(c[1])} r={7} fill="#ee9940" opacity={c[3]*0.34}/>)}</g>}
        <g fill="none" stroke="#a4aaa2" strokeWidth={2}>
          <path d={`M${sx(1.9)},${sy(7.62)} H${sx(BASELINE)} V${sy(-7.62)} H${sx(1.9)}`}/>
          <path d={`M${sx(0)},${sy(7.62)} V${sy(-7.62)}`}/>
          <circle cx={sx(0)} cy={sy(0)} r={1.8*scale}/>
          <rect x={sx(BASELINE)} y={sy(2.45)} width={sx(-8.525)-sx(BASELINE)} height={4.9*scale}/>
          <circle cx={sx(-8.525)} cy={sy(0)} r={1.8*scale}/>
          <polyline points={line(arc)}/>
          <path d={`M${sx(BASELINE)},${sy(-6.6)}H${sx(arc[0][0])} M${sx(BASELINE)},${sy(6.6)}H${sx(arc[80][0])}`}/>
          <path d={`M${sx(-13.2)},${sy(-.9)}V${sy(.9)}`}/>
          <circle cx={sx(HOOP_X)} cy={sy(0)} r={7} stroke="#c77337" strokeWidth={3}/>
        </g>
        {data.defenders.map(player => <rect key={player.id} x={sx(player.start[0])-8} y={sy(player.start[1])-8} width={16} height={16} rx={2} fill="#6f879c" opacity={showObserved ? 0.28 : 0.5}><title>{player.name} at release</title></rect>)}
        {data.attackers.map((player, i) => {
          const route = routes[i]; const end = route.at(-1);
          const start = displayPosition(data, player.name, player.start);
          const label = actualLabels.get(player.id);
          return <g key={player.id} opacity={showObserved ? 0.2 : 1}>
            <title>{player.name}: {actual ? route.length ? `${routeLength(route).toFixed(1)} m observed travel` : "Tracking unavailable" : player.active ? "Recommended rebound route" : player.action === "retreat" ? "Transition cover towards half court" : "Holds position"}</title>
            {!actual && player.active && end && <circle cx={sx(end[0])} cy={sy(end[1])} r={25} fill={player.colour} fillOpacity={0.14} stroke={player.colour} strokeWidth={2}/>}
            {route.length > 1 && <polyline points={line(route)} fill="none" stroke={player.colour} strokeWidth={3.5} strokeDasharray={actual ? undefined : player.action === "retreat" ? "3 6" : "9 6"} strokeLinejoin="round" strokeLinecap="round" markerEnd={`url(#${prefix}-${player.id})`}/>}
            {actual && end && <circle cx={sx(end[0])} cy={sy(end[1])} r={5} fill={player.colour}/>}
            <circle cx={sx(start[0])} cy={sy(start[1])} r={15} fill={player.colour} stroke="white" strokeWidth={2}/>
            {actual && label ? <>
              <line x1={sx(start[0])} y1={sy(start[1])} x2={label.x + label.width / 2} y2={label.y + label.height / 2} stroke="#657283" strokeWidth={1}/>
              <rect x={label.x} y={label.y} width={label.width} height={label.height} rx={5} fill="#07090d" fillOpacity={0.94} stroke="#343b46"/>
              <text x={label.x + label.width / 2} y={label.y + 15} textAnchor="middle" fill="#e9edf1" fontSize={11} fontWeight={650}>{surname(player.name)}</text>
            </> : !actual && <text x={sx(start[0])} y={sy(start[1])+6} textAnchor="middle" fill="white" fontSize={17} fontWeight={800}>{i+1}</text>}
          </g>;
        })}
        {showObserved && <g className="real-movement-overlay">
          {observedRoutes.map((route, index) => {
            if (route.length < 2) return null;
            const player = data.attackers[index];
            const start = displayPosition(data, player.name, player.start);
            const end = route.at(-1)!;
            return <g key={player.id}>
              <title>{player.name}: real movement</title>
              <polyline points={line(route)} fill="none" stroke="#17202a" strokeOpacity={0.78} strokeWidth={5.5} strokeLinejoin="round" strokeLinecap="round"/>
              <polyline points={line(route)} fill="none" stroke={player.colour} strokeWidth={2.75} strokeLinejoin="round" strokeLinecap="round" markerEnd={`url(#${prefix}-${player.id})`}/>
              <circle cx={sx(start[0])} cy={sy(start[1])} r={17} fill="#17202a" fillOpacity={0.82}/>
              <circle cx={sx(start[0])} cy={sy(start[1])} r={15} fill={player.colour} stroke="white" strokeWidth={2}/>
              <text x={sx(start[0])} y={sy(start[1])+6} textAnchor="middle" fill="white" fontSize={17} fontWeight={800}>{index+1}</text>
              <circle cx={sx(end[0])} cy={sy(end[1])} r={8} fill={player.colour} stroke="#17202a" strokeWidth={3}/>
              <text x={sx(start[0])} y={sy(start[1])-25} textAnchor="middle" fill="#17202a" stroke="#f6f5ed" strokeWidth={4} paintOrder="stroke" fontSize={12} fontWeight={800}>{surname(player.name)}</text>
            </g>;
          })}
        </g>}
        {actual && data.actualLanding && <g><circle cx={sx(data.actualLanding[0])} cy={sy(data.actualLanding[1])} r={18} fill="none" stroke="#b56b24" strokeWidth={2} strokeDasharray="4 3"/><title>Observed rebound location</title></g>}
      </svg>
      <div className="sheet-note">{actual ? "Solid arrows = observed paths. Squares = defenders at release." : "Max. 4 rebounders · Get back: towards half court within available time."}</div>
    </figure>
  );
}
