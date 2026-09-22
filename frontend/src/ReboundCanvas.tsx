import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisPayload, Point, TrackPoint } from "./types";

type Winner = { team: "Ataque" | "Defensa"; index: number; name: string; score: number };
type Scenario = { landing: Point; winner: Winner };
type Engine = { draw: (scenario: Scenario, elapsed: number) => void; scenario: () => Scenario };

const TOTAL_MS = 8_800;
const PRE_MS = 3_200;
const HOLD_MS = 1_800;
const W = 1_080;
const H = 700;
const HOOP_X = -41.75 * 0.3048;
const COURT = { left: 210, right: 855, top: 38, bottom: 608 };
const px = (x: number) => COURT.left + ((x + 14.8) / 15.3) * (COURT.right - COURT.left);
const py = (y: number) => COURT.bottom - ((y + 8) / 16) * (COURT.bottom - COURT.top);
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => { const x = clamp(value); return x * x * (3 - 2 * x); };
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const surname = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;

function at(track: TrackPoint[], time: number, fallback: Point): Point {
  if (!track.length) return fallback;
  if (time <= track[0][0]) return [track[0][1], track[0][2]];
  const last = track[track.length - 1];
  if (time >= last[0]) return [last[1], last[2]];
  for (let index = 1; index < track.length; index += 1) {
    if (track[index][0] >= time) {
      const a = track[index - 1];
      const b = track[index];
      const t = (time - a[0]) / (b[0] - a[0]);
      return mix([a[1], a[2]], [b[1], b[2]], t);
    }
  }
  return fallback;
}

export default function ReboundCanvas({ data }: { data: AnalysisPayload }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const frameRef = useRef<number | null>(null);
  const runRef = useRef(0);
  const speedRef = useRef(1);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("Ready — press play for a new outcome");
  const [speed, setSpeed] = useState(1);

  useEffect(() => { speedRef.current = speed; }, [speed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ctx = context;

    const text = (value: string, x: number, y: number, size = 12, colour = "#f4f6f8", weight = 600, align: CanvasTextAlign = "left") => {
      ctx.font = `${weight} ${size}px Inter, ui-sans-serif, system-ui, sans-serif`;
      ctx.fillStyle = colour;
      ctx.textAlign = align;
      ctx.fillText(value, x, y);
    };
    const rounded = (x: number, y: number, width: number, height: number, radius: number, fill?: string, stroke?: string) => {
      ctx.beginPath(); ctx.roundRect(x, y, width, height, radius);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    };
    const staticCourt = document.createElement("canvas");
    staticCourt.width = W; staticCourt.height = H;
    const bg = staticCourt.getContext("2d")!;
    bg.fillStyle = "#090b0f"; bg.fillRect(0, 0, W, H);
    const gradient = bg.createRadialGradient(540, 150, 30, 540, 350, 660);
    gradient.addColorStop(0, "#151b23"); gradient.addColorStop(1, "#0c0f14");
    bg.fillStyle = gradient; bg.fillRect(COURT.left - 10, COURT.top - 10, COURT.right - COURT.left + 20, COURT.bottom - COURT.top + 20);
    bg.strokeStyle = "#505965"; bg.lineWidth = 1.5;
    bg.strokeRect(px(-14.325), py(7.62), px(0) - px(-14.325), py(-7.62) - py(7.62));
    bg.strokeRect(px(-14.325), py(2.45), px(-8.525) - px(-14.325), py(-2.45) - py(2.45));
    bg.beginPath();
    for (let index = 0; index <= 80; index += 1) {
      const angle = -Math.PI / 2 + (index * Math.PI) / 80;
      const point: Point = [HOOP_X + 6.75 * Math.cos(angle), 6.75 * Math.sin(angle)];
      if (index) bg.lineTo(px(point[0]), py(point[1])); else bg.moveTo(px(point[0]), py(point[1]));
    }
    bg.stroke();
    bg.beginPath(); bg.arc(px(HOOP_X), py(0), 8, 0, 2 * Math.PI); bg.strokeStyle = "#ff7847"; bg.lineWidth = 3; bg.stroke();
    data.surface.forEach((cell) => {
      if (!cell[4]) return;
      bg.beginPath(); bg.arc(px(cell[0]), py(cell[1]), 6, 0, 2 * Math.PI);
      bg.fillStyle = `rgba(255,105,56,${0.025 + 0.2 * cell[3]})`; bg.fill();
    });

    let cumulative = 0;
    const cdf = data.surface.map((cell) => { cumulative += cell[2]; return cumulative; });
    const landing = (): Point => {
      const draw = Math.random() * cumulative;
      let low = 0; let high = cdf.length - 1;
      while (low < high) { const mid = (low + high) >> 1; if (cdf[mid] < draw) low = mid + 1; else high = mid; }
      const cell = data.surface[low];
      const normal = () => Math.sqrt(-2 * Math.log(Math.max(Math.random(), 1e-9))) * Math.cos(2 * Math.PI * Math.random());
      return [cell[0] + 0.18 * normal(), cell[1] + 0.18 * normal()];
    };
    const gumbel = () => { const u = Math.min(0.999999, Math.max(0.000001, Math.random())); return -Math.log(-Math.log(u)); };
    const bases = (point: Point): Winner[] => [
      ...data.attackers.map((player, index) => ({ team: "Ataque" as const, index, name: player.name, score: -distance(player.end, point) / 0.82 - 0.4 * player.friction + (player.active ? 0.1 : -0.25) })),
      ...data.defenders.map((player, index) => ({ team: "Defensa" as const, index, name: player.name, score: -distance(player.end, point) / 0.82 + 0.32 })),
    ];
    const scenario = (): Scenario => {
      const point = landing();
      const players = bases(point).map((player) => ({ ...player, score: player.score + 0.48 * gumbel() }));
      return { landing: point, winner: players.reduce((best, player) => player.score > best.score ? player : best) };
    };
    const expectedOreb = () => {
      let total = 0;
      data.surface.forEach((cell) => {
        const options = bases([cell[0], cell[1]]);
        const max = Math.max(...options.map((option) => option.score / 0.48));
        const denominator = options.reduce((sum, option) => sum + Math.exp(option.score / 0.48 - max), 0);
        const attack = options.filter((option) => option.team === "Ataque").reduce((sum, option) => sum + Math.exp(option.score / 0.48 - max), 0);
        total += cell[2] * attack / denominator;
      });
      return total / cumulative;
    };
    const oreb = expectedOreb();
    const active = data.attackers.filter((player) => player.active);
    const coverage = active.reduce((sum, player) => sum + player.coverage, 0) / Math.max(1, active.length);

    const arrow = (start: Point, end: Point, colour: string, alpha = 1) => {
      const x1 = px(start[0]); const y1 = py(start[1]); const x2 = px(end[0]); const y2 = py(end[1]);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.globalAlpha = alpha; ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = 3; ctx.setLineDash([9, 6]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - 13 * Math.cos(angle - 0.48), y2 - 13 * Math.sin(angle - 0.48)); ctx.lineTo(x2 - 13 * Math.cos(angle + 0.48), y2 - 13 * Math.sin(angle + 0.48)); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
    };
    const player = (position: Point, name: string, colour: string, square = false) => {
      const x = px(position[0]); const y = py(position[1]);
      ctx.beginPath(); if (square) ctx.roundRect(x - 9, y - 9, 18, 18, 4); else ctx.arc(x, y, 10, 0, 2 * Math.PI);
      ctx.fillStyle = colour; ctx.fill(); ctx.strokeStyle = "#eef1f4"; ctx.lineWidth = 1.4; ctx.stroke();
      const label = surname(name); ctx.font = "650 10px Inter, sans-serif"; const width = Math.max(42, ctx.measureText(label).width + 12);
      rounded(x - width / 2, y + (square ? 14 : -30), width, 19, 5, "rgba(7,9,13,.9)", "#343b46");
      text(label, x, y + (square ? 28 : -16), 10, "#e9edf1", 650, "center");
    };
    const ballPath = (point: Point, progress: number): Point => {
      if (progress <= 0.58) {
        const t = progress / 0.58; const start = data.shotStart; const control: Point = [(start[0] + HOOP_X) / 2, start[1] / 2 + 0.45];
        return [(1 - t) ** 2 * start[0] + 2 * (1 - t) * t * control[0] + t * t * HOOP_X, (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * control[1]];
      }
      return mix([HOOP_X, 0], point, smooth((progress - 0.58) / 0.42));
    };
    const card = (y: number, label: string, value: string, accent: string) => {
      rounded(22, y, 160, 54, 8, "#121720", "#29313d"); text(label.toUpperCase(), 36, y + 19, 9, "#7f8997", 700); text(value, 36, y + 42, 19, accent, 750);
    };
    const chrome = (phase: number, raw: number, label: string) => {
      text("BEFORE THE BOUNCE", 22, 30, 13, "#ff7a4b", 800); text("REBOUND DECISION LAB", 22, 48, 9, "#7d8794", 700);
      card(78, "Off. rebound prob.", `${Math.round(oreb * 100)}%`, "#ff7a4b"); card(142, "Time to rebound", `${data.flightTime.toFixed(2)} s`, "#63d4ff"); card(206, "Mean coverage", `${Math.round(coverage * 100)}%`, "#f4c95d"); card(270, "Crashers", `${active.length} / 5`, "#72d49b");
      text("PHASE", 887, 54, 9, "#7f8997", 750); ["1  REAL PLAY", "2  TACTICAL FREEZE", "3  ATTACK THE GLASS"].forEach((value, index) => { rounded(880, 70 + index * 52, 178, 38, 7, index === phase ? "#222a34" : "#11151c", index === phase ? "#ff7547" : "#29313d"); text(value, 894, 94 + index * 52, 10, index === phase ? "#fff" : "#77818e", 700); });
      text(label, 969, 260, 28, "#f5f7f9", 800, "center"); text("SEQUENCE TIME", 969, 280, 8, "#687280", 700, "center");
      const x = 210; const y = 652; const width = 645; ctx.fillStyle = "#1d232c"; ctx.fillRect(x, y, width, 5);
      const cuts = [0.365, 0.57, 1]; const colours = ["#5aa8ff", "#ffb052", "#ff7043"]; let last = 0;
      cuts.forEach((cut, index) => { ctx.fillStyle = colours[index]; ctx.fillRect(x + width * last, y, width * (cut - last), 5); last = cut; });
      const progress = phase === 0 ? raw * 0.365 : phase === 1 ? 0.365 + raw * 0.205 : 0.57 + raw * 0.43;
      ctx.beginPath(); ctx.arc(x + width * progress, y + 2.5, 7, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill();
      text("REAL TRACKING", x, 678, 8, "#788391", 700); text("READ", x + width / 2, 678, 8, "#788391", 700, "center"); text("REACTION", x + width, 678, 8, "#788391", 700, "right");
    };
    const draw = (simulation: Scenario, elapsed: number) => {
      ctx.clearRect(0, 0, W, H); ctx.drawImage(staticCourt, 0, 0);
      let phase: number; let raw: number; let attack: Point[]; let defence: Point[]; let ball: Point; let clock: string;
      if (elapsed < PRE_MS) {
        phase = 0; raw = clamp(elapsed / PRE_MS); const time = -3.2 + 3.2 * raw;
        attack = data.attackers.map((item) => at(item.track, time, item.start)); defence = data.defenders.map((item) => at(item.track, time, item.start)); ball = at(data.ballTrack, time, data.shotStart); clock = `${(-time).toFixed(1)} s`;
      } else if (elapsed < PRE_MS + HOLD_MS) {
        phase = 1; raw = clamp((elapsed - PRE_MS) / HOLD_MS); attack = data.attackers.map((item) => item.start); defence = data.defenders.map((item) => item.start); ball = data.shotStart; clock = "TIRO";
        data.attackers.filter((item) => item.active).forEach((item) => arrow(item.start, item.end, item.colour, 0.35 + 0.65 * smooth(raw)));
      } else {
        phase = 2; raw = clamp((elapsed - PRE_MS - HOLD_MS) / (TOTAL_MS - PRE_MS - HOLD_MS)); const movement = smooth(Math.min(raw / 0.88, 1));
        attack = data.attackers.map((item) => mix(item.start, item.end, movement)); defence = data.defenders.map((item) => mix(item.start, item.end, movement));
        if (raw > 0.82) { const close = smooth((raw - 0.82) / 0.18); const winner = simulation.winner; if (winner.team === "Ataque") attack[winner.index] = mix(attack[winner.index], simulation.landing, close); else defence[winner.index] = mix(defence[winner.index], simulation.landing, close); }
        ball = ballPath(simulation.landing, raw); clock = `+${(raw * data.flightTime).toFixed(1)} s`;
        if (raw < 0.32) data.attackers.filter((item) => item.active).forEach((item) => arrow(item.start, item.end, item.colour, 1 - raw / 0.32));
      }
      data.attackers.forEach((item, index) => { if (phase > 0 && item.active) { ctx.beginPath(); ctx.arc(px(item.end[0]), py(item.end[1]), 19, 0, 2 * Math.PI); ctx.fillStyle = `${item.colour}35`; ctx.fill(); ctx.strokeStyle = item.colour; ctx.lineWidth = 1.5; ctx.stroke(); } player(attack[index], item.name, item.active ? item.colour : "#737d88"); });
      data.defenders.forEach((item, index) => player(defence[index], item.name, "#3985d1", true));
      ctx.beginPath(); ctx.arc(px(ball[0]), py(ball[1]), 7, 0, 2 * Math.PI); ctx.fillStyle = "#ff8a45"; ctx.fill(); ctx.strokeStyle = "#3a1d0d"; ctx.stroke();
      if (phase === 2 && raw > 0.82) { ctx.beginPath(); ctx.arc(px(simulation.landing[0]), py(simulation.landing[1]), 18, 0, 2 * Math.PI); ctx.strokeStyle = "#ff7847"; ctx.lineWidth = 3; ctx.stroke(); }
      if (phase === 2 && raw > 0.92) { const winner = simulation.winner; rounded(335, 54, 390, 40, 8, winner.team === "Ataque" ? "#b94f32" : "#246aa7"); text(`${winner.team === "Ataque" ? "OFFENSIVE" : "DEFENSIVE"} REBOUND · ${winner.name}`, 530, 80, 13, "#fff", 800, "center"); }
      chrome(phase, raw, clock);
    };
    engineRef.current = { draw, scenario };
    const initial = scenario(); draw(initial, 0);
    return () => { engineRef.current = null; };
  }, [data]);

  const play = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const simulation = engine.scenario();
    const run = ++runRef.current;
    const start = performance.now();
    let lastPhase = -1;
    setRunning(true);
    const frame = (now: number) => {
      if (run !== runRef.current || !engineRef.current) return;
      const elapsed = Math.min(TOTAL_MS, (now - start) * speedRef.current);
      engine.draw(simulation, elapsed);
      const phase = elapsed < PRE_MS ? 0 : elapsed < PRE_MS + HOLD_MS ? 1 : 2;
      if (phase !== lastPhase) {
        lastPhase = phase;
        setStatus(phase === 0 ? "Real tracking before the shot" : phase === 1 ? "Freeze: recommended routes appear" : "Players attack the rebound zones");
      }
      if (elapsed < TOTAL_MS) frameRef.current = requestAnimationFrame(frame);
      else { setRunning(false); setStatus(`Outcome: ${simulation.winner.team} rebound — ${simulation.winner.name}`); }
    };
    frameRef.current = requestAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(play, 120);
    return () => { window.clearTimeout(timer); runRef.current += 1; if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, [data, play]);

  const fullscreen = () => stageRef.current?.requestFullscreen?.();

  return (
    <section className="panel simulation-panel">
      <div className="section-heading">
        <div><span className="eyebrow">Probabilistic replay</span><h2>What happens after the release?</h2></div>
        <p>Every replay samples a new landing point and rebound winner.</p>
      </div>
      <div className="canvas-stage" ref={stageRef}>
        <canvas ref={canvasRef} width={W} height={H} />
      </div>
      <div className="playback-bar">
        <button className="primary-button" onClick={play} disabled={running}>{running ? "Playing…" : "▶ New simulation"}</button>
        <span className="playback-status"><i className={running ? "status-live" : ""} />{status}</span>
        <label className="speed-control">Speed
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
            <option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option>
          </select>
        </label>
        <button className="icon-button" onClick={fullscreen} aria-label="Full screen">⛶</button>
      </div>
    </section>
  );
}
