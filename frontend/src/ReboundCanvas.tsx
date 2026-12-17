import { surname } from "./names";
import { ATTACK_COLOR } from "./api";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { AnalysisPayload, Point, TrackPoint } from "./types";
import { HOOP_X, BASELINE, HALF_WIDTH, displayPosition, shooterOffset } from "./court";
import { observedRoute } from "./observed";
import { contestProbabilities, contestUtility, type Contestant } from "./contest";
import { COVERAGE_RADIUS_M, type PositionMatch, observedPositionsAtRim, recommendedPositionsAtRim, rimContactTime } from "./coverage";
import { recommendedPositions } from "./movement";
import { BACK_DEPTH_M, CRASH_RADIUS_M, clampToReach, reachOutline, type Reach } from "./planEdit";
import { PRE_MS, FADE_MS, ROUTE_MS, MOVE_MS, RETURN_MS, REAL_ROUTE_STEP_MS, playbackTimeline, realPlayTimeline, realPlayPhaseFrames, PLAYBACK_BASE_RATE, delayedMovement, type ComparisonPhase } from "./timeline";

type Mode = "actual" | "simulation";
// Where the simulated miss comes down: sampled from the landing estimate, or
// where the real ball came down.
type LandingMode = "random" | "real";
const LANDING_MODES: Array<[LandingMode, string, string]> = [
  ["random", "Random", "New landing every run, drawn from the landing estimate"],
  ["real", "Real", "The ball comes down where it did in the game"],
];
type Presentation = "still" | "playback";
type Movement = "actual" | "recommended";
export type PlaybackCommand = { id: number; action: "play" | "pause" | "restart" | "seek" | "overview" | "route"; phase?: ComparisonPhase; playerId?: number };
type Winner = { team: "attack" | "defence"; index: number; name: string; score: number; chance?: number };
type Scenario = { landing: Point; winner: Winner };
type Engine = { draw: (scenario: Scenario, elapsed: number) => void; scenario: () => Scenario; ready: number; total: number; frames: Record<ComparisonPhase, number>; toCourt: (clientX: number, clientY: number) => Point };
// The plan court in edit mode: one player, chosen from the roster, moves inside their reach.
export type PlanEdit = { selectedId: number | null; editableIds: number[]; reachFor: (id: number) => Reach | null; onSelect: (id: number | null) => void; onMove: (id: number, point: Point) => void };

const W = 1000;
const H = 650;
// Real play's courts grow this tall at half court, where the half court is taller than wide.
const HALF_COURT_H = 840;
const BOARD_X = -13.2;
const COURT = { left: 56, right: 720, top: 44, bottom: 606 };
const X_MIN = BASELINE;
const X_MAX = 2.3;
const SCALE = 35;
const px = (x: number) => COURT.left + (x - X_MIN) * SCALE;
// Court y grows down the screen: with the rim on the left, the attack's left (positive y, as
// SkillCorner defines it) is at the bottom, so the court is seen as it was, not in a mirror.
const py = (y: number) => 325 + y * SCALE;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => { const x = clamp(value); return x * x * (3 - 2 * x); };
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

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

export default function ReboundCanvas({ data, mode, compact = false, presentation = "playback", movement = "actual", paired = false, routePlayerIds, hideControls = false, playbackCommand, onPlaybackStateChange, onClockChange, onPhaseChange, speedOverride, match, edit, shares }: { data: AnalysisPayload; mode: Mode; compact?: boolean; presentation?: Presentation; movement?: Movement; paired?: boolean; routePlayerIds?: number[]; hideControls?: boolean; playbackCommand?: PlaybackCommand; onPlaybackStateChange?: (running: boolean) => void; onClockChange?: (clock: string) => void; onPhaseChange?: (phase: ComparisonPhase) => void; speedOverride?: number; match?: PositionMatch | null; edit?: PlanEdit | null; shares?: Record<string, number> | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const shotClockRef = useRef<HTMLSpanElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const frameRef = useRef<number | null>(null);
  const runRef = useRef(0);
  const speedRef = useRef(1);
  const elapsedRef = useRef(0);
  const presentationRef = useRef(presentation);
  const phaseFrameRef = useRef<ComparisonPhase | "routes-overview" | null>(null);
  const selectedRouteRef = useRef<number | null>(null);
  const previousShotRef = useRef(data.shot.id);
  const currentPhaseRef = useRef<ComparisonPhase>("build-up");
  const scenarioRef = useRef<Scenario | null>(null);
  const landingModeRef = useRef<LandingMode>("random");
  const commandRef = useRef(playbackCommand?.id ?? 0);
  const matchRef = useRef(match ?? null);
  matchRef.current = match ?? null;
  const editRef = useRef(edit ?? null);
  editRef.current = edit ?? null;
  const sharesRef = useRef(shares ?? null);
  sharesRef.current = shares ?? null;
  const draggingRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState(mode === "actual" ? presentation === "still" ? `${movement === "actual" ? "Observed" : "Recommended"} movement at a glance` : "Ready — play the selected possession" : "Ready — sample a new outcome");
  const [speed, setSpeed] = useState(1);
  const [simulationStep, setSimulationStep] = useState(-1);
  const [landingMode, setLandingMode] = useState<LandingMode>("random");

  useEffect(() => { speedRef.current = speedOverride ?? speed; }, [speed, speedOverride]);
  useEffect(() => {
    presentationRef.current = presentation;
    const engine = engineRef.current;
    const scenario = scenarioRef.current;
    if (engine && scenario) engine.draw(scenario, Math.min(elapsedRef.current, engine.total));
  }, [presentation]);
  useEffect(() => { onPlaybackStateChange?.(running); }, [running, onPlaybackStateChange]);
  // A new player picked for editing redraws the still frame with their reach.
  useEffect(() => {
    const engine = engineRef.current; const scenario = scenarioRef.current;
    if (engine && scenario) engine.draw(scenario, Math.min(elapsedRef.current, engine.total));
  }, [edit?.selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ctx = context;
    const recommended = mode === "actual" && movement === "recommended";
    const isStill = () => mode === "actual" && presentationRef.current === "still";
    const pairedRouteIndices = paired
      ? (routePlayerIds ?? data.attackers.filter(item => item.active || item.action === "retreat").map(item => item.id))
        .map(id => data.attackers.findIndex(item => item.id === id)).filter(index => index >= 0)
      : [];
    const routeSequenceByIndex = new Map(pairedRouteIndices.map((index, sequence) => [index, sequence]));
    const routeCount = paired ? pairedRouteIndices.length : recommended
      ? data.attackers.filter((item) => item.active || item.action === "retreat").length
      : data.attackers.filter((item) => observedRoute(item.track, data.actualReboundTime).length > 1).length;
    const times = mode === "actual"
      ? realPlayTimeline(routeCount, data.actualReboundTime)
      : playbackTimeline(data.attackers.filter((item) => item.active).length, mode, data.actualReboundTime);
    const coveragePositions = recommended ? recommendedPositionsAtRim(data) : observedPositionsAtRim(data);
    const fullCourt = mode === "actual";
    const courtLeft = fullCourt ? 54 : COURT.left;
    const courtRight = fullCourt ? 946 : COURT.right;
    const courtXMin = fullCourt ? -Math.abs(BASELINE) : BASELINE;
    const courtXMax = fullCourt ? Math.abs(BASELINE) : 2.3;
    const scaleX = fullCourt ? (courtRight - courtLeft) / (courtXMax - courtXMin) : SCALE;
    const scaleY = fullCourt ? scaleX : SCALE;
    const px = (x: number) => courtLeft + (x - courtXMin) * scaleX;
    const py = (y: number) => 325 + y * scaleY;
    const observedOrientation = data.orientation || 1;
    const present = (point: Point): Point => fullCourt ? [observedOrientation * point[0], observedOrientation * point[1]] : point;
    const midCourtX = px(0);
    const attackLeft = observedOrientation * HOOP_X < 0;
    const halfCourtCentreX = attackLeft ? (courtLeft + midCourtX) / 2 : (midCourtX + courtRight) / 2;
    let viewWidth = W;
    let viewOffsetX = 0;
    // The logical height on screen: H, or taller at half court, with the court kept in the middle band.
    let viewHeight = H;
    const bandTop = () => (viewHeight - H) / 2;
    const tallHalfCourt = () => mode === "actual" && paired && !document.fullscreenElement?.contains(canvas);
    let latest: { scenario: Scenario; elapsed: number } | null = null;
    let currentZoomProgress = 0;
    // The half-court camera scales the court; overlays and labels must stay
    // inside the canvas, so every clamp is derived from this one view.
    let currentCamera = { zoom: 1, centreX: W / 2 };
    // Dots keep the size they had at the old 1.3 zoom, however deep the tall stage zooms.
    const dotScale = () => currentCamera.zoom > 1.3 ? 1.3 / currentCamera.zoom : 1;
    const screenX = (x: number) => (x - currentCamera.centreX) * currentCamera.zoom + W / 2;
    const visibleWorld = () => ({
      minX: currentCamera.centreX - W / 2 / currentCamera.zoom,
      maxX: currentCamera.centreX + W / 2 / currentCamera.zoom,
      minY: H / 2 - viewHeight / 2 / currentCamera.zoom,
      maxY: H / 2 + viewHeight / 2 / currentCamera.zoom,
    });
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const embeddedActual = mode === "actual" && document.fullscreenElement !== stageRef.current;
      viewWidth = (compact && mode === "simulation") || (!embeddedActual && mode !== "actual" && (stageRef.current?.clientWidth ?? W) < 660) ? 720 : W;
      viewOffsetX = fullCourt ? 0 : embeddedActual ? (W - 720) / 2 : 0;
      viewHeight = tallHalfCourt() && stageRef.current?.classList.contains("is-half-court") ? HALF_COURT_H : H;
      canvas.width = width; canvas.height = Math.round(width * viewHeight / viewWidth);
      ctx.setTransform(width / viewWidth, 0, 0, canvas.height / viewHeight, viewOffsetX * width / viewWidth, bandTop() * canvas.height / viewHeight);
      if (latest) draw(latest.scenario, latest.elapsed);
    };

    const text = (value: string, x: number, y: number, size = 12, colour = "#f4f6f8", weight = 600, align: CanvasTextAlign = "left") => {
      ctx.font = `${weight} ${size}px Inter, ui-sans-serif, system-ui, sans-serif`;
      ctx.fillStyle = colour; ctx.textAlign = align; ctx.fillText(value, x, y);
    };
    const rounded = (x: number, y: number, width: number, height: number, radius: number, fill?: string, stroke?: string) => {
      ctx.beginPath(); ctx.roundRect(x, y, width, height, radius);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    };
    const polyline = (target: CanvasRenderingContext2D, points: Point[]) => {
      target.beginPath();
      points.forEach((point, index) => index ? target.lineTo(px(point[0]), py(point[1])) : target.moveTo(px(point[0]), py(point[1])));
      target.stroke();
    };

    const staticCourt = document.createElement("canvas");
    staticCourt.width = W; staticCourt.height = H;
    const bg = staticCourt.getContext("2d")!;
    bg.fillStyle = "#090b0f"; bg.fillRect(0, 0, W, H);
    bg.fillStyle = "#090b0f"; bg.fillRect(px(courtXMin), py(-HALF_WIDTH), px(courtXMax) - px(courtXMin), HALF_WIDTH * 2 * scaleY);
    bg.strokeStyle = "#eef1f4"; bg.lineWidth = 1.5;
    bg.beginPath(); bg.moveTo(px(courtXMin), py((-HALF_WIDTH))); bg.lineTo(px(courtXMax), py((-HALF_WIDTH)));
    bg.lineTo(px(courtXMax), py(HALF_WIDTH)); bg.lineTo(px(courtXMin), py(HALF_WIDTH)); bg.closePath(); bg.stroke();
    bg.beginPath(); bg.moveTo(px(0), py((-HALF_WIDTH))); bg.lineTo(px(0), py(HALF_WIDTH)); bg.lineWidth = 2; bg.stroke();
    bg.beginPath(); bg.ellipse(px(0), py(0), Math.abs(px(1.8) - px(0)), Math.abs(py(1.8) - py(0)), 0, 0, 2 * Math.PI); bg.lineWidth = 1.5; bg.stroke();
    const drawBasketEnd = (side: -1 | 1) => {
      const baseline = side * Math.abs(BASELINE); const hoop = side * Math.abs(HOOP_X); const board = side * Math.abs(BOARD_X); const freeThrow = side * 8.525;
      bg.strokeStyle = "#eef1f4"; bg.lineWidth = 1.5;
      bg.strokeRect(Math.min(px(baseline), px(freeThrow)), py(-2.45), Math.abs(px(freeThrow) - px(baseline)), py(2.45) - py(-2.45));
      bg.beginPath(); bg.ellipse(px(freeThrow), py(0), Math.abs(px(freeThrow - side * 1.8) - px(freeThrow)), Math.abs(py(1.8) - py(0)), 0, 0, 2 * Math.PI); bg.stroke();
      const cornerBreak = hoop - side * Math.sqrt(6.75 ** 2 - 6.6 ** 2);
      bg.beginPath(); bg.moveTo(px(baseline), py(-6.6)); bg.lineTo(px(cornerBreak), py(-6.6));
      bg.moveTo(px(baseline), py(6.6)); bg.lineTo(px(cornerBreak), py(6.6)); bg.stroke();
      const three: Point[] = [];
      for (let index = 0; index <= 90; index += 1) {
        const y = -6.6 + (13.2 * index) / 90;
        three.push([hoop - side * Math.sqrt(Math.max(0, 6.75 ** 2 - y ** 2)), y]);
      }
      polyline(bg, three);
      const restricted: Point[] = [];
      for (let index = 0; index <= 45; index += 1) {
        const angle = -Math.PI / 2 + (index * Math.PI) / 45;
        restricted.push([hoop - side * 1.25 * Math.cos(angle), 1.25 * Math.sin(angle)]);
      }
      polyline(bg, restricted);
      bg.beginPath(); bg.moveTo(px(board), py(-0.9)); bg.lineTo(px(board), py(0.9)); bg.lineWidth = 2.5; bg.stroke();
      bg.beginPath(); bg.arc(px(hoop), py(0), 8, 0, 2 * Math.PI); bg.strokeStyle = "#ff7847"; bg.lineWidth = 3; bg.stroke();
    };
    drawBasketEnd(-1);
    if (fullCourt) drawBasketEnd(1);

    const heatmap = document.createElement("canvas");
    heatmap.width = W; heatmap.height = H;
    const heat = heatmap.getContext("2d")!;
    data.surface.forEach((cell) => {
      if (cell[3] < 0.04) return;
      const shown = present([cell[0], cell[1]]);
      const gradient = heat.createRadialGradient(px(shown[0]), py(shown[1]), 0, px(shown[0]), py(shown[1]), 15);
      gradient.addColorStop(0, `rgba(184,132,255,${0.09 + 0.52 * cell[3]})`);
      gradient.addColorStop(1, "rgba(184,132,255,0)");
      heat.beginPath(); heat.arc(px(shown[0]), py(shown[1]), 13, 0, 2 * Math.PI);
      heat.fillStyle = gradient; heat.fill();
    });

    let cumulative = 0;
    const cdf = data.surface.map((cell) => { cumulative += cell[2]; return cumulative; });
    const sampleLanding = (): Point => {
      const draw = Math.random() * cumulative;
      let low = 0; let high = cdf.length - 1;
      while (low < high) { const mid = (low + high) >> 1; if (cdf[mid] < draw) low = mid + 1; else high = mid; }
      const cell = data.surface[low];
      const normal = () => Math.sqrt(-2 * Math.log(Math.max(Math.random(), 1e-9))) * Math.cos(2 * Math.PI * Math.random());
      return [cell[0] + 0.18 * normal(), cell[1] + 0.18 * normal()];
    };
    const gumbel = () => { const u = Math.min(0.999999, Math.max(0.000001, Math.random())); return -Math.log(-Math.log(u)); };
    // Same fitted contest as the backend: utilities are already in logit units.
    const contestants: Contestant[] = [
      ...data.attackers.map((player) => ({ start: player.start, end: player.end, defender: false, friction: player.friction, outOfContest: player.action === "retreat" })),
      ...data.defenders.map((player) => ({ start: player.start, end: player.end, defender: true })),
    ];
    const bases = (point: Point): Winner[] => [
      ...data.attackers.map((player, index) => ({ team: "attack" as const, index, name: player.name, score: contestUtility(contestants[index], point, data.contest) })),
      ...data.defenders.map((player, index) => ({ team: "defence" as const, index, name: player.name, score: contestUtility(contestants[data.attackers.length + index], point, data.contest) })),
    ];
    const randomScenario = (): Scenario => {
      const point = landingModeRef.current === "real" ? data.actualLanding ?? at(data.ballTrack, data.actualReboundTime, data.shotStart)
        : sampleLanding();
      const players = bases(point).map((player) => ({ ...player, score: player.score + gumbel() }));
      return { landing: point, winner: players.reduce((best, player) => player.score > best.score ? player : best) };
    };
    const actualScenario = (): Scenario => {
      const landing = data.actualLanding ?? at(data.ballTrack, data.actualReboundTime, data.shotStart);
      const attackerIndex = data.attackers.findIndex((player) => player.id === data.actualRebounderId);
      const defenderIndex = data.defenders.findIndex((player) => player.id === data.actualRebounderId);
      if (attackerIndex >= 0) return { landing, winner: { team: "attack", index: attackerIndex, name: data.attackers[attackerIndex].name, score: 1 } };
      if (defenderIndex >= 0) return { landing, winner: { team: "defence", index: defenderIndex, name: data.defenders[defenderIndex].name, score: 1 } };
      const team = data.shot.actualOffensiveRebound ? "attack" : "defence";
      return { landing, winner: { team, index: 0, name: data.shot.actualRebounder, score: 1 } };
    };
    const recommendedScenario = (): Scenario => {
      const landing = data.actualLanding ?? at(data.ballTrack, data.actualReboundTime, data.shotStart);
      // The real landing, and the player the contest favors there: the same every time it plays.
      const options = bases(landing).filter((player) => !(player.team === "attack" && data.attackers[player.index].action === "retreat"));
      const best = options.reduce((top, player) => player.score > top.score ? player : top);
      const total = options.reduce((sum, player) => sum + Math.exp(player.score - best.score), 0);
      return { landing, winner: { ...best, chance: 1 / total } };
    };
    const scenario = mode === "actual" ? recommended ? recommendedScenario : actualScenario : randomScenario;

    const expectedOreb = () => {
      let total = 0;
      data.surface.forEach((cell) => {
        const shares = contestProbabilities(contestants, [cell[0], cell[1]], data.contest);
        total += cell[2] * shares.slice(0, data.attackers.length).reduce((sum, share) => sum + share, 0);
      });
      return total / cumulative;
    };
    const oreb = mode === "actual" ? 0 : expectedOreb();
    const active = data.attackers.filter((player) => player.active);
    const assignmentByName = new Map(data.assignments.map((row) => [row.player, row]));
    const shotClockLabel = (relativeTime: number) => data.shot.shotClock > 0
      ? `Shot clock ${Math.max(0, data.shot.shotClock - relativeTime).toFixed(1)} s`
      : "";

    const arrow = (start: Point, end: Point, colour: string, alpha = 1, dashed = true, emphasis = false) => {
      const shownStart = present(start); const shownEnd = present(end);
      const x1 = px(shownStart[0]); const y1 = py(shownStart[1]); const x2 = px(shownEnd[0]); const y2 = py(shownEnd[1]);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = emphasis ? 7 : dashed ? 3.5 : 2.2; ctx.setLineDash(dashed ? [9, 6] : [5, 5]);
      if (emphasis) { ctx.shadowColor = colour; ctx.shadowBlur = 16; }
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
      const arrowSize = emphasis ? 17 : 12;
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - arrowSize * Math.cos(angle - 0.48), y2 - arrowSize * Math.sin(angle - 0.48)); ctx.lineTo(x2 - arrowSize * Math.cos(angle + 0.48), y2 - arrowSize * Math.sin(angle + 0.48)); ctx.closePath(); ctx.fill(); ctx.restore();
    };
    type LabelBox = { x: number; y: number; w: number; h: number };
    let labelBoxes: LabelBox[] = [];
    let markerBoxes: LabelBox[] = [];
    const overlap = (a: LabelBox, b: LabelBox) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const player = (position: Point, name: string, colour: string, square = false, alpha = 1, highlightLabel = false, routeHighlight = false, hideLabel = false) => {
      const releasePosition = present(position);
      const shown = present(displayPosition(data, name, position));
      const x = px(shown[0]); const y = py(shown[1]); ctx.save(); ctx.globalAlpha = alpha;
      if (distance(shown, releasePosition) > 0.01) {
        ctx.strokeStyle = "#a4aebc"; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(px(releasePosition[0]), py(releasePosition[1])); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(px(releasePosition[0]), py(releasePosition[1]), 2, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
      }
      const markerRadius = (square ? 8 : routeHighlight ? recommended && paired ? 15 : 13 : recommended && paired ? 10 : 8) * dotScale();
      if (routeHighlight && !square) {
        ctx.beginPath(); ctx.arc(x, y, 21, 0, 2 * Math.PI); ctx.fillStyle = `${colour}28`; ctx.fill();
        ctx.shadowColor = colour; ctx.shadowBlur = 18;
      }
      ctx.beginPath(); if (square) ctx.roundRect(x - markerRadius, y - markerRadius, markerRadius * 2, markerRadius * 2, 4); else ctx.arc(x, y, markerRadius, 0, 2 * Math.PI);
      ctx.fillStyle = colour; ctx.fill(); ctx.strokeStyle = "#eef1f4"; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.shadowBlur = 0;
      if (hideLabel) { ctx.restore(); return; }
      const fullscreenLabels = paired && !!document.fullscreenElement?.contains(canvas);
      const label = surname(name);
      // Names a touch bigger than the dots' scale on Real play; the deeper zoom of the tall stage does not grow them further.
      const labelScale = currentZoomProgress > 0.75 ? fullscreenLabels ? 0.88 : 0.75 * 1.3 / currentCamera.zoom * (paired ? 1.2 : 1) : paired ? 1.2 : 1;
      // Real play's paired courts read their names a size up.
      const pairedBoost = paired ? 1.18 : 1;
      // Full screen draws the court much bigger: names keep a fixed size on screen instead of growing with it.
      const screenPx = (pixels: number) => pixels * viewWidth / Math.max(1, canvas.clientWidth) / currentCamera.zoom;
      // On a bigger monitor the court is drawn bigger too: names stop growing at about 14px on screen.
      const drawnSize = (paired ? routeHighlight ? 20 : 17 : routeHighlight ? 19 : 16) * labelScale * pairedBoost;
      const labelSize = fullscreenLabels ? screenPx(routeHighlight ? 15 : 13) : Math.min(drawnSize, screenPx(routeHighlight ? 16 : 14));
      const labelHeight = fullscreenLabels ? labelSize * 1.47 : (paired ? routeHighlight ? 29 : 25 : routeHighlight ? 27 : 23) * labelScale * pairedBoost * labelSize / drawnSize;
      ctx.font = `650 ${labelSize}px Inter, sans-serif`; const width = Math.max(42, ctx.measureText(label).width + 12);
      const labelGap = 15;
      // Clamp inside what the camera actually shows, so a zoomed half court
      // never pushes a name off the canvas.
      const view = visibleWorld();
      const labelMinX = Math.max(currentZoomProgress > 0.75 && fullCourt && !attackLeft ? midCourtX + 12 : courtLeft + 8, view.minX + 8);
      const labelMaxX = Math.max(labelMinX, Math.min(currentZoomProgress > 0.75 && fullCourt && attackLeft ? midCourtX - width - 12 : courtRight - width - 8, view.maxX - width - 8));
      const labelMinY = Math.max(viewHeight > H ? -Infinity : 40, view.minY + 8);
      const labelMaxY = Math.max(labelMinY, Math.min(viewHeight > H ? Infinity : 585, view.maxY - 8) - labelHeight);
      const candidates = [[x - width / 2, y - 40], [x - width / 2, y + labelGap], [x + labelGap, y - labelHeight / 2], [x - width - labelGap, y - labelHeight / 2], [x - width / 2, y - 62], [x - width / 2, y + 40]].map(([lx, ly]) => ({ x: Math.max(labelMinX, Math.min(labelMaxX, lx)), y: Math.max(labelMinY, Math.min(labelMaxY, ly)), w: width, h: labelHeight }));
      const score = (box: LabelBox) => [...labelBoxes, ...markerBoxes].reduce((sum, other) => sum + overlap(box, other), 0);
      const box = candidates.reduce((best, candidate) => score(candidate) < score(best) ? candidate : best);
      labelBoxes.push({x:box.x - 2, y:box.y - 2, w:box.w + 4, h:box.h + 4});
      const labelAccent = routeHighlight ? colour : highlightLabel ? "#ff7847" : "#657283";
      ctx.strokeStyle = labelAccent; ctx.lineWidth = highlightLabel || routeHighlight ? 2.2 : 0.8;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(box.x + box.w / 2, box.y + box.h / 2); ctx.stroke();
      rounded(box.x, box.y, width, labelHeight, 5, "rgba(7,9,13,.96)", highlightLabel || routeHighlight ? labelAccent : "#343b46");
      text(label, box.x + width / 2, box.y + labelHeight * 0.73, labelSize, "#e9edf1", routeHighlight ? 800 : 650, "center"); ctx.restore();
    };
    const drawHeat = (alpha: number) => {
      ctx.globalAlpha = alpha; ctx.drawImage(heatmap, 0, 0); ctx.globalAlpha = 1;
    };
    const drawCoverage = (opacity: number, attackPoints: Point[] = data.attackers.map(item => item.start), defencePoints: Point[] = data.defenders.map(item => item.start)) => {
      drawHeat(Math.min(0.58, opacity * 0.58));
      ctx.save();
      const attackReveal = clamp(opacity * 2.0);
      const defenceReveal = clamp((opacity - 0.42) * 1.75);
      // Each player's reach as a disc of their team color that fades toward its edge.
      for (const [points, rgb, reveal] of [[attackPoints, "255,120,71", attackReveal], [defencePoints, "57,133,209", defenceReveal]] as const) {
        if (reveal <= 0) continue;
        for (const raw of points) {
          const point = present(raw);
          const x = px(point[0]); const y = py(point[1]); const radius = COVERAGE_RADIUS_M * scaleX;
          const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
          gradient.addColorStop(0, `rgba(${rgb},${0.55 * reveal})`);
          gradient.addColorStop(0.55, `rgba(${rgb},${0.3 * reveal})`);
          gradient.addColorStop(1, `rgba(${rgb},0)`);
          ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fill();
        }
      }
      ctx.restore();
    };
    const routes = (elapsed: number, opacity = 1) => {
      active.forEach((item, index) => {
        const reveal = smooth((elapsed - times.routes - index * ROUTE_MS) / 700);
        if (reveal <= 0) return;
        arrow(item.start, mix(item.start, item.end, reveal), item.colour, opacity * reveal);
        ctx.globalAlpha = opacity * reveal;
        const target = present(item.end);
        ctx.beginPath(); ctx.arc(px(target[0]), py(target[1]), 23, 0, Math.PI * 2);
        ctx.fillStyle = `${item.colour}35`; ctx.fill(); ctx.strokeStyle = item.colour; ctx.lineWidth = 2; ctx.stroke();
        text(String(index + 1), px(target[0]), py(target[1]) + 5, 14, "#fff", 800, "center");
        ctx.globalAlpha = 1;
      });
    };
    const routeIndexAt = (elapsed: number) => {
      if (selectedRouteRef.current !== null) return data.attackers.findIndex(item => item.id === selectedRouteRef.current);
      if (phaseFrameRef.current === "routes-overview") return -1;
      if (routeCount <= 0 || elapsed < times.routes || elapsed >= times.coverage) return -1;
      const sequence = Math.min(routeCount - 1, Math.floor((elapsed - times.routes) / REAL_ROUTE_STEP_MS));
      return paired ? pairedRouteIndices[sequence] ?? -1 : sequence;
    };
    const drawRouteSpotlight = (elapsed: number) => {
      const index = routeIndexAt(elapsed);
      if (index < 0) return;
      const item = data.attackers[index];
      const shown = present(displayPosition(data, item.name, item.start));
      const x = px(shown[0]); const y = py(shown[1]);
      const gradient = ctx.createRadialGradient(x, y, 28, x, y, recommended ? 190 : 175);
      gradient.addColorStop(0, "rgba(9,11,15,0)");
      gradient.addColorStop(0.32, "rgba(9,11,15,.08)");
      gradient.addColorStop(1, "rgba(9,11,15,.82)");
      const view = visibleWorld();
      ctx.save(); ctx.fillStyle = gradient;
      ctx.fillRect(attackLeft ? 0 : midCourtX, view.minY, attackLeft ? midCourtX : W - midCourtX, view.maxY - view.minY);
      ctx.restore();
    };
    const routeProgress = (index: number, elapsed: number) => {
      if (selectedRouteRef.current !== null) return data.attackers[index].id === selectedRouteRef.current ? 1 : 0;
      if (phaseFrameRef.current === "routes-overview") return 1;
      const sequence = routeSequenceByIndex.get(index);
      if (sequence === undefined) return 0;
      return smooth((elapsed - times.routes - sequence * REAL_ROUTE_STEP_MS) / 1450);
    };
    const pairedRecommendedRoutes = (elapsed: number, opacity = 1, revealAll = false) => {
      data.attackers.forEach((item, index) => {
        if (selectedRouteRef.current !== null && item.id !== selectedRouteRef.current) return;
        if (!item.active && item.action !== "retreat") return;
        const sequence = routeSequenceByIndex.get(index);
        if (selectedRouteRef.current === null && !revealAll && sequence === undefined) return;
        const focused = !revealAll && index === routeIndexAt(elapsed);
        const reveal = revealAll || selectedRouteRef.current !== null ? 1 : smooth((elapsed - times.routes - (sequence ?? 0) * REAL_ROUTE_STEP_MS) / 1450);
        if (reveal <= 0) return;
        const routeOpacity = focused || revealAll ? opacity : opacity * 0.56;
        arrow(item.start, mix(item.start, item.end, reveal), item.colour, routeOpacity * reveal, true, focused);
        if (!item.active) return;
        ctx.save(); ctx.globalAlpha = routeOpacity * reveal;
        const target = present(item.end);
        const targetRadius = revealAll ? 5 : focused ? 36 : 29;
        if (focused) { ctx.shadowColor = item.colour; ctx.shadowBlur = 18; }
        ctx.beginPath(); ctx.arc(px(target[0]), py(target[1]), targetRadius, 0, Math.PI * 2);
        ctx.fillStyle = revealAll ? item.colour : `${item.colour}40`; ctx.fill(); ctx.strokeStyle = item.colour; ctx.lineWidth = revealAll ? 1.5 : focused ? 4 : 2.5; ctx.stroke();
        ctx.shadowBlur = 0;
        // Numbered in the order the routes are shown: the rebounders are 1, 2, 3.
        if (!revealAll) text(String((sequence ?? index) + 1), px(target[0]), py(target[1]) + 6, focused ? 18 : 16, "#fff", 800, "center");
        ctx.restore();
      });
    };
    const observedRoutes = data.attackers.map((item) => observedRoute(item.track, data.actualReboundTime));
    const drawObservedRoutes = (elapsed: number, opacity = 1, revealAll = false) => {
      observedRoutes.forEach((route, index) => {
        if (selectedRouteRef.current !== null && data.attackers[index].id !== selectedRouteRef.current) return;
        if (route.length < 2) return;
        const sequence = routeSequenceByIndex.get(index);
        if (selectedRouteRef.current === null && !revealAll && paired && sequence === undefined) return;
        const focused = !revealAll && index === routeIndexAt(elapsed);
        const reveal = revealAll || selectedRouteRef.current !== null ? 1 : smooth((elapsed - times.routes - (paired ? sequence ?? 0 : index) * REAL_ROUTE_STEP_MS) / 1450);
        if (reveal <= 0) return;
        const shown = route.slice(0, Math.max(2, Math.ceil(route.length * reveal))).map(present);
        ctx.save(); ctx.globalAlpha = (focused || revealAll ? opacity : opacity * 0.56) * reveal;
        ctx.strokeStyle = data.attackers[index].colour; ctx.lineWidth = focused ? 7 : 3.5; ctx.lineJoin = "round"; ctx.lineCap = "round";
        if (focused) { ctx.shadowColor = data.attackers[index].colour; ctx.shadowBlur = 16; }
        ctx.beginPath(); shown.forEach((point, pointIndex) => pointIndex ? ctx.lineTo(px(point[0]), py(point[1])) : ctx.moveTo(px(point[0]), py(point[1]))); ctx.stroke();
        ctx.restore();
      });
    };
    const projectedDefenceRoutes = (elapsed: number) => data.defenders.forEach((item) => {
      const index = data.attackers.findIndex(attacker => attacker.name === item.matchup);
      if (index < 0) return;
      const reveal = routeProgress(index, elapsed);
      if (reveal > 0) arrow(item.start, mix(item.start, item.end, reveal), "#65aef2", routeIndexAt(elapsed) === index ? 0.9 : 0.3, false);
    });
    const releaseZoomAt = (elapsed: number) => phaseFrameRef.current === "landing" ? 1 : smooth((elapsed - (PRE_MS - 450)) / 900);
    const simulatedBall = (point: Point, progress: number): Point => {
      if (progress <= 0.58) {
        const t = progress / 0.58; const start = data.shotStart; const control: Point = [(start[0] + HOOP_X) / 2, start[1] / 2];
        return [(1 - t) ** 2 * start[0] + 2 * (1 - t) * t * control[0] + t * t * HOOP_X, (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * control[1]];
      }
      const t = smooth((progress - 0.58) / 0.42);
      if (point[0] >= BOARD_X) return mix([HOOP_X, 0], point, t);
      const crossing = point[1] * ((BOARD_X - HOOP_X) / (point[0] - HOOP_X));
      if (Math.abs(crossing) >= 0.95) return mix([HOOP_X, 0], point, t);
      const side = Math.sign(point[1] || data.shotStart[1] || 1);
      const waypoint: Point = [BOARD_X + 0.12, side * 1.18];
      return t < 0.56 ? mix([HOOP_X, 0], waypoint, smooth(t / 0.56)) : mix(waypoint, point, smooth((t - 0.56) / 0.44));
    };
    const chrome = (elapsed: number, label: string, centreX = halfCourtCentreX) => {
      if (mode === "actual") {
        const still = isStill();
        // Bottom rows sit at the bottom of a tall stage too.
        const low = bandTop();
        const zoomProgress = releaseZoomAt(elapsed);
        const halfLeft = attackLeft ? courtLeft : midCourtX + 10;
        const halfRight = attackLeft ? midCourtX - 10 : courtRight;
        const chromeLeft = Math.max(10, screenX(courtLeft + (halfLeft - courtLeft) * zoomProgress));
        const chromeRight = Math.min(W - 10, screenX(courtRight + (halfRight - courtRight) * zoomProgress));
        const routeIndex = routeIndexAt(elapsed);
        if (routeIndex >= 0) {
          const item = data.attackers[routeIndex];
          const playerMatch = matchRef.current?.players[item.id];
          const pillLabel = playerMatch == null ? surname(item.name) : `${surname(item.name)} · ${Math.round(100 * playerMatch)}% match`;
          // About 15px on screen whatever the canvas is drawn at, and never wider than the court shown.
          const unitsPerPixel = viewWidth / Math.max(1, canvas.clientWidth);
          let pillSize = document.fullscreenElement?.contains(canvas) ? 15 * unitsPerPixel : Math.min(Math.max(23, 15 * unitsPerPixel), 17 * unitsPerPixel);
          ctx.font = `750 ${pillSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
          const room = Math.max(200, chromeRight - chromeLeft - 8);
          const measured = ctx.measureText(pillLabel).width + pillSize * 1.4;
          if (measured > room) pillSize *= room / measured;
          ctx.font = `750 ${pillSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
          const pillWidth = Math.min(room, Math.max(270, ctx.measureText(pillLabel).width + pillSize * 1.4));
          const pillHeight = pillSize * 1.55;
          const pillTop = 607 + low - pillHeight;
          rounded(centreX - pillWidth / 2, pillTop, pillWidth, pillHeight, pillHeight / 4, "rgba(7,9,13,.96)", item.colour);
          text(pillLabel, centreX, pillTop + pillHeight / 2 + pillSize * 0.36, pillSize, "#fff", 750, "center");
          if (selectedRouteRef.current !== null) {
            const note = recommended && item.action === "hold" ? "Long rebound" : !recommended && observedRoutes[routeIndex].length < 2 ? "Observed route unavailable" : "";
            if (note) text(note, centreX, pillTop - pillSize * 0.4, pillSize * 0.6, "#a6b0bf", 600, "center");
          }
        }
        if (still) return;
        ctx.fillStyle = "#29313d"; ctx.fillRect(chromeLeft, 623 + low, chromeRight - chromeLeft, 3);
        ctx.fillStyle = recommended ? "#ffad71" : "#7ebeff"; ctx.fillRect(chromeLeft, 623 + low, (chromeRight - chromeLeft) * elapsed / times.total, 3);
        return;
      }
      const tactical = elapsed >= times.heat && elapsed < times.ready;
      const step = elapsed < times.heat ? 0 : elapsed < times.routes ? 1 : elapsed < times.move ? 2 : elapsed < times.reset ? 3 : elapsed < times.ready ? 4 : 5;
      text("PROBABILISTIC LAB", 740, 48, 14, "#ff956e", 800);
      text(label, 740, 82, 24, "#fff", 800);
      ["Real tracking", "Landing heatmap", "Player routes", "Move to the zones", "Return to release", "Simulate rebound"].forEach((value, index) => {
        rounded(735, 107 + index * 34, 245, 29, 6, index === step ? "#2d251f" : "#11161e", index === step ? "#ff9468" : undefined);
        text(`${index + 1}   ${value}`, 748, 127 + index * 34, 19, index === step ? "#fff" : "#7d8899", 650);
      });
      text(tactical ? "MODEL RECOMMENDATION" : elapsed < PRE_MS ? "OBSERVED TRACKING" : "SIMULATED OUTCOME", 740, 348, 14, tactical ? "#ffc879" : "#79bdff", 800);
      active.forEach((item, index) => {
        const visible = elapsed >= times.routes + index * ROUTE_MS;
        ctx.globalAlpha = visible ? 1 : 0.38;
        rounded(740, 365 + index * 43, 23, 23, 6, item.colour);
        text(String(index + 1), 752, 382 + index * 43, 12, "#fff", 800, "center");
        text(surname(item.name), 773, 377 + index * 43, 19, "#fff", 700);
        const travel = assignmentByName.get(item.name)?.distance_m ?? distance(item.start, item.end);
        text(`${travel.toFixed(1)}m to assigned zone`, 773, 395 + index * 43, 15, "#a6b0bf", 500);
        ctx.globalAlpha = 1;
      });
      text(`${surname(data.shot.shooter)} · shooter / balance`, 740, 556, 15, "#a6b0bf", 600);
      text(`Model OFF rebound: ${Math.round(oreb * 100)}%`, 740, 582, 15, "#ff956e", 700);
      ctx.fillStyle = "#29313d"; ctx.fillRect(56, 623, 660, 3);
      ctx.fillStyle = "#ff8a5d"; ctx.fillRect(56, 623, 660 * elapsed / times.total, 3);
      text(viewWidth < W ? label : "● Attack    ■ Defense    ○ Target zone", 56, 31, viewWidth < W ? 22 : 15, "#a6b0bf", 600);
      text(tactical ? "TACTICAL WALKTHROUGH · NOT THE OBSERVED MOVEMENT" : "", 385, 603, 10, "#ffc879", 700, "center");
    };
    const draw = (simulation: Scenario, elapsed: number) => {
      latest = { scenario: simulation, elapsed };
      const still = isStill();
      if (mode === "actual") {
        // The stage turns tall as soon as the camera starts to zoom, so the zoom itself stays smooth.
        const halfCourt = releaseZoomAt(elapsed) > 0.01;
        if (stageRef.current?.classList.contains("is-half-court") !== halfCourt) {
          stageRef.current?.classList.toggle("is-half-court", halfCourt);
          resize();
          return;
        }
      }
      ctx.clearRect(0, -bandTop(), W, viewHeight);
      ctx.save();
      currentCamera = { zoom: 1, centreX: W / 2 };
      if (mode === "actual") {
        const zoomProgress = releaseZoomAt(elapsed);
        currentZoomProgress = zoomProgress;
        stageRef.current?.classList.toggle("is-half-court", zoomProgress > 0.01);
        const fullscreenComparison = paired && !!document.fullscreenElement?.contains(canvas);
        // On the tall stage the half court fills most of its height, with room for corner players and the captions.
        const halfZoom = viewHeight > H ? Math.min(0.88 * viewHeight / (2 * Math.abs(py(HALF_WIDTH) - 325)), 0.9 * W / Math.abs(midCourtX - (attackLeft ? courtLeft : courtRight))) : 1.30;
        const zoom = fullscreenComparison ? 1 + 0.12 * zoomProgress : 1 + (halfZoom - 1) * zoomProgress;
        const cameraCentreX = W / 2 + (halfCourtCentreX - W / 2) * zoomProgress;
        currentCamera = { zoom, centreX: cameraCentreX };
        ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom); ctx.translate(-cameraCentreX, -H / 2);
        const clipLeft = attackLeft ? 0 : midCourtX * zoomProgress;
        const clipRight = attackLeft ? W - (W - midCourtX) * zoomProgress : W;
        // Clip only sideways. A clip at the unscaled canvas height would leave
        // an unpaintable band once the camera zooms in.
        const view = visibleWorld();
        ctx.beginPath(); ctx.rect(clipLeft, view.minY, clipRight - clipLeft, view.maxY - view.minY); ctx.clip();
      }
      ctx.drawImage(staticCourt, 0, 0);
      let phase: number; let raw: number; let attack: Point[]; let defence: Point[]; let ball: Point; let clock: string;
      const coverageVisible = mode === "actual" && elapsed >= times.coverage && elapsed < times.ready;
      if (elapsed < PRE_MS) {
        phase = 0; raw = clamp(elapsed / PRE_MS); const time = -3.2 + 3.2 * raw;
        attack = data.attackers.map((item) => at(item.track, time, item.start)); defence = data.defenders.map((item) => at(item.track, time, item.start)); ball = at(data.ballTrack, time, data.shotStart); clock = mode === "actual" ? shotClockLabel(time) : `${(-time).toFixed(1)} s`;
      } else if (elapsed < times.ready) {
        phase = 1; raw = 0;
        defence = data.defenders.map((item) => item.start); ball = data.shotStart;
        if (mode === "actual") {
          attack = data.attackers.map((item) => item.start);
          if (elapsed >= times.routes) {
            // Each marker walks the whole route being drawn for it. One shared
            // clock left the spotlighted player far short of their own line.
            const observedTime = (index: number) => routeProgress(index, elapsed) * data.actualReboundTime;
            attack = data.attackers.map((item, index) => at(item.track, observedTime(index), item.start));
            defence = data.defenders.map((item) => {
              const matched = data.attackers.findIndex((attacker) => attacker.name === item.matchup);
              return at(item.track, matched < 0 ? 0 : observedTime(matched), item.start);
            });
          }
          if (coverageVisible) {
            attack = coveragePositions.attack;
            defence = coveragePositions.defence;
            // This stage is the frame in which the ball reaches the rim, so the
            // ball belongs at the rim, not back at the release point.
            ball = at(data.ballTrack, rimContactTime(data), [HOOP_X, 0]);
            drawCoverage(1, attack, defence);
          } else {
          const heatAlpha = phaseFrameRef.current === "landing" ? 1 : elapsed < times.fade ? smooth((elapsed - times.heat) / 650) : 0.52;
          drawHeat(heatAlpha);
          if (paired && elapsed >= times.routes) drawRouteSpotlight(elapsed);
          if (recommended) {
            if (paired) pairedRecommendedRoutes(elapsed, 1, phaseFrameRef.current === "routes-overview");
            else routes(elapsed, 1);
            if (elapsed >= times.routes) {
              if (!paired) data.attackers.filter(item => item.action === "retreat").forEach(item => arrow(item.start, item.end, item.colour, 0.75));
              if (paired) {
                ({ attack, defence } = recommendedPositions(data, index => routeProgress(index, elapsed)));
                projectedDefenceRoutes(elapsed);
              }
            }
          } else drawObservedRoutes(elapsed, 1, phaseFrameRef.current === "routes-overview");
          }
          clock = shotClockLabel(0);
        } else {
          const movement = elapsed < times.move ? 0 : elapsed < times.reset
            ? smooth((elapsed - times.move) / (MOVE_MS - 400))
            : 1 - smooth((elapsed - times.reset) / (RETURN_MS - 250));
          attack = data.attackers.map((item) => mix(item.start, item.end, movement));
          const heatAlpha = elapsed < times.fade ? smooth((elapsed - times.heat) / 650)
            : 1 - 0.8 * smooth((elapsed - times.fade) / FADE_MS);
          const returnAlpha = elapsed < times.reset ? 1 : 1 - smooth((elapsed - times.reset) / RETURN_MS);
          drawHeat(heatAlpha * returnAlpha);
          routes(elapsed, returnAlpha);
          if (elapsed >= times.routes) data.attackers.filter(item => item.action === "retreat").forEach(item => arrow(item.start, item.end, item.colour, 0.7 * returnAlpha));
          clock = elapsed < times.fade ? "Likely landing" : elapsed < times.routes ? "Read the space"
            : elapsed < times.move ? active.length ? `Route ${Math.min(active.length, 1 + Math.floor((elapsed - times.routes) / ROUTE_MS))} / ${active.length}` : "Transition cover"
            : elapsed < times.reset ? "Go to the zones" : elapsed < times.settle ? "Back to release" : "Ready…";
          if (elapsed >= times.move && elapsed < times.reset) {
            data.attackers.forEach((item) => {
              if (!item.active) return;
              ctx.beginPath(); ctx.arc(px(item.start[0]), py(item.start[1]), 8, 0, Math.PI * 2);
              ctx.strokeStyle = item.colour; ctx.lineWidth = 1; ctx.stroke();
            });
          }
        }
      } else {
        phase = 2; raw = clamp((elapsed - times.ready) / (times.total - times.ready));
        const reboundTime = mode === "actual" ? data.actualReboundTime : data.flightTime;
        if (mode === "actual") {
          const time = raw * reboundTime;
          if (recommended) {
            ({ attack, defence } = recommendedPositions(data, index => delayedMovement(raw, reboundTime, data.attackers[index].movementDelayS)));
            if (raw > 0.82) {
              const close = smooth((raw - 0.82) / 0.18);
              if (simulation.winner.team === "attack" && attack[simulation.winner.index] && time > (data.attackers[simulation.winner.index].movementDelayS ?? 0)) attack[simulation.winner.index] = mix(attack[simulation.winner.index], simulation.landing, close);
              if (simulation.winner.team === "defence" && defence[simulation.winner.index]) defence[simulation.winner.index] = mix(defence[simulation.winner.index], simulation.landing, close);
            }
          } else {
            attack = data.attackers.map((item) => at(item.track, time, item.start));
            defence = data.defenders.map((item) => at(item.track, time, item.start));
          }
          ball = at(data.ballTrack, time, data.shotStart);
        } else {
          ({ attack, defence } = recommendedPositions(data, index => delayedMovement(raw, reboundTime, data.attackers[index].movementDelayS, 0.88)));
          if (raw > 0.82) {
            const close = smooth((raw - 0.82) / 0.18); const winner = simulation.winner;
            if (winner.team === "attack" && attack[winner.index] && raw * reboundTime > (data.attackers[winner.index].movementDelayS ?? 0)) attack[winner.index] = mix(attack[winner.index], simulation.landing, close);
            if (winner.team === "defence" && defence[winner.index]) defence[winner.index] = mix(defence[winner.index], simulation.landing, close);
          }
          ball = simulatedBall(simulation.landing, raw);
        }
        clock = mode === "actual" ? shotClockLabel(raw * reboundTime) : `+${(raw * reboundTime).toFixed(1)} s`;

      }
      labelBoxes = [];
      markerBoxes = [...data.attackers.map((item, index) => present(displayPosition(data, item.name, attack[index]))), ...defence.map(present)].map((point) => ({x:px(point[0]) - 11, y:py(point[1]) - 11, w:22, h:22}));
      const winnerVisible = mode === "actual" && phase === 2 && raw > 0.9;
      const winnerAttacker = recommended
        ? simulation.winner.team === "attack" ? simulation.winner.index : -1
        : data.attackers.findIndex((item) => item.id === data.actualRebounderId);
      const winnerDefender = recommended
        ? simulation.winner.team === "defence" ? simulation.winner.index : -1
        : data.defenders.findIndex((item) => item.id === data.actualRebounderId);
      const editing = recommended && phaseFrameRef.current === "routes-overview" ? editRef.current : null;
      const editIndex = editing && editing.selectedId !== null ? data.attackers.findIndex(item => item.id === editing.selectedId) : -1;
      // While a player is dragged the rest fade, all but the defender answering them.
      const dragging = editIndex >= 0 && draggingRef.current;
      const draggedName = dragging ? data.attackers[editIndex].name : null;
      const editReach = editIndex >= 0 ? editing!.reachFor(editing!.selectedId!) : null;
      if (editReach) {
        // The ground the run covers, all of it open; the lines say which role each spot means.
        const trace = (points: Point[]) => { ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(px(point[0]), py(point[1])) : ctx.moveTo(px(point[0]), py(point[1]))); ctx.closePath(); };
        const ring = (radius: number) => Array.from({ length: 96 }, (_, step): Point => present([HOOP_X + radius * Math.cos(step * Math.PI / 48), radius * Math.sin(step * Math.PI / 48)]));
        const outline = reachOutline(editReach).map(present);
        ctx.save();
        // Everything stays on the half court.
        trace(([[BASELINE, -HALF_WIDTH], [0, -HALF_WIDTH], [0, HALF_WIDTH], [BASELINE, HALF_WIDTH]] as Point[]).map(present)); ctx.clip();
        trace(outline); ctx.fillStyle = "rgba(255,120,71,.2)"; ctx.fill();
        ctx.setLineDash([6, 5]); ctx.strokeStyle = "rgba(255,120,71,.85)"; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.setLineDash([3, 4]); ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 1.2;
        trace(ring(CRASH_RADIUS_M)); ctx.stroke();
        const backFrom = present([HOOP_X + BACK_DEPTH_M, -HALF_WIDTH]), backTo = present([HOOP_X + BACK_DEPTH_M, HALF_WIDTH]);
        ctx.beginPath(); ctx.moveTo(px(backFrom[0]), py(backFrom[1])); ctx.lineTo(px(backTo[0]), py(backTo[1])); ctx.stroke();
        ctx.setLineDash([]); ctx.fillStyle = "rgba(255,255,255,.78)"; ctx.font = "600 10px 'DM Sans', system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ([[HOOP_X + 1.2, -2.8, "Crash"], [HOOP_X + 5.4, -6.4, "Long rebound"], [HOOP_X + 8.6, -6.4, "Get back"]] as Array<[number, number, string]>).forEach(([x, y, label]) => {
          const at = present([x, y]); ctx.fillText(label, px(at[0]), py(at[1]));
        });
        ctx.restore();
      }
      const routeFocusIndex = mode === "actual" && phase === 1 ? routeIndexAt(elapsed) : -1;
      // Names stay on the Player routes still; elsewhere in the routes phase the share tags carry them.
      const hideRouteLabels = mode === "actual" && phase === 1 && elapsed >= times.routes && !(phaseFrameRef.current === "routes-overview" && !editRef.current);
      if (recommended && phase === 1 && elapsed >= times.routes) {
        ctx.save(); ctx.strokeStyle = "#8bc8ef"; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
        data.defenders.forEach((item, index) => {
          const matched = data.attackers.findIndex(attacker => attacker.name === item.matchup);
          if (matched < 0 || routeFocusIndex >= 0 && matched !== routeFocusIndex) return;
          const from = present(defence[index]), to = present(attack[matched]);
          ctx.globalAlpha = coverageVisible || matched === routeFocusIndex ? 0.8 : 0.35;
          ctx.beginPath(); ctx.moveTo(px(from[0]), py(from[1])); ctx.lineTo(px(to[0]), py(to[1])); ctx.stroke();
        });
        ctx.restore();
      }
      // Editing one player: only they and their defender keep a name and a share, so the court stays readable.
      const editFocus = editIndex >= 0 ? data.attackers[editIndex].name : null;
      data.attackers.forEach((item, index) => {
        if (winnerVisible && index === winnerAttacker) return;
        const focusAlpha = routeFocusIndex >= 0 && index !== routeFocusIndex ? 0.13 : 1;
        // Every attacker in one attack color; roles read from the side panel and the routes.
        const visibleColour = ATTACK_COLOR;
        player(attack[index], item.name, visibleColour, false, editIndex >= 0 && index !== editIndex ? dragging ? 0.22 : 0.75 : focusAlpha, false, index === routeFocusIndex || index === editIndex, (hideRouteLabels || editFocus !== null) && index !== editIndex);
      });
      // A pencil on every attacker the coach can move.
      if (editing) data.attackers.forEach((item, index) => {
        if (!editing.editableIds.includes(item.id)) return;
        const shown = present(displayPosition(data, item.name, attack[index]));
        const x = px(shown[0]) + 13; const y = py(shown[1]) - 13; const on = index === editIndex;
        ctx.save(); ctx.beginPath(); ctx.arc(x, y, 9, 0, 2 * Math.PI);
        ctx.fillStyle = on ? "#ff7847" : "#f4f6f8"; ctx.fill(); ctx.strokeStyle = "#090b0f"; ctx.lineWidth = 1.5; ctx.stroke();
        text("✎", x, y + 4.5, 12, on ? "#1a0d06" : "#3a2010", 800, "center"); ctx.restore();
      });
      data.defenders.forEach((item, index) => {
        if (winnerVisible && index === winnerDefender) return;
        const matchedFocus = recommended && routeFocusIndex >= 0 && item.matchup === data.attackers[routeFocusIndex].name;
        const defenderAlpha = dragging ? item.matchup === draggedName ? 1 : 0.22 : matchedFocus || coverageVisible ? 1 : routeFocusIndex >= 0 ? 0.1 : phase === 1 ? 0.48 : 1;
        player(defence[index], item.name, "#3985d1", true, defenderAlpha, false, matchedFocus, hideRouteLabels || editFocus !== null && item.matchup !== editFocus);
      });
      // Each player's share of the rebound, while everyone stands on their spot at the rim.
      const playerShares = sharesRef.current;
      // Not on the Player routes still, which shows the routes alone (Edit keeps them while dragging).
      const routesStill = phaseFrameRef.current === "routes-overview" && !editRef.current;
      if (playerShares && mode === "actual" && phase === 1 && elapsed >= times.coverage - 2 && !routesStill) {
        const tag = (position: Point, name: string, id: number, defender: boolean, faded: boolean) => {
          const share = playerShares[String(id)];
          if (share == null || share < 0.005) return;
          const shown = present(displayPosition(data, name, position));
          // About 24 canvas units on screen, whatever the zoom, on the free side of the player.
          const fullscreenTags = paired && !!document.fullscreenElement?.contains(canvas);
          const tagPx = (pixels: number) => pixels * viewWidth / Math.max(1, canvas.clientWidth) / currentCamera.zoom;
          const size = fullscreenTags ? tagPx(13) : Math.min((paired ? 24 : 20) / currentCamera.zoom, tagPx(14)); const label = `${surname(name)} ${Math.round(100 * share)}%`;
          ctx.save(); ctx.font = `800 ${size}px Inter, ui-sans-serif, system-ui, sans-serif`;
          const width = ctx.measureText(label).width + size * 0.8; const height = size * 1.4;
          const cx = px(shown[0]), cy = py(shown[1]); const gapAway = 14 * dotScale() + 4;
          const options = [[cx - width / 2, cy + gapAway], [cx - width / 2, cy - gapAway - height], [cx + gapAway, cy - height / 2], [cx - gapAway - width, cy - height / 2], [cx + gapAway * 0.7, cy + gapAway * 0.7], [cx - gapAway * 0.7 - width, cy + gapAway * 0.7],
            // Further out, for a crowd at the rim: never one share on top of another.
            [cx - width / 2, cy + gapAway + height * 1.1], [cx - width / 2, cy - gapAway - height * 2.1], [cx + gapAway + width * 0.6, cy - height / 2], [cx - gapAway - width * 1.6, cy - height / 2]]
            .map(([x, y]) => ({ x, y, w: width, h: height }));
          const crowd = (box: LabelBox) => [...labelBoxes, ...markerBoxes].reduce((sum, other) => sum + overlap(box, other), 0);
          const box = options.reduce((best, option) => crowd(option) < crowd(best) - 1 ? option : best);
          labelBoxes.push(box);
          if (faded) ctx.globalAlpha = 0.22;
          rounded(box.x, box.y, width, height, height / 2, defender ? "rgba(17,52,86,.94)" : "rgba(74,28,10,.94)", defender ? "#3985d1" : "#ff7847");
          text(label, box.x + width / 2, box.y + height / 2 + size * 0.36, size, "#fff", 800, "center"); ctx.restore();
        };
        data.attackers.forEach((item, index) => { if (editFocus === null || index === editIndex) tag(attack[index], item.name, item.id, false, dragging && index !== editIndex); });
        data.defenders.forEach((item, index) => { if (editFocus === null || item.matchup === editFocus) tag(defence[index], item.name, item.id, true, dragging && item.matchup !== draggedName); });
      }
      const shownBall = present(ball);
      {
        // A basketball, seams and all, so the ball never reads as one more attacker.
        const bx = px(shownBall[0]), by = py(shownBall[1]), r = 8;
        ctx.save();
        ctx.beginPath(); ctx.arc(bx, by, r, 0, 2 * Math.PI); ctx.fillStyle = "#f08a3c"; ctx.fill();
        ctx.clip();
        ctx.strokeStyle = "#2a1408"; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(bx - r, by); ctx.lineTo(bx + r, by); ctx.moveTo(bx, by - r); ctx.lineTo(bx, by + r); ctx.stroke();
        ctx.beginPath(); ctx.arc(bx - r * 1.55, by, r * 1.15, -Math.PI / 3, Math.PI / 3); ctx.stroke();
        ctx.beginPath(); ctx.arc(bx + r * 1.55, by, r * 1.15, Math.PI - Math.PI / 3, Math.PI + Math.PI / 3); ctx.stroke();
        ctx.restore();
        ctx.beginPath(); ctx.arc(bx, by, r, 0, 2 * Math.PI); ctx.strokeStyle = "#2a1408"; ctx.lineWidth = 1.4; ctx.stroke();
      }
      if (phase === 2 && raw > 0.75) { const shownLanding = present(simulation.landing); ctx.beginPath(); ctx.arc(px(shownLanding[0]), py(shownLanding[1]), 18, 0, 2 * Math.PI); ctx.strokeStyle = "#ff7847"; ctx.lineWidth = 3; ctx.stroke(); }
      if (mode === "simulation" && phase === 2 && raw > 0.92) { const winner = simulation.winner; rounded(125, 65, 500, 40, 8, winner.team === "attack" ? "#b94f32" : "#246aa7"); text(`${winner.team === "attack" ? "OFFENSIVE" : "DEFENSIVE"} REBOUND · ${winner.name}`, 375, 91, 13, "#fff", 800, "center"); }
      if (winnerVisible) {
        if (winnerAttacker >= 0) {
          const item = data.attackers[winnerAttacker];
          const winnerColour = ATTACK_COLOR;
          player(attack[winnerAttacker], item.name, winnerColour, false, 1, true);
        }
        if (winnerDefender >= 0) { const item = data.defenders[winnerDefender]; player(defence[winnerDefender], item.name, "#3985d1", true, 1, true); }
      }
      // Captions, banners and the progress bar belong to the canvas, not to the
      // court: leave the camera before drawing them or the zoom crops them.
      ctx.restore();
      const overlayCentreX = screenX(halfCourtCentreX);
      if (winnerVisible) {
        const bannerWidth = 400; const bannerX = overlayCentreX - bannerWidth / 2; const lift = 0;
        rounded(bannerX, 531 - lift + bandTop(), bannerWidth, 72 + lift, 10, "rgba(5,7,10,.92)", "#ff7847");
        text(recommended ? "Most likely rebound" : "Observed rebound", overlayCentreX, 554 - lift + bandTop(), 20, "#ffac89", 600, "center");
        const winnerName = recommended ? `${simulation.winner.name}${simulation.winner.chance != null ? ` · ${Math.round(100 * simulation.winner.chance)}%` : ""}` : data.shot.actualRebounder;
        ctx.font = "700 27px Inter, ui-sans-serif, system-ui, sans-serif";
        const winnerSize = Math.min(27, 27 * (bannerWidth - 32) / Math.max(1, ctx.measureText(winnerName).width));
        text(winnerName, overlayCentreX, 585 - lift + bandTop(), winnerSize, "#fff", 700, "center");
      }
      if (mode === "actual" && shotClockRef.current) shotClockRef.current.textContent = clock;
      if (mode === "actual") {
        const sharedTime = elapsed < PRE_MS
          ? -3.2 + 3.2 * clamp(elapsed / PRE_MS)
          : elapsed < times.ready ? 0
            : clamp((elapsed - times.ready) / (times.total - times.ready)) * data.actualReboundTime;
        onClockChange?.(shotClockLabel(sharedTime));
        const currentPhase = elapsed < PRE_MS ? "build-up" : elapsed < times.fade ? "landing" : elapsed < times.coverage ? "routes" : elapsed < times.ready ? "coverage" : "outcome";
        currentPhaseRef.current = currentPhase;
        onPhaseChange?.(currentPhase);
      }
      chrome(elapsed, clock, overlayCentreX);
    };
    const frames = realPlayPhaseFrames(routeCount, data.actualReboundTime);
    // Client pixels back to court meters, undoing the canvas scale, the camera and the mirror.
    const toCourt = (clientX: number, clientY: number): Point => {
      const rect = canvas.getBoundingClientRect();
      const viewX = (clientX - rect.left) / rect.width * viewWidth - viewOffsetX;
      const viewY = (clientY - rect.top) / rect.height * viewHeight - bandTop();
      const worldX = (viewX - W / 2) / currentCamera.zoom + currentCamera.centreX;
      const worldY = (viewY - H / 2) / currentCamera.zoom + H / 2;
      return present([(worldX - courtLeft) / scaleX + courtXMin, (worldY - 325) / scaleY]);
    };
    engineRef.current = { draw, scenario, ready: times.ready, total: times.total, frames, toCourt };
    const initial = scenario(); scenarioRef.current = initial;
    // A changed plan on the same play keeps the frame being looked at: Player routes shows the new routes at once.
    const samePlay = previousShotRef.current === data.shot.id;
    const keepRoutes = samePlay && phaseFrameRef.current === "routes-overview";
    const keepCoverage = samePlay && !keepRoutes && currentPhaseRef.current === "coverage";
    previousShotRef.current = data.shot.id;
    phaseFrameRef.current = keepRoutes ? "routes-overview" : keepCoverage ? "coverage" : isStill() ? "routes-overview" : null;
    selectedRouteRef.current = null;
    elapsedRef.current = keepCoverage ? times.coverage : keepRoutes || isStill() ? times.coverage - 1 : 0;
    resize(); draw(initial, elapsedRef.current);
    const observer = new ResizeObserver(resize); observer.observe(canvas);
    setSimulationStep(-1);
    const initialStill = isStill();
    setRunning(false); setStatus(mode === "actual" ? initialStill ? `${recommended ? "Recommended" : "Observed"} movement at a glance` : `Ready — play ${recommended ? "the recommended positioning" : "the observed possession"}` : landingModeRef.current === "random" ? "Ready — each run samples a new landing" : "Ready — the ball lands where it did in the game");
    return () => { observer.disconnect(); engineRef.current = null; runRef.current += 1; if (frameRef.current) cancelAnimationFrame(frameRef.current); };

  }, [data, mode, compact, movement, paired, routePlayerIds, onClockChange, onPhaseChange]);

  // Starting playback and toggling it are separate, because a phase button
  // pressed while the replay runs has to seek and keep running.
  const startPlayback = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (mode === "actual" && presentationRef.current === "still") return;
    // Paused on the routes still or on one player's route, Play draws the routes from their start,
    // as every other step plays from its own start, instead of jumping on to the coverage.
    if (phaseFrameRef.current === "routes-overview" || phaseFrameRef.current === "routes") elapsedRef.current = engine.frames.routes;
    phaseFrameRef.current = null;
    selectedRouteRef.current = null;
    if (elapsedRef.current >= engine.total) { elapsedRef.current = 0; scenarioRef.current = engine.scenario(); }
    const simulation = scenarioRef.current ?? engine.scenario(); scenarioRef.current = simulation;
    const run = ++runRef.current; let previous = performance.now(); let lastStep = ""; let lastSimulationStep = -2;
    setRunning(true);
    const frame = (now: number) => {
      if (run !== runRef.current || !engineRef.current) return;
      const next = elapsedRef.current + (now - previous) * speedRef.current * PLAYBACK_BASE_RATE; previous = now;
      const elapsed = Math.min(engine.total, next);
      elapsedRef.current = elapsed; engine.draw(simulation, elapsed);
      const recommended = mode === "actual" && movement === "recommended";
      const routeCount = paired ? routePlayerIds?.length ?? data.attackers.filter(item => item.active || item.action === "retreat").length : recommended
        ? data.attackers.filter(item => item.active || item.action === "retreat").length
        : data.attackers.filter(item => observedRoute(item.track, data.actualReboundTime).length > 1).length;
      const times = mode === "actual"
        ? realPlayTimeline(routeCount, data.actualReboundTime)
        : playbackTimeline(data.attackers.filter((item) => item.active).length, mode, data.actualReboundTime);
      if (mode === "simulation") {
        const nextSimulationStep = elapsed < times.heat ? -1 : elapsed < times.routes ? 0 : elapsed < times.ready ? 1 : 2;
        if (nextSimulationStep !== lastSimulationStep) { setSimulationStep(nextSimulationStep); lastSimulationStep = nextSimulationStep; }
      }
      const step = mode === "actual" ? elapsed < PRE_MS ? "Observed tracking before release" : elapsed < times.fade ? "Landing heatmap estimated at release" : elapsed < times.coverage ? `${recommended ? "Recommended" : "Observed"} player routes` : elapsed < times.ready ? "Attack and defense heatmap coverage" : recommended ? "Recommended attack with projected defense against the real miss" : "Observed movement through the real rebound" : elapsed < PRE_MS ? "Observed play before the shot" : elapsed < times.routes ? "First: where is the miss likely to land?"
        : elapsed < times.move ? "Each color connects an attacker to their target zone"
        : elapsed < times.reset ? "Suggested movement — defenders remain at release positions"
        : elapsed < times.settle ? "Returning every attacker to their measured release position"
        : elapsed < times.ready ? "Back at release — simulation resumes automatically"
        : "Simulated race for a sampled rebound";
      if (step !== lastStep) { setStatus(step); lastStep = step; }
      if (elapsed < engine.total) frameRef.current = requestAnimationFrame(frame);
      else { setRunning(false); setStatus(mode === "actual" ? recommended ? "Counterfactual playback complete" : "Observed play complete" : `Outcome: ${simulation.winner.team} — ${simulation.winner.name}`); }
    };
    frameRef.current = requestAnimationFrame(frame);
  }, [data, mode, movement, paired, routePlayerIds]);

  const play = useCallback(() => {
    if (!engineRef.current) return;
    if (running) {
      runRef.current += 1; if (frameRef.current) cancelAnimationFrame(frameRef.current);
      setRunning(false); setStatus("Paused — continue when ready"); return;
    }
    startPlayback();
  }, [running, startPlayback]);

  const restart = () => {
    if (mode === "actual" && presentationRef.current === "still" && !paired) return;
    runRef.current += 1; if (frameRef.current) cancelAnimationFrame(frameRef.current);
    phaseFrameRef.current = null;
    selectedRouteRef.current = null;
    elapsedRef.current = 0; const engine = engineRef.current;
    if (engine) { scenarioRef.current = engine.scenario(); engine.draw(scenarioRef.current, 0); }
    setSimulationStep(-1);
    setRunning(false); setStatus(mode === "actual" ? `Ready — play ${movement === "recommended" ? "the recommended positioning" : "the observed possession"}` : landingModeRef.current === "random" ? "Ready — each run samples a new landing" : "Ready — the ball lands where it did in the game");
  };

  useEffect(() => {
    if (!playbackCommand || playbackCommand.id === commandRef.current) return;
    commandRef.current = playbackCommand.id;
    if (playbackCommand.action === "restart") restart();
    else if (playbackCommand.action === "play" && !running) play();
    else if (playbackCommand.action === "pause" && running) play();
    else if (playbackCommand.action === "route" || playbackCommand.action === "overview" || playbackCommand.action === "seek" && playbackCommand.phase) {
      const overview = playbackCommand.action === "overview";
      const route = playbackCommand.action === "route";
      // A phase button pressed mid-playback jumps there and carries on; a
      // route or overview request is an inspection, so it always pauses.
      const resume = running && !overview && !route;
      runRef.current += 1; if (frameRef.current) cancelAnimationFrame(frameRef.current);
      const engine = engineRef.current; const simulation = scenarioRef.current ?? engine?.scenario();
      if (engine && simulation) {
        scenarioRef.current = simulation;
        selectedRouteRef.current = route ? playbackCommand.playerId ?? null : null;
        phaseFrameRef.current = resume ? null : route ? "routes" : overview ? "routes-overview" : playbackCommand.phase!;
        elapsedRef.current = overview || route ? engine.frames.coverage - 1 : engine.frames[playbackCommand.phase!];
        engine.draw(simulation, elapsedRef.current);
      }
      if (resume) { startPlayback(); setStatus(`Playing from ${playbackCommand.phase!.replace("-", " ")}`); }
      else { setRunning(false); setStatus(route ? "Showing selected player route" : overview ? "Showing all player routes" : `Showing ${playbackCommand.phase!.replace("-", " ")}`); }
    }
  }, [playbackCommand, play, running, startPlayback]);

  const changeLandingMode = (nextMode: LandingMode) => {
    if (nextMode === landingModeRef.current) return;
    landingModeRef.current = nextMode; setLandingMode(nextMode);
    runRef.current += 1; if (frameRef.current) cancelAnimationFrame(frameRef.current);
    elapsedRef.current = 0; const engine = engineRef.current; const next = engine?.scenario();
    if (engine && next) { scenarioRef.current = next; engine.draw(next, 0); }
    setSimulationStep(-1); setRunning(false);
    setStatus(nextMode === "random" ? "Ready — each run samples a new landing" : "Ready — the ball lands where it did in the game");
  };

  // With the real landing, the chance that these positions give the attack that
  // exact ball: the same fitted contest the sampled winner is drawn from.
  const realLandingChance = useMemo(() => {
    if (mode !== "simulation") return null;
    const landing = data.actualLanding ?? at(data.ballTrack, data.actualReboundTime, data.shotStart);
    const players: Contestant[] = [
      ...data.attackers.map((player) => ({ start: player.start, end: player.end, defender: false, friction: player.friction, outOfContest: player.action === "retreat" })),
      ...data.defenders.map((player) => ({ start: player.start, end: player.end, defender: true })),
    ];
    return contestProbabilities(players, landing, data.contest).slice(0, data.attackers.length).reduce((sum, share) => sum + share, 0);
  }, [data, mode]);
  const fullscreen = () => stageRef.current?.requestFullscreen?.();
  const actual = mode === "actual";
  const staticActual = actual && presentation === "still";
  const recommendedActual = actual && movement === "recommended";
  const editable = Boolean(edit) && movement === "recommended";
  const moveEdited = (event: ReactPointerEvent) => {
    const current = editRef.current; const engine = engineRef.current;
    if (!current || !engine || current.selectedId === null || phaseFrameRef.current !== "routes-overview") return;
    const reach = current.reachFor(current.selectedId);
    const now = data.attackers.find(item => item.id === current.selectedId)?.end;
    if (reach && now) current.onMove(current.selectedId, clampToReach(reach, engine.toCourt(event.clientX, event.clientY), now));
  };
  // Press a player to pick them and see their limits, then drag; press elsewhere to let go.
  const pickEdited = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = editRef.current; const engine = engineRef.current;
    if (!current || !engine || phaseFrameRef.current !== "routes-overview") return;
    const point = engine.toCourt(event.clientX, event.clientY);
    const hit = data.attackers
      .filter(item => current.editableIds.includes(item.id))
      .map(item => ({ id: item.id, gap: distance(displayPosition(data, item.name, item.end), point) }))
      .sort((a, b) => a.gap - b.gap)[0];
    if (!hit || hit.gap > 1.1) { current.onSelect(null); return; }
    current.onSelect(hit.id);
    event.currentTarget.setPointerCapture(event.pointerId); draggingRef.current = true;
    redrawStill();
  };
  const redrawStill = () => {
    const engine = engineRef.current; const scenario = scenarioRef.current;
    if (engine && scenario) engine.draw(scenario, Math.min(elapsedRef.current, engine.total));
  };
  const editHandlers = editable ? {
    onPointerDown: pickEdited,
    onPointerMove: (event: ReactPointerEvent<HTMLCanvasElement>) => { if (draggingRef.current) moveEdited(event); },
    onPointerUp: () => { draggingRef.current = false; redrawStill(); },
    onPointerCancel: () => { draggingRef.current = false; redrawStill(); },
  } : {};
  const stage = <div className={`canvas-stage ${editable ? "is-editing" : ""}`} ref={stageRef}><canvas ref={canvasRef} {...editHandlers} width={W} height={H} role="img" aria-label={actual ? `${staticActual ? "Static" : "Playback"} ${recommendedActual ? "recommended positioning with projected defense" : "observed basketball movement"}` : "Simulated rebound strategy"} /></div>;
  const routedPlayers = data.attackers.filter(player => player.action !== "hold" || Math.hypot(player.end[0] - player.start[0], player.end[1] - player.start[1]) > 0.1);
  return (
    <section className={`panel simulation-panel ${actual ? "actual-panel" : "lab-panel"} ${compact ? "compact-panel" : ""} ${staticActual ? "static-panel" : ""} ${recommendedActual ? "recommended-panel" : ""} ${paired ? "paired-panel" : ""}`}>
      <div className="section-heading">
        <div><span className="eyebrow">{actual ? "Selected possession" : "Probabilistic scenarios"}</span><h2>{actual ? "Real play" : "What could happen after the release?"}</h2></div>
        <p>{actual ? "Observed tracking from before release through the real rebound." : "Each replay samples a landing point and winner. Defender travel is capped at the matched attacker’s movement speed."}</p>
      </div>
      {compact && !actual ? <div className="compact-simulation-body">
        {stage}
        <div className="compact-simulation-info">
          <section><span>Probabilistic lab</span><strong>{data.flightTime.toFixed(1)} s</strong><div className="landing-mode-toggle" role="group" aria-label="Landing selection mode">{LANDING_MODES.map(([value, label, hint]) => <button key={value} type="button" title={hint} className={landingMode === value ? "active" : ""} onClick={() => changeLandingMode(value)}>{label}</button>)}</div><div className="landing-choice">{landingMode === "random" ? "New landing every run" : realLandingChance == null ? "Real landing" : <>Real landing · attack wins it <b>{Math.round(100 * realLandingChance)}%</b></>}</div><ol>{["Landing heatmap", "Player routes", "Sample rebound"].map((label, index) => <li key={label} className={simulationStep === index ? "is-active" : simulationStep > index ? "is-complete" : ""} aria-current={simulationStep === index ? "step" : undefined}>{label}</li>)}</ol></section>
          <section><span>Observed tracking</span><strong>{routedPlayers.length} movement routes</strong><ul>{routedPlayers.map(player => <li key={player.id}><i style={{background:player.colour}} /><span>{surname(player.name)}<em>{player.action === "retreat" ? "Get back" : player.action === "hold" ? "Long rebound" : "Crash"}</em></span><small>{data.assignments.find(row => row.player === player.name)?.distance_m.toFixed(1)}m</small></li>)}</ul><small>Long rebound and Get back are included when they move.</small></section>
        </div>
      </div> : stage}
      {!hideControls && <div className="playback-bar">
        <button className="primary-button" onClick={play} disabled={staticActual} aria-label={actual ? recommendedActual ? "Play recommendation" : "Play real possession" : "Run simulation"}>{running ? "Ⅱ Pause" : actual ? paired ? "▶ Play" : recommendedActual ? "▶ Play recommendation" : "▶ Play real possession" : "▶ Run simulation"}</button>
        <button className="restart-button" onClick={restart} aria-label="Restart walkthrough" disabled={staticActual}>↺ Restart</button>
        {actual && <span className="shot-clock-readout" ref={shotClockRef}>{`Shot clock ${data.shot.shotClock.toFixed(1)} s`}</span>}
        <span className="playback-status"><i className={running ? "status-live" : ""} />{status}</span>
        <label className="speed-control">Speed<select value={speed} disabled={staticActual} onChange={(event) => setSpeed(Number(event.target.value))}><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select></label>
        <button className="icon-button" onClick={fullscreen} aria-label="Full screen">⛶</button>
      </div>}
      {shooterOffset(data).some((value) => Math.abs(value) > 0.01) && <div className="tracking-note">Shooter marker offset for readability on a recorded three. Small white anchor = measured tracking position; analysis uses original coordinates.</div>}
    </section>
  );
}
