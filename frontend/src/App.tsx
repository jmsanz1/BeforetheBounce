import { LAB_TOUR, Tour, type TourView } from "./Tour";
import { surname } from "./names";
import { favoriteAt, type Contestant } from "./contest";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadAnalysis, loadCatalog, loadInsights, loadValidation } from "./api";
import DecisionCurve from "./DecisionCurve";
import DetailsDialog from "./DetailsDialog";
import Evidence from "./Evidence";
import { HOOP_X } from "./court";
import { bestSpotForRole, crashRun, editedChance, editedPlan, planPrice, playerShares, reachFor, reachableRoles, shooterCanGetBack } from "./planEdit";
import ShotMap from "./ShotMap";
import { longReboundLines } from "./longRebounds";
import ReboundCanvas, { type PlanEdit, type PlaybackCommand } from "./ReboundCanvas";
import type { ComparisonPhase } from "./timeline";
import { heatmapCoverage, observedCoverage, positionMatch, recommendedCoverage } from "./coverage";
import type { AnalysisPayload, InsightsReport, ShotCatalogItem, AttackerAction, Point, ValidationReport } from "./types";

const DEFAULT_CRASHERS = 4;
// The evidence screen opens first; the lab keeps its own address so a demo can link straight to it.
const pageFromHash = (): "evidence" | "lab" => window.location.hash === "#lab" ? "lab" : "evidence";
const clock = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(Math.round(value))}`;

// The lab fits one screen; everything beyond the plan and its roles opens here.
type LabDetail = "why" | "curve" | "assignments" | "checks";
const LAB_DETAILS: Array<[LabDetail, string, string]> = [
  ["why", "Why this plan", "The plan in words, long rebounds, coverage and the full metrics"],
  ["curve", "How many to send", "Expected offensive rebound for every number of rebounders"],
  ["assignments", "Assignments", "Every attacker's role, defender, travel and inside position"],
  ["checks", "Model checks", "Leave-one-game-out validation and method notes"],
];

function Metric({ label, value, accent, detail }: { label: string; value: string; accent?: string; detail?: string }) {
  return <div className="metric-card"><span>{label}</span><strong style={{ color: accent }}>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

type ShotKind = "three" | "mid" | "close" | "all";
const SHOT_KINDS: Array<[ShotKind, string]> = [["three", "Threes"], ["mid", "Mid-range"], ["close", "Close shots"], ["all", "All shots"]];
// As in Why it matters: a two from under 3m is a close shot, any other two is mid-range.
const CLOSE_SHOT_M = 3;
const shotClass = (shot: ShotCatalogItem): ShotKind => shot.three ? "three" : shot.distanceM < CLOSE_SHOT_M ? "close" : "mid";

function Skeleton() {
  return <div className="panel loading-panel"><div className="skeleton wide" /><div className="skeleton" /><div className="skeleton short" /></div>;
}

export default function App() {
  const [catalog, setCatalog] = useState<ShotCatalogItem[]>([]);
  // The lab opens on missed threes the defense rebounded; both filters can widen it.
  const [shotKind, setShotKind] = useState<ShotKind>("three");
  const [gameId, setGameId] = useState<number | null>(null);
  const [shotId, setShotId] = useState("");
  const [page, setPage] = useState<"evidence" | "lab">(pageFromHash);
  const [methodRequest, setMethodRequest] = useState(0);
  const [insights, setInsights] = useState<InsightsReport | null>(null);
  const [insightsError, setInsightsError] = useState("");
  const [activeView, setActiveView] = useState<"real" | "designer" | "shotmap">("real");
  const [comparisonPresentation, setComparisonPresentation] = useState<"still" | "playback">("playback");
  const [comparisonCommand, setComparisonCommand] = useState<PlaybackCommand>({ id: 0, action: "restart" });
  const [comparisonRunning, setComparisonRunning] = useState(false);
  const [selectedRouteId, setSelectedRouteId] = useState<number | null>(null);
  const [comparisonSpeed, setComparisonSpeed] = useState(1);
  const [comparisonShotClock, setComparisonShotClock] = useState("");
  const [comparisonPhase, setComparisonPhase] = useState<ComparisonPhase>("build-up");
  const [comparisonFullscreen, setComparisonFullscreen] = useState(false);
  const realPlayRef = useRef<HTMLDivElement>(null);
  const [manual, setManual] = useState<{ shotId: string; roles: Record<number, AttackerAction> } | null>(null);
  const roles = manual?.shotId === shotId ? manual.roles : undefined;
  // Where the coach moved each rebounder's end, for this play and these roles only.
  const editKey = `${shotId}:${JSON.stringify(roles ?? null)}`;
  const [edits, setEdits] = useState<{ key: string; ends: Record<number, Point> } | null>(null);
  // The one player the coach picked with the pencil to move.
  const [editPlayerId, setEditPlayerId] = useState<number | null>(null);
  // The edits live only in Edit recommendation; Recommendation always shows the model's plan.
  const savedEnds = edits?.key === editKey && Object.keys(edits.ends).length ? edits.ends : null;
  const ends = activeView === "designer" ? savedEnds : null;
  const [observed, setObserved] = useState<AnalysisPayload | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [error, setError] = useState("");
  const cache = useRef(new Map<string, AnalysisPayload>());
  const [labDetail, setLabDetail] = useState<LabDetail | null>(null);
  const [touring, setTouring] = useState(false);
  const closeLabDetail = useCallback(() => setLabDetail(null), []);

  useEffect(() => {
    const controller = new AbortController();
    loadCatalog(controller.signal)
      .then((shots) => {
        setCatalog(shots);
        const preferred = shots.find((shot) => shot.three && /patty mills/i.test(shot.shooter) && /corner/i.test(shot.region))
          ?? shots.find((shot) => shot.three && /patty mills/i.test(shot.shooter))
          ?? shots.find((shot) => shot.three)
          ?? shots[0];
        if (preferred) { setGameId(preferred.gameId); setShotId(preferred.shotId); }
        setLoading(false);
      })
      .catch((reason: Error) => { if (reason.name !== "AbortError") { setError(reason.message); setLoading(false); } });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadValidation(controller.signal).then(setValidation).catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadInsights(controller.signal).then(setInsights).catch((reason: Error) => { if (reason.name !== "AbortError") setInsightsError(reason.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const syncPage = () => setPage(pageFromHash());
    window.addEventListener("hashchange", syncPage);
    return () => window.removeEventListener("hashchange", syncPage);
  }, []);
  const openPage = (next: "evidence" | "lab") => {
    window.history.replaceState(null, "", next === "lab" ? "#lab" : "#evidence");
    setPage(next);
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    const updateFullscreen = () => setComparisonFullscreen(document.fullscreenElement === realPlayRef.current);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  const scoped = useMemo(() => catalog.filter((shot) =>
    (shotKind === "all" || shotClass(shot) === shotKind)
    // Real play shows the misses the defense rebounded: the plays an offense wants to win back.
    && !shot.actualOffensiveRebound
  ), [catalog, shotKind]);
  const games = useMemo(() => [...new Set(scoped.map((shot) => shot.gameId))].sort((a, b) => a - b), [scoped]);
  const gameShots = useMemo(() => scoped.filter((shot) => shot.gameId === gameId), [scoped, gameId]);

  useEffect(() => {
    if (!scoped.length) return;
    if (gameId === null || !games.includes(gameId)) {
      const next = scoped[0]; setGameId(next.gameId); setShotId(next.shotId); return;
    }
    if (!gameShots.some((shot) => shot.shotId === shotId)) setShotId(gameShots[0]?.shotId ?? "");
  }, [scoped, games, gameId, gameShots, shotId]);

  useEffect(() => {
    if (!shotId) return;
    const key = `${shotId}:${DEFAULT_CRASHERS}:${JSON.stringify(roles ?? null)}`;
    const cached = cache.current.get(key);
    if (cached) { setObserved(previous => previous?.shot.id === cached.shot.id ? previous : cached); setAnalysis(cached); setRefreshing(false); return; }
    const controller = new AbortController();
    setRefreshing(true); setError("");
    loadAnalysis(shotId, DEFAULT_CRASHERS, controller.signal, roles)
      .then((payload) => { cache.current.set(key, payload); setObserved(previous => previous?.shot.id === payload.shot.id ? previous : payload); setAnalysis(payload); setRefreshing(false); })
      .catch((reason: Error) => { if (reason.name !== "AbortError") { setError(reason.message); setRefreshing(false); } });
    return () => controller.abort();
  }, [shotId, roles]);


  const changeRole = (id: number, action: AttackerAction) => {
    const roleSource = analysis;
    if (!roleSource || roleSource.shot.id !== shotId) return;
    setManual(previous => {
      const current = previous?.shotId === shotId
        ? previous.roles
        : Object.fromEntries(roleSource.attackers.map(player => [player.id, player.action]));
      const next = { ...current, [id]: action };
      return { shotId, roles: next };
    });
  };
  const gameNames = new Map(catalog.map(shot => [shot.gameId, `${shot.homeTeam} – ${shot.awayTeam}`]));
  const selected = catalog.find((shot) => shot.shotId === shotId);
  // The plan shown in both modes: the model's, with any end spots the coach dragged.
  const displayed = useMemo(() => analysis && ends ? editedPlan(analysis, ends) : analysis, [analysis, ends]);
  const coverage = useMemo(() => displayed ? recommendedCoverage(displayed) : null, [displayed]);
  const realCoverage = useMemo(() => {
    const source = observed ?? displayed;
    return source ? observedCoverage(source) : null;
  }, [observed, displayed]);
  // The real play and the displayed plan priced in points per miss by the backend.
  const realPoints = (observed?.shot.id === shotId ? observed.realPlay : undefined) ?? displayed?.realPlay;
  const modelChance = analysis?.conversion?.recommended;
  const offensiveRebound = ends && analysis && displayed && modelChance != null ? editedChance(modelChance, analysis, displayed) : modelChance;
  // An edited plan is priced like the model's: its chance, and transition on who ends in the crash zone and who ends back.
  const planPoints = useMemo(() => {
    const base = analysis?.planPoints;
    if (!base || !ends || !displayed || offensiveRebound == null) return base;
    return planPrice(displayed, offensiveRebound, base);
  }, [analysis, displayed, ends, offensiveRebound]);
  const realChance = realPoints?.chance ?? null;
  // Each player's share of the rebound, shown over them on both courts.
  const planShares = useMemo(() => displayed && offensiveRebound != null ? playerShares(displayed, offensiveRebound) : null, [displayed, offensiveRebound]);
  // The verdict holds while the coach looks at the untouched recommendation, in either mode.
  const realWasFine = !roles && !ends && Boolean(observed?.shot.id === shotId && observed.modelRecommendation?.realWasFine);
  const playerCoverage = useMemo(() => new Map(displayed?.attackers.map(player => [player.id, heatmapCoverage(displayed.surface, [player.end], []).attack]) ?? []), [displayed]);
  // A plan is only presented as an improvement when it actually covers more of
  // the landing distribution than the players already covered. When it does
  // not, the honest answer is that this play has no improvement to recommend.
  const coverageGain = coverage && realCoverage ? coverage.attack - realCoverage.attack : null;
  const improvesCoverage = coverageGain !== null && coverageGain > 0.005;
  const busy = refreshing;
  // How closely each player's real spot matched the plan shown, when the ball reached the rim.
  const match = useMemo(() => displayed ? positionMatch(observed?.shot.id === displayed.shot.id ? observed : displayed, displayed) : null, [observed, displayed]);
  // Player routes: the rebounders first, the likeliest to win it first, then the long rebound, then who gets back.
  const comparisonRouteIds = useMemo(() => {
    if (!analysis) return [];
    const rank = { rebound: 0, hold: 1, retreat: 2 } as Record<string, number>;
    return analysis.attackers
      .filter(player => player.action !== "hold" || Math.hypot(player.end[0] - player.start[0], player.end[1] - player.start[1]) > 0.1)
      .sort((a, b) => (rank[a.action] ?? 1) - (rank[b.action] ?? 1) || (planShares?.[String(b.id)] ?? 0) - (planShares?.[String(a.id)] ?? 0))
      .map(player => player.id);
  }, [analysis, planShares]);
  // Who does what, in Real play: most aggressive on the rebound first (crash, long rebound, get back),
  // and within a role the likeliest to win the ball first.
  const rosterOrder = <T extends { id: number; action: string }>(players: T[]) => {
    if (activeView === "shotmap") return players;
    const rank = { rebound: 0, hold: 1, retreat: 2 } as Record<string, number>;
    const actionOf = (player: T) => editing ? player.action : roles?.[player.id] ?? player.action;
    return [...players].sort((a, b) => (rank[actionOf(a)] ?? 1) - (rank[actionOf(b)] ?? 1) || (planShares?.[String(b.id)] ?? 0) - (planShares?.[String(a.id)] ?? 0));
  };
  const isShooter = (name: string) => !!observed && observed.shot.shooter === name;
  useEffect(() => { setSelectedRouteId(null); }, [analysis, activeView]);
  // After a count is picked, the new plan starts from the beginning when it arrives.
  const restartOnLoad = useRef(false);
  useEffect(() => {
    if (!restartOnLoad.current || !analysis) return;
    restartOnLoad.current = false;
    if (activeView === "designer") issueComparisonCommand("overview");
    else if (comparisonPresentation === "playback") issueComparisonCommand("restart");
    else issueComparisonCommand("overview");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis]);
  const issueComparisonCommand = (action: PlaybackCommand["action"], phase?: ComparisonPhase) => {
    if (action !== "pause") setSelectedRouteId(null);
    setComparisonCommand(previous => ({ id: previous.id + 1, action, phase }));
  };
  const showPlayerRoute = (playerId: number) => {
    setSelectedRouteId(playerId);
    setComparisonCommand(previous => ({ id: previous.id + 1, action: "route", playerId }));
  };
  const changeComparisonPresentation = (presentation: "still" | "playback") => {
    if (presentation === "still") issueComparisonCommand("overview");
    else issueComparisonCommand("restart");
    setComparisonPresentation(presentation);
  };
  // Player routes is the still of every route over the landing heatmap; Play carries on from there.
  // In Edit it is also where players are dragged.
  const showAllRoutes = () => {
    setSelectedRouteId(null);
    if (activeView === "designer") setComparisonPresentation("still");
    issueComparisonCommand("overview");
  };
  const toggleComparisonFullscreen = () => {
    if (document.fullscreenElement === realPlayRef.current) void document.exitFullscreen();
    else void realPlayRef.current?.requestFullscreen?.();
  };

  // Edit mode keeps the same two courts, frozen on the complete routes, with the plan court editable.
  const editableIds = displayed?.attackers.map(player => player.id) ?? [];
  const editTarget = editPlayerId !== null && editableIds.includes(editPlayerId) ? editPlayerId : null;
  const enterEdit = () => {
    if (activeView !== "designer") {
      setEditPlayerId(null);
      setActiveView("designer");
      setComparisonPresentation("still");
      issueComparisonCommand("overview");
    }
  };
  // Edit plays the plan as it stands; Still brings back the frozen routes to keep moving players.
  const playEdited = () => {
    setEditPlayerId(null);
    setComparisonPresentation("playback");
    issueComparisonCommand("restart");
    // Once both courts are back at the start, run them.
    window.setTimeout(() => issueComparisonCommand("play"), 50);
  };
  // Recommendation always goes back to the model's own plan: no roles set by hand, no moved players.
  const showRecommendation = () => {
    setManual(null);
    setEdits(null);
    setEditPlayerId(null);
    if (activeView !== "real") {
      setActiveView("real");
      setComparisonPresentation("playback");
      issueComparisonCommand("restart");
    }
  };
  const planEdit: PlanEdit | null = activeView === "designer" && analysis ? {
    selectedId: editTarget,
    editableIds,
    reachFor: (id: number) => displayed ? reachFor(analysis, displayed, id) : null,
    onSelect: setEditPlayerId,
    onMove: (id: number, point: Point) => setEdits(previous => ({ key: editKey, ends: { ...(previous?.key === editKey ? previous.ends : {}), [id]: point } })),
  } : null;
  // The roles each player can reach in time, in both modes: the rest are blocked, with the reason on hover.
  // In Edit a role button moves the player to the best spot of that role they reach in time.
  const editRoles = useMemo(() => {
    if (activeView === "shotmap" || !analysis || !displayed) return null;
    // A player the model itself sends inside 4m in one of its counts can always crash.
    const crashers = new Set((observed?.shot.id === displayed.shot.id ? observed.modelRecommendation?.candidates ?? [] : [])
      .filter(item => item.reachesArea !== false).flatMap(item => item.rebounderIds));
    return new Map(displayed.attackers.map(player => {
      const roles = reachableRoles(analysis, displayed, player.id);
      if (crashers.has(player.id)) roles.add("rebound");
      return [player.id, roles];
    }));
  }, [activeView, analysis, displayed, observed]);
  const blockedReason = (player: { id: number; name: string; start: Point }, option: AttackerAction): string | null => {
    const name = surname(player.name);
    if (option === "retreat" && observed && player.name === observed.shot.shooter && !shooterCanGetBack(observed.shot.region, observed.shot.distanceM)) return "A shooter gets back only after a shot from the top";
    if (!editRoles || editRoles.get(player.id)?.has(option)) return null;
    const reach = analysis && displayed ? reachFor(analysis, displayed, player.id) : null;
    const from = Math.hypot(player.start[0] - HOOP_X, player.start[1]);
    const meters = option === "rebound" && analysis && displayed ? crashRun(analysis, displayed, player.id) : reach ? reach.meters : null;
    const run = meters != null ? ` They start ${from.toFixed(1)}m from the rim and cover about ${meters.toFixed(1)}m, going round the defenders, before the ball comes down.` : "";
    if (option === "rebound") return `${name} can't get within 4m of the rim in time.${run}`;
    if (option === "hold") return `${name} can't reach a long-rebound spot, at least 4.5m from the rim and short of the 6.75m line, in time.${run}`;
    // Getting back is measured along the court, not from the rim.
    const short = 6.75 - (player.start[0] - HOOP_X);
    const back = meters != null ? ` They start ${short.toFixed(1)}m short of it, may not drift towards the sideline, and cover about ${meters.toFixed(1)}m, going round the defenders, before the ball comes down.` : "";
    return `${name} can't get back behind the 6.75m line in time.${back}`;
  };
  const moveToRole = (id: number, role: AttackerAction) => {
    if (!analysis || !displayed) return;
    const spot = bestSpotForRole(analysis, displayed, ends ?? {}, id, role);
    if (spot) planEdit?.onMove(id, spot);
  };
  // The demo walks the lab view by view. It only switches views: whatever plan is on screen stays,
  // except that leaving Edit for Real play goes back to the model's plan.
  const tourSwitch = useRef<(view: TourView) => void>(() => undefined);
  tourSwitch.current = (view: TourView) => {
    setLabDetail(null);
    if (view === activeView) return;
    if (view === "designer") enterEdit();
    else if (view === "real") showRecommendation();
    else setActiveView("shotmap");
  };
  const tourView = useCallback((view: TourView) => tourSwitch.current(view), []);
  const endTour = useCallback(() => setTouring(false), []);
  // Three ways into the same question, always in the same place above the lab:
  // watch a real play against the plan, rearrange a real play, or draw any shot.
  const LAB_VIEWS = [
    ["real", "Real play"],
    ["shotmap", "Whiteboard"],
  ] as const;
  const viewSwitch = <nav className="lab-views" aria-label="Decision lab view"><div role="tablist">
    {LAB_VIEWS.map(([view, label]) => {
      const on = view === "shotmap" ? activeView === "shotmap" : activeView !== "shotmap";
      return <div key={view} className={`lab-view-tab ${on ? "is-active" : ""}`} role="presentation">
        <button type="button" role="tab" aria-selected={on} className={on ? "active" : ""} onClick={() => { if (!on) setActiveView(view); }}><b>{label}</b></button>
      </div>;
    })}
  </div></nav>;
  // The play being looked at, chosen inside the panel of the views that use real plays.
  const playPicker = <div className="lab-play-picker" aria-label="Choose a play">
    <div className="lab-filters" role="group" aria-label="Shot sample">
      <select aria-label="Shot type" title="Shot type" value={shotKind} onChange={(event) => setShotKind(event.target.value as ShotKind)}>{SHOT_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
    </div>
    <select aria-label="Game" title="Game" value={gameId ?? ""} onChange={(event) => { const id = Number(event.target.value); setGameId(id); setShotId(scoped.find((shot) => shot.gameId === id)?.shotId ?? ""); }}>{games.map((game) => <option key={game} value={game}>{gameNames.get(game)}</option>)}</select>
    <select aria-label="Defensive rebound opportunity" title="Play" className="lab-shot-select" value={shotId} onChange={(event) => setShotId(event.target.value)}>{gameShots.map((shot) => <option key={shot.shotId} value={shot.shotId}>{shot.label}</option>)}</select>
  </div>;
  // Real play only lets the coach change how many go to the rebound; the model fills the roles.
  const candidates = observed?.shot.id === shotId ? observed.modelRecommendation?.candidates ?? [] : [];
  const modelCount = observed?.shot.id === shotId ? observed.modelRecommendation?.selectedRebounders : undefined;
  const editing = activeView === "designer";
  // The most rebounders this play allows: everyone else is too far from the rim to get there in time.
  const reachableCount = Math.max(0, ...candidates.filter(item => item.reachesArea !== false).map(item => item.rebounders));
  const shownCount = ends && displayed ? displayed.attackers.filter((player) => player.action === "rebound").length : roles ? Object.values(roles).filter((action) => action === "rebound").length : modelCount;
  // A new count is a new plan, in either mode: dragged spots go, and the courts start over
  // once it loads (Recommendation plays it from the start, Edit shows its routes to drag from).
  const pickCount = (count: number) => {
    const candidate = candidates.find((item) => item.rebounders === count);
    if (!candidate || !observed) return;
    setEdits(null);
    setEditPlayerId(null);
    // The plan on screen already has this count: nothing to load, start over now.
    if (count === shownCount && !ends) { issueComparisonCommand(activeView === "designer" || comparisonPresentation === "still" ? "overview" : "restart"); return; }
    restartOnLoad.current = true;
    if (count === modelCount) { setManual(null); return; }
    const picked: Record<number, AttackerAction> = {};
    observed.attackers.forEach((player) => { picked[player.id] = candidate.rebounderIds.includes(player.id) ? "rebound" : candidate.retreatIds.includes(player.id) ? "retreat" : "hold"; });
    setManual({ shotId, roles: picked });
  };
  // Why the model's number and not one that scores more: the plan is chosen on net points,
  // among the plans everyone can carry out.
  const countNote = (() => {
    const chosen = candidates.find(item => item.rebounders === modelCount);
    if (!chosen || chosen.netPerMiss == null) return null;
    const higher = candidates.filter(item => item.netPerMiss != null && item.netPerMiss > chosen.netPerMiss! + 0.005);
    const list = (items: typeof candidates) => items.map(item => item.rebounders).join(", ").replace(/, (\d)$/, " and $1");
    const why = [
      [higher.filter(item => item.reachesArea === false), "someone can't reach the rim in time"],
      [higher.filter(item => item.reachesArea !== false && !item.transitionSafe), "a running defender is left free"],
      [higher.filter(item => item.reachesArea !== false && item.transitionSafe && !item.withinEvidence), "too few real plays to price it"],
    ] as const;
    const parts = why.filter(([items]) => items.length).map(([items, reason]) => `${list(items)} score more, but ${reason}.`);
    // Within half a point the plans are worth the same, and the pick goes to what the games back.
    const level = candidates.filter(item => item.rebounders !== chosen.rebounders && item.netPerMiss != null && item.netPerMiss > chosen.netPerMiss! && item.netPerMiss <= chosen.netPerMiss! + 0.005 && item.reachesArea !== false && item.transitionSafe);
    if (level.length && chosen.rebounders >= 2 && chosen.rebounders <= 3) parts.push(`${list(level)} ${level.length === 1 ? "scores" : "score"} the same within half a point; the games back 2 or 3.`);
    return parts.join(" ") || null;
  })();
  const ROLE_LABELS: Record<AttackerAction, string> = { rebound: "Crash", hold: "Long rebound", retreat: "Get back" };
  // The backend's role names, as the roster reads them.
  const ASSIGNMENT_ROLES: Record<string, string> = { "Attack the rebound": "Crash", "Hold balance": "Long rebound", "Cover transition": "Get back" };
  // What the plan is worth and what it asks for. Real play shows it in a strip above
  // the two courts, so its side panel keeps only what can be changed.
  const leaking = displayed?.modelRecommendation?.leakingDefenders ?? 0;
  // Under the strip: who the plan court gives the rebound to, and why, at the real landing.
  const reboundStory = useMemo(() => {
    if (!displayed?.actualLanding) return null;
    const players: Contestant[] = [
      ...displayed.attackers.map(player => ({ start: player.start, end: player.end, defender: false, friction: player.friction, outOfContest: player.action === "retreat" })),
      ...displayed.defenders.map(player => ({ start: player.start, end: player.end, defender: true })),
    ];
    const names = [...displayed.attackers, ...displayed.defenders].map(player => surname(player.name));
    const favorite = favoriteAt(players, names, displayed.actualLanding, displayed.contest);
    if (!favorite) return null;
    const team = favorite.index < displayed.attackers.length ? "offensive" : "defensive";
    const head = `Most likely rebound: ${names[favorite.index]}, ${Math.round(100 * favorite.chance)}% (${team}).`;
    const runner = favorite.runner === null ? "" : `Ahead of ${names[favorite.runner]} (${Math.round(100 * favorite.runnerChance)}%)`;
    const why = favorite.reasons.length ? `${runner}: ${favorite.reasons.join(", and ")}.` : runner ? `${runner}, about even.` : "";
    return [head, why] as const;
  }, [displayed]);
  // No plan beats what was done: the cards show the real play alone, and say so. Editing still compares.
  const planSummary = displayed && realWasFine && realPoints ? <>
    <div className="plan-headline is-real-best">
      <span className="plan-headline-caption">Real play</span>
      <div><span className="eyebrow">Offensive rebound</span><strong>{`${Math.round(100 * realPoints.chance)}%`}</strong></div>
      <div><span className="eyebrow">Conceded in transition</span><strong>{Math.round(100 * realPoints.transitionPointsPerMiss)}</strong><small>pts per 100 misses</small></div>
      <div><span className="eyebrow">Net points</span><strong>{signed(100 * realPoints.netPerMiss)}</strong><small>pts per 100 misses</small></div>
      <div><span className="eyebrow">Landing area covered</span><strong>{`${Math.round(100 * (realCoverage?.attack ?? 0))}%`}</strong></div>
    </div>
    <div className="plan-text">
      <p className="plan-action"><strong>Real play is already the best.</strong> No plan the model can build is worth more net points on this miss, so nothing changes. The court on the right is the model's best plan, for comparison; ✎ Edit positions still lets you try your own.</p>
    </div>
  </> : displayed && <>
    <div className="plan-headline">
      <span className="plan-headline-caption">Real play<i aria-hidden="true">→</i>{roles || ends ? "your plan" : "plan"}</span>
      <div><span className="eyebrow">Offensive rebound</span><strong className={realChance != null && offensiveRebound != null && offensiveRebound - realChance > 0.005 ? "is-gain" : ""}>{realChance == null ? "" : `${Math.round(100 * realChance)}% → `}{offensiveRebound == null ? "—" : `${Math.round(100 * offensiveRebound)}%`}</strong></div>
      {realPoints && planPoints && <div><span className="eyebrow">Conceded in transition</span><strong className={planPoints.transitionPointsPerMiss < realPoints.transitionPointsPerMiss - 0.005 ? "is-gain" : ""}>{`${Math.round(100 * realPoints.transitionPointsPerMiss)} → ${Math.round(100 * planPoints.transitionPointsPerMiss)}`}</strong><small>pts per 100 misses</small></div>}
      {realPoints && planPoints && <div><span className="eyebrow">Net points</span><strong className={planPoints.netPerMiss > realPoints.netPerMiss + 0.005 ? "is-gain" : ""}>{`${signed(100 * realPoints.netPerMiss)} → ${signed(100 * planPoints.netPerMiss)}`}</strong><small>pts per 100 misses</small></div>}
      <div><span className="eyebrow">Landing area covered</span><strong className={improvesCoverage ? "is-gain" : ""}>{`${Math.round(100 * (realCoverage?.attack ?? 0))}% → ${Math.round(100 * (coverage?.attack ?? 0))}%`}</strong></div>
      {match && <div className="plan-similarity" title="How close the players' real spots, when the ball reached the rim, were to the plan. Not a rebound chance."><span className="eyebrow">Similarity</span><strong>{Math.round(100 * match.team)}%</strong><span className="similarity-bar" aria-hidden="true"><i style={{ width: `${Math.round(100 * match.team)}%` }} /></span></div>}
    </div>
    <div className="plan-text">
      {reboundStory && <StoryLine head={reboundStory[0]} why={reboundStory[1]} />}
      {leaking > 0 && displayed.modelRecommendation!.maximumRebounders <= 3 && <button type="button" className="plan-flag" onClick={() => setLabDetail("why")}><strong>{leaking} defender{leaking === 1 ? "" : "s"} already running:</strong> at most {displayed.modelRecommendation!.maximumRebounders} go to the rebound.</button>}
    </div>
  </>;

  return (
    <div className="app-shell">
      {/* One header for both screens: brand, the screen switch, and the controls of the screen shown. */}
      <header className="topbar app-header">
        <a className="brand" href="#evidence" aria-label="Before the Bounce home"><span className="brand-mark">B</span><span><b>Before the Bounce</b></span></a>
        <nav className="page-nav" aria-label="Screen"><div role="tablist"><button type="button" role="tab" aria-selected={page === "evidence"} className={page === "evidence" ? "active" : ""} onClick={() => openPage("evidence")}>Why it matters</button><button type="button" role="tab" aria-selected={page === "lab"} className={page === "lab" ? "active" : ""} onClick={() => openPage("lab")}>Decision lab</button></div></nav>
        <div className="header-actions">{page === "lab" && <button type="button" className="method-button demo-button" aria-haspopup="dialog" title="A short guided tour of the lab" onClick={() => setTouring(true)}>How to use</button>}<button type="button" className="method-button" aria-haspopup="dialog" onClick={() => setMethodRequest((count) => count + 1)}>Data &amp; method</button></div>
      </header>

      <main id="top" className={`is-onescreen ${page === "evidence" ? "is-cover" : ""}`}>
        {page === "evidence" ? (insights ? <Evidence report={insights} methodRequest={methodRequest} /> : insightsError ? <div className="error-banner"><strong>Could not load the findings.</strong><span>{insightsError}</span></div> : <Skeleton />) : <>
        {viewSwitch}
        {error && <div className="error-banner"><strong>Could not load the analysis.</strong><span>{error}</span></div>}
        {activeView === "shotmap" ? <ShotMap /> : loading || (!analysis && refreshing) ? <Skeleton /> : analysis && displayed && (
          <>
            <div className="analysis-layout lab-screen">
              <section className="analysis-content panel is-real">
                {<div className={`real-play-workspace has-summary ${activeView === "designer" ? "is-editing" : ""}`} ref={realPlayRef} role="tabpanel" aria-label="Real play and recommended positioning">
                  <div className="real-play-summary">{planSummary}</div>
                  <header className="real-play-pair-heading">
                    <div className="real-play-court-heading"><h2>Real play</h2></div>
                    <div className="plan-mode-slot" aria-hidden="true" />
                    <div className="real-play-court-heading"><h2>{roles || ends ? "Your plan" : realWasFine ? "Model's best plan" : "Recommended positioning"}</h2>{ends && <button type="button" className="plan-edit-reset" onClick={() => setEdits(null)}>↺ Model spots</button>}</div>
                  </header>
                  <div className="real-play-pair">
                    <ReboundCanvas key="real-actual" data={observed ?? analysis} mode="actual" presentation={comparisonPresentation} movement="actual" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} onClockChange={setComparisonShotClock} onPhaseChange={setComparisonPhase} onPlaybackStateChange={setComparisonRunning} match={match} shares={realPoints?.shares} />
                    <ol className="comparison-phases" aria-label="Comparison phase">{([['build-up','Build-up'],['landing','Landing heatmap'],['routes','Player routes'],['coverage','Heatmap coverage'],['outcome','Shot & rebound']] as const).map(([phase, label], index) => <li key={phase} className={comparisonPhase === phase ? "active" : ""}><button type="button" onClick={() => phase === "routes" ? showAllRoutes() : issueComparisonCommand("seek", phase)} aria-current={comparisonPhase === phase ? "step" : undefined} aria-label={`Show ${label} frame in both courts`}><b aria-hidden="true">{index + 1}</b><span>{label}</span></button></li>)}</ol>
                    <ReboundCanvas key="real-recommended" data={displayed} mode="actual" presentation={comparisonPresentation} movement="recommended" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} match={match} edit={planEdit} shares={planShares} />
                  </div>
                  <div className="real-play-shared-controls">
                    <span className="comparison-shot-clock" title="Possession time remaining at this frame" aria-live="off">{comparisonShotClock || `Shot clock ${analysis.shot.shotClock.toFixed(1)} s`}</span>
                    <button className="primary-button" type="button" disabled={comparisonPresentation === "still" && !editing} onClick={() => editing && comparisonPresentation === "still" ? playEdited() : issueComparisonCommand(comparisonRunning ? "pause" : "play")} aria-label={comparisonRunning ? "Pause both playbacks" : "Play both playbacks"}>{comparisonRunning ? "Ⅱ Pause both" : editing && comparisonPresentation === "still" ? "▶ Play your plan" : "▶ Play comparison"}</button>
                    <button className="restart-button" type="button" disabled={comparisonPresentation === "still"} onClick={() => issueComparisonCommand("restart")} aria-label="Restart both playbacks">↻ Restart</button>
                    <label className="speed-control"><select aria-label="Playback speed" title="Playback speed" disabled={comparisonPresentation === "still"} value={comparisonSpeed} onChange={(event) => setComparisonSpeed(Number(event.target.value))}><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select></label>
                    <button className="icon-button comparison-fullscreen" type="button" onClick={toggleComparisonFullscreen} aria-label={comparisonFullscreen ? "Exit full screen comparison" : "Full screen comparison"} title={comparisonFullscreen ? "Exit full screen" : "Full screen"}>⛶</button>
                  </div>
                </div>}
              </section>
              <aside className={`role-strategy panel ${busy ? "is-refreshing" : ""} is-compact-panel`} aria-busy={busy}>
                {playPicker}
                {candidates.length > 0 && <div className="lab-count">
                  <span>Players to the rebound · net pts per 100 misses · % OR</span>
                  <div className="lab-count-buttons" role="group" aria-label="Players to the rebound">
                    {candidates.map((candidate) => <button key={candidate.rebounders} type="button" className={`${candidate.rebounders === shownCount ? "active" : ""} ${candidate.rebounders === modelCount ? "is-recommended" : ""} ${candidate.reachesArea === false ? "is-out-of-reach" : ""}`} aria-pressed={candidate.rebounders === shownCount} aria-disabled={candidate.reachesArea === false ? true : undefined} onClick={() => { if (candidate.reachesArea !== false) pickCount(candidate.rebounders); }} title={candidate.reachesArea === false ? `${candidate.rebounders} to the rebound can't be done: only ${reachableCount} can get within 4m of the rim before the ball comes down.` : `${candidate.rebounders} to the rebound: ${candidate.netPerMiss == null ? "" : `${signed(100 * candidate.netPerMiss)} net points per 100 misses, the number the plan is chosen on; `}${Math.round(100 * candidate.expectedOffensiveRebound)}% offensive rebound${candidate.rebounders === modelCount ? " · the model's plan" : ""}`}>
                      <b>{candidate.rebounders}</b><small>{candidate.netPerMiss != null && <>{signed(100 * candidate.netPerMiss)}<i> · </i></>}{Math.round(100 * candidate.expectedOffensiveRebound)}%</small>
                    </button>)}
                  </div>
                  {countNote && <p className="lab-count-note">{countNote}</p>}
                </div>}
                <div className="role-strategy-copy">
                  <div><span className="eyebrow">Who does what</span></div>
                  <div className="plan-actions" role="group" aria-label="Plan shown">
                    {activeView !== "designer" && <button type="button" className="edit-positions" onClick={() => enterEdit()} title="Freeze the courts and drag players on the right court">✎ Edit positions</button>}
                    {(activeView === "designer" || roles || ends) && <button type="button" className="back-recommendation" onClick={showRecommendation} title="The model's own plan: undoes any role or move you made">↺ Back to recommendation</button>}
                  </div>
                </div>
                <div className="role-roster">
                  {rosterOrder(displayed.attackers).map((player, index) => {
                    const action = editing ? player.action : roles?.[player.id] ?? player.action;
                    const assignment = displayed.assignments.find(row => row.player === player.name);
                    const cue = action === "rebound"
                      ? `${Math.round((playerCoverage.get(player.id) ?? 0) * 100)}% heatmap coverage`
                      : action === "retreat" ? "" : "Preserve spacing";
                    return <div key={player.id} className="role-player">
                      {activeView === "real" ? <button type="button" className="role-player-identity route-player-button" aria-label={`Show player route for ${player.name}`} aria-pressed={selectedRouteId === player.id} title={`Show ${player.name}'s route in both courts`} onClick={() => showPlayerRoute(player.id)}><span className="role-player-name">{surname(player.name)}{isShooter(player.name) && <BallIcon />}</span><small>{cue}</small></button> : <div className="role-player-identity"><span className="role-player-name">{surname(player.name)}{isShooter(player.name) && <BallIcon />}</span><small>{cue}</small></div>}
                      {<div className="role-picker" role="group" aria-label={`Role for ${player.name}`}>
                        {(["rebound", "hold", "retreat"] as AttackerAction[]).map(option => { const blocked = action === option ? null : blockedReason(player, option); return <button key={option} type="button" className={`${action === option ? "active" : ""} ${blocked ? "is-blocked" : ""}`} aria-disabled={blocked ? true : undefined} title={blocked ?? (editing ? `Move ${surname(player.name)} to the best ${ROLE_LABELS[option]} spot they reach` : undefined)} onClick={() => { if (blocked) return; if (editing) moveToRole(player.id, option); else changeRole(player.id, option); }}>{ROLE_LABELS[option]}</button>; })}
                      </div>}

                    </div>;
                  })}
                </div>
                <div className="lab-detail-buttons" role="group" aria-label="More detail">
                  <button type="button" aria-haspopup="dialog" title="Why this plan, the assignments and the model checks" onClick={() => setLabDetail("why")}>+ Model details</button>
                </div>
                {busy && <span className="strategy-updating" role="status">Recalculating positions…</span>}
              </aside>
            </div>
            {labDetail && <DetailsDialog title={labDetail === "curve" ? "How many to send" : "Model details"} onClose={closeLabDetail}>
              <div className="lab-dialog-body">
                {labDetail !== "curve" && <div className="model-details-tabs" role="tablist" aria-label="Model details">
                  {LAB_DETAILS.filter(([id]) => id !== "curve" && (id !== "checks" || validation)).map(([id, label, hint]) => <button key={id} type="button" role="tab" aria-selected={labDetail === id} className={labDetail === id ? "active" : ""} title={hint} onClick={() => setLabDetail(id)}>{label}</button>)}
                </div>}
                {labDetail === "why" && <>
                  <span className="eyebrow">{roles ? "Your roles" : "Model plan"}</span><h2>Why this plan</h2>
                  {displayed.recommendationSummary?.action && <section className="plan-summary" aria-label="Recommendation in brief">
                    <p className="plan-summary-action">{displayed.recommendationSummary.action}</p>
                    <p className="plan-summary-reason">{displayed.recommendationSummary.reason}</p>
                  </section>}
                  {(() => {
                    const lines = longReboundLines(displayed.longRebounds);
                    return lines && <p className="long-rebound-note" role="note"><strong>Long rebounds.</strong> {lines.lead} {lines.detail}</p>;
                  })()}
                  {(displayed.modelRecommendation?.leakingDefenders ?? 0) > 0 && <p className="transition-floor-note" role="status"><strong>{displayed.modelRecommendation!.leakingDefenders} defender{displayed.modelRecommendation!.leakingDefenders === 1 ? " is" : "s are"} already positioned to run.</strong> At least that many attackers get back, so this plan sends at most {displayed.modelRecommendation!.maximumRebounders} to the rebound. The attack is never left outnumbered in transition.{(displayed.modelRecommendation!.unattendedRunners?.length ?? 0) > 0 && <> No plan in range gets goal-side of {displayed.modelRecommendation!.unattendedRunners.join(", ")}, so this one still leaves that outlet open.</>}</p>}
                  {realWasFine && <p className="no-improvement-note" role="status"><strong>No change recommended on this play.</strong> The real positioning is worth as many points per miss as the best plan the model can build, counting the offensive rebound and the rival's transition, so the right-hand court is shown for comparison only, not as an instruction.</p>}
                  <section className={`metric-strip ${busy ? "is-refreshing" : ""}`}>
                    <Metric label="Offensive rebound chance" value={offensiveRebound == null ? "—" : `${Math.round(100 * offensiveRebound)}%`} detail={roles ? "Selected roles · model estimate" : "Recommended plan · model estimate"} />
                    <Metric label="Observed ball to rim" value={`${(displayed.observedRimTimeS ?? displayed.metrics.estimatedRimArrivalS).toFixed(2)} s`} accent="#66d1ff" />
                    <Metric label="Attack heatmap coverage" value={`${Math.round(100 * (realCoverage?.attack ?? 0))}% → ${Math.round(100 * (coverage?.attack ?? 0))}%`} accent={improvesCoverage ? "#ff956e" : "#9aa5b4"} detail={improvesCoverage ? "Real → recommendation" : "Real → best plan · no gain"} />
                    <Metric label="Defense heatmap coverage" value={`${Math.round(100 * (realCoverage?.defence ?? 0))}% → ${Math.round(100 * (coverage?.defence ?? 0))}%`} accent="#65aef2" detail="Real → recommendation" />
                  </section>
                  <p className="coverage-note">Coverage compares observed and recommended positions when the ball reaches the rim. Each percentage is landing mass within 1.35m of a team position; values read real → recommendation.</p>
                </>}
                {labDetail === "curve" && (observed?.shot.id === shotId && observed.modelRecommendation?.candidates?.length ? <DecisionCurve
                  candidates={observed.modelRecommendation.candidates}
                  selected={observed.modelRecommendation.selectedRebounders}
                  displayed={roles ? Object.values(roles).filter((action) => action === "rebound").length : observed.modelRecommendation.selectedRebounders}
                  onPick={(candidate) => {
                    if (candidate.rebounders === observed.modelRecommendation!.selectedRebounders) { setManual(null); return; }
                    const picked: Record<number, AttackerAction> = {};
                    observed.attackers.forEach((player) => { picked[player.id] = candidate.rebounderIds.includes(player.id) ? "rebound" : candidate.retreatIds.includes(player.id) ? "retreat" : "hold"; });
                    setManual({ shotId, roles: picked });
                  }}
                /> : <p className="release-headline is-loading">No alternative plans for this play.</p>)}
                {labDetail === "assignments" && <section className="panel assignment-panel">
                  <div className="section-heading"><div><span className="eyebrow">Why this plan</span><h2>Attacker assignments</h2></div><p>Every role states the spatial or transition reason behind it.</p></div>
                  <div className="table-wrap"><table><thead><tr><th>Attacker</th><th>Role rationale</th><th>Primary defender</th><th>Travel</th><th>Open reach</th><th>Contact cost</th><th>Paint denial</th><th title="Change in inside position on the matched defender, release to the plan's endpoints">Inside gained</th><th>Relative zone score</th></tr></thead><tbody>
                    {displayed.assignments.map((row) => <tr key={row.player} className={row.active ? "active-row" : ""}><td><strong>{row.player}</strong>{row.shooter && <span className="tag">Shooter</span>}</td><td><strong className="assignment-role">{ASSIGNMENT_ROLES[row.role] ?? row.role}</strong><small className="assignment-reason">{row.reason}</small></td><td>{row.defender}</td><td>{row.distance_m.toFixed(1)}m</td><td>{row.max_reach_m.toFixed(1)}m</td><td>{row.contact_cost_m === null ? "—" : `${row.contact_cost_m.toFixed(1)}m`}</td><td>{row.paint_cost_m === null ? "—" : `${row.paint_cost_m.toFixed(1)}m`}</td><td>{row.inside_gain_m == null ? "—" : `${row.inside_gain_m >= 0 ? "+" : "−"}${Math.abs(row.inside_gain_m).toFixed(1)}m`}</td><td>{row.zone_coverage === null ? "—" : `${Math.round(row.zone_coverage * 100)}%`}</td></tr>)}
                  </tbody></table></div>
                </section>}
                {labDetail === "checks" && <>
                  {validation && <section className="panel validation-panel" aria-label="Model validation">
                    <div className="validation-copy">
                      <span className="eyebrow">Out-of-game evidence</span>
                      <h2>Leave-one-game-out validation</h2>
                      <p>Every score comes from a game excluded from training. Baselines use a uniform player choice and the training-fold offensive-rebound prevalence.</p>
                      <small>{validation.games} held-out games · {validation.shots} shots · lower is better for log loss and Brier</small>
                    </div>
                    <div className="validation-metrics">
                      <div><span>Choice log loss</span><strong>{validation.weighted.choiceLogLoss.toFixed(3)}</strong><small>uniform {validation.weighted.uniformChoiceLogLoss.toFixed(3)}</small><em>{Math.round((1 - validation.weighted.choiceLogLoss / validation.weighted.uniformChoiceLogLoss) * 100)}% lower</em></div>
                      <div><span>Top-one winner</span><strong>{Math.round(validation.weighted.topOneAccuracy * 100)}%</strong><small>uniform {Math.round(validation.weighted.uniformTopOneAccuracy * 100)}%</small><em>{(validation.weighted.topOneAccuracy / validation.weighted.uniformTopOneAccuracy).toFixed(1)}× baseline</em></div>
                      <div><span>Team OREB Brier</span><strong>{validation.weighted.teamOrbBrier.toFixed(3)}</strong><small>prevalence {validation.weighted.baselineTeamOrbBrier.toFixed(3)}</small><em>{Math.round((1 - validation.weighted.teamOrbBrier / validation.weighted.baselineTeamOrbBrier) * 100)}% lower</em></div>
                    </div>
                  </section>}
                  <section className="method-note"><span>Selected event</span><strong>{displayed.shot.shooter} · Q{displayed.shot.period} {clock(displayed.shot.gameClock)} · {displayed.shot.distanceM.toFixed(1)}m</strong><p>The selected shot is excluded from its own landing estimate. Recommendations are model-based counterfactuals, not causal claims. Data: SkillCorner Open Data, Liga Endesa ACB 2025/26.</p></section>
                </>}
              </div>
            </DetailsDialog>}
          </>
        )}
        </>}
        {touring && page === "lab" && <Tour steps={LAB_TOUR} onView={tourView} onClose={endTour} />}
        {page === "lab" && insights && <Evidence report={insights} methodRequest={methodRequest} methodOnly />}
      </main>
    </div>
  );
}

// A small basketball beside the shooter's name.
function BallIcon() {
  return <svg className="shooter-ball" viewBox="0 0 16 16" width="12" height="12" role="img" aria-label="Shooter">
    <title>Shooter</title>
    <circle cx="8" cy="8" r="7" fill="#f08a3c" stroke="#2a1408" strokeWidth="1.2" />
    <path d="M1 8h14M8 1v14M3.2 3.2c2.4 2.4 2.4 7.2 0 9.6M12.8 3.2c-2.4 2.4-2.4 7.2 0 9.6" fill="none" stroke="#2a1408" strokeWidth="1" />
  </svg>;
}

// Who wins the rebound as a team, over each court.
/** The line under the cards: two lines always, so the courts never resize; a longer one opens with + more. */
function StoryLine({ head, why }: { head: string; why: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const line = ref.current;
    if (!line || open) return;
    // Measured again whenever the panel changes width, not only when the text changes.
    const measure = () => setLong(line.scrollHeight > line.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure); observer.observe(line);
    return () => observer.disconnect();
  }, [head, why, open]);
  return <div className="plan-story">
    <p ref={ref} className={`plan-action${open ? " is-open" : ""}`}><strong>{head}</strong> {why}</p>
    {(long || open) && <button type="button" className="plan-story-more" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "− less" : "+ more"}</button>}
  </div>;
}
