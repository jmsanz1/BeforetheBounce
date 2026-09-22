import type { AnalysisPayload, Point } from "./types";

const HOOP_X = -41.75 * 0.3048;
const BOX = { left: 52, right: 650, top: 38, bottom: 594 };
const sx = (x: number) => BOX.left + ((x + 14.8) / 15.3) * (BOX.right - BOX.left);
const sy = (y: number) => BOX.bottom - ((y + 8) / 16) * (BOX.bottom - BOX.top);

function ThreePointLine() {
  const points = Array.from({ length: 65 }, (_, index) => {
    const angle = -Math.PI / 2 + (index / 64) * Math.PI;
    return `${sx(HOOP_X + 6.75 * Math.cos(angle))},${sy(6.75 * Math.sin(angle))}`;
  }).join(" ");
  return <polyline points={points} className="court-line" fill="none" />;
}

function PlayerLabel({ point, name, dy = -18 }: { point: Point; name: string; dy?: number }) {
  return (
    <text x={sx(point[0])} y={sy(point[1]) + dy} className="player-label" textAnchor="middle">
      {name.trim().split(/\s+/).at(-1)}
    </text>
  );
}

export default function CourtOverview({ data }: { data: AnalysisPayload }) {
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
          <rect x={sx(-14.325)} y={sy(7.62)} width={sx(0) - sx(-14.325)} height={sy(-7.62) - sy(7.62)} className="court-line" fill="none" />
          <rect x={sx(-14.325)} y={sy(2.45)} width={sx(-8.525) - sx(-14.325)} height={sy(-2.45) - sy(2.45)} className="court-line" fill="none" />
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
