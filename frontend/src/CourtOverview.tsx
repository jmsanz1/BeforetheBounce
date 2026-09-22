import type { AnalysisPayload, Point } from "./types";

const HOOP_X = -41.75 * 0.3048;
const BOX = { left: 52, right: 650, top: 38, bottom: 594 };
const X_MIN = -14.325;
const X_MAX = 1.9;
const sx = (x: number) => BOX.left + ((x - X_MIN) / (X_MAX - X_MIN)) * (BOX.right - BOX.left);
const sy = (y: number) => BOX.bottom - ((y + 7.62) / 15.24) * (BOX.bottom - BOX.top);

function ThreePointLine() {
  const points = Array.from({ length: 81 }, (_, index) => {
    const y = -6.6 + (13.2 * index) / 80;
    return `${sx(HOOP_X + Math.sqrt(Math.max(0, 6.75 ** 2 - y ** 2)))},${sy(y)}`;
  }).join(" ");
  const breakX = HOOP_X + Math.sqrt(6.75 ** 2 - 6.6 ** 2);
  return <><line x1={sx(X_MIN)} y1={sy(-6.6)} x2={sx(breakX)} y2={sy(-6.6)} className="court-line" /><polyline points={points} className="court-line" fill="none" /><line x1={sx(X_MIN)} y1={sy(6.6)} x2={sx(breakX)} y2={sy(6.6)} className="court-line" /></>;
}

function PlayerLabel({ point, name, dy = -18 }: { point: Point; name: string; dy?: number }) {
  return (
    <text x={sx(point[0])} y={sy(point[1]) + dy} className="player-label" textAnchor="middle">
      {name.trim().split(/\s+/).at(-1)}
    </text>
  );
}

export default function CourtOverview({ data }: { data: AnalysisPayload }) {
  const travel = new Map(data.assignments.map((row) => [row.player, row.distance_m]));
  return (
    <section className="panel overview-panel">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Decision map</span>
          <h2>Release-time recommendation</h2>
        </div>
        <p>Landing probability, feasible attacker routes and projected defensive closure.</p>
      </div>
      <div className="overview-grid">
        <svg className="overview-court" viewBox="0 0 700 630" role="img" aria-label="Mapa de caída y posicionamiento recomendado">
          <defs>
            {data.attackers.map((player) => (
              <marker key={player.id} id={`arrow-${player.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill={player.colour} />
              </marker>
            ))}
            <marker id="defender-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#54a9f5" />
            </marker>
          </defs>
          <rect x={BOX.left} y={BOX.top} width={BOX.right - BOX.left} height={BOX.bottom - BOX.top} className="court-floor" />
          {data.surface.filter((cell) => cell[4]).map((cell, index) => (
            <circle key={index} cx={sx(cell[0])} cy={sy(cell[1])} r={5.5} fill="#ff7746" opacity={0.04 + cell[3] * 0.42} />
          ))}
          <path d={`M${sx(X_MIN)},${sy(-7.62)}H${sx(X_MAX)} M${sx(X_MIN)},${sy(7.62)}H${sx(X_MAX)} M${sx(X_MIN)},${sy(-7.62)}V${sy(7.62)}`} className="court-line" fill="none" />
          <line x1={sx(0)} y1={sy(-7.62)} x2={sx(0)} y2={sy(7.62)} className="court-line midcourt-line" />
          <ellipse cx={sx(0)} cy={sy(0)} rx={Math.abs(sx(1.8) - sx(0))} ry={Math.abs(sy(1.8) - sy(0))} className="court-line" fill="none" />
          <rect x={sx(X_MIN)} y={sy(2.45)} width={sx(-8.525) - sx(X_MIN)} height={sy(-2.45) - sy(2.45)} className="court-line" fill="none" />
          <ThreePointLine />
          <circle cx={sx(HOOP_X)} cy={sy(0)} r={8} className="hoop" fill="none" />
          {data.defenders.map((player) => (
            <g key={`def-${player.id}`}>
              <line x1={sx(player.start[0])} y1={sy(player.start[1])} x2={sx(player.end[0])} y2={sy(player.end[1])} className="defender-route" markerEnd="url(#defender-arrow)" />
              <rect x={sx(player.start[0]) - 7} y={sy(player.start[1]) - 7} width={14} height={14} rx={3} className="defender-start" />
              <rect x={sx(player.end[0]) - 9} y={sy(player.end[1]) - 9} width={18} height={18} rx={4} className="defender-target" />
            </g>
          ))}
          {data.attackers.map((player) => (
            <g key={player.id}>
              {player.active && (
                <>
                  <circle cx={sx(player.end[0])} cy={sy(player.end[1])} r={22} fill={player.colour} opacity={0.19} stroke={player.colour} strokeWidth={2} />
                  <line x1={sx(player.start[0])} y1={sy(player.start[1])} x2={sx(player.end[0])} y2={sy(player.end[1])} stroke={player.colour} strokeWidth={3} strokeDasharray="9 6" markerEnd={`url(#arrow-${player.id})`} />
                  <text x={sx(player.end[0])} y={sy(player.end[1]) + 4} className="target-label" textAnchor="middle">{travel.get(player.name)?.toFixed(1)} m</text>
                </>
              )}
              <circle cx={sx(player.start[0])} cy={sy(player.start[1])} r={10} fill={player.active ? player.colour : "#727b86"} stroke="#f3f5f7" strokeWidth={1.4} />
              <PlayerLabel point={player.start} name={player.name} />
            </g>
          ))}
        </svg>
        <aside className="map-sidebar">
          <div className="map-stat"><span>Likely landing mass</span><strong>{Math.round(data.metrics.likelyMass * 100)}%</strong></div>
          <div className="map-stat"><span>Historical sample</span><strong>{data.metrics.effectiveSamples}</strong></div>
          <div className="map-stat"><span>Time to rebound</span><strong>{data.metrics.availableTimeS.toFixed(2)} s</strong></div>
          <div className="map-stat"><span>Crashers</span><strong>{data.metrics.crashers} / 5</strong></div>
          <div className="legend-block">
            <span><i className="legend-dot landing" />Likely landing area</span>
            <span><i className="legend-dot attack" />Attacker</span>
            <span><i className="legend-square" />Defensive closure</span>
          </div>
        </aside>
      </div>
    </section>
  );
}
