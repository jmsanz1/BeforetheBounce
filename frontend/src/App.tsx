import { surname } from "./names";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadAnalysis, loadCatalog, loadInsights, loadValidation } from "./api";
import DecisionCurve from "./DecisionCurve";
import DetailsDialog from "./DetailsDialog";
import Evidence from "./Evidence";
import { editedChance, editedPlan, planPrice, reachFor } from "./planEdit";
import ShotMap from "./ShotMap";
import ReleaseAdvicePanel from "./ReleaseAdvicePanel";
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
type LabDetail = "why" | "curve" | "start" | "assignments" | "checks";
const LAB_DETAILS: Array<[LabDetail, string, string]> = [
  ["why", "Why this plan", "The plan in words, long rebounds, coverage and the full metrics"],
  ["curve", "How many to send", "Expected offensive rebound for every number of rebounders"],
  ["start", "Where to start from", "A one-meter step from each rebounder's release position"],
  ["assignments", "Assignments", "Every attacker's role, defender, travel and inside position"],
  ["checks", "Model checks", "Leave-one-game-out validation and method notes"],
];

function Metric({ label, value, accent, detail }: { label: string; value: string; accent?: string; detail?: string }) {
  return <div className="metric-card"><span>{label}</span><strong style={{ color: accent }}>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

function Skeleton() {
  return <div className="panel loading-panel"><div className="skeleton wide" /><div className="skeleton" /><div className="skeleton short" /></div>;
}

export default function App() {
  const [catalog, setCatalog] = useState<ShotCatalogItem[]>([]);
  const [scope, setScope] = useState<"triples" | "all">("triples");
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

  const scoped = useMemo(() => scope === "triples" ? catalog.filter((shot) => shot.three) : catalog, [catalog, scope]);
  const games = useMemo(() => [...new Set(scoped.map((shot) => shot.gameId))].sort((a, b) => a - b), [scoped]);
  const gameShots = useMemo(() => scoped.filter((shot) => shot.gameId === gameId), [scoped, gameId]);

  useEffect(() => {
    if (!scoped.length) return;
    if (gameId === null || !games.includes(gameId)) {
      const next = scoped[0]; setGameId(next.gameId); setShotId(next.shotId); return;
    }
    if (!gameShots.some((shot) => shot.shotId === shotId)) setShotId(gameShots[0]?.shotId ?? "");
  }, [scope, scoped, games, gameId, gameShots, shotId]);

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
  const comparisonRouteIds = useMemo(() => analysis
    ? analysis.attackers.filter(player => player.action !== "hold" || Math.hypot(player.end[0] - player.start[0], player.end[1] - player.start[1]) > 0.1).map(player => player.id)
    : [], [analysis]);
  useEffect(() => { setSelectedRouteId(null); }, [analysis, activeView]);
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
  const planEdit: PlanEdit | null = activeView === "designer" && analysis ? {
    selectedId: editTarget,
    editableIds,
    reachFor: (id: number) => displayed ? reachFor(analysis, displayed, id) : null,
    onSelect: setEditPlayerId,
    onMove: (id: number, point: Point) => setEdits(previous => ({ key: editKey, ends: { ...(previous?.key === editKey ? previous.ends : {}), [id]: point } })),
  } : null;
  // Three ways into the same question, always in the same place above the lab:
  // watch a real play against the plan, rearrange a real play, or draw any shot.
  const LAB_VIEWS = [
    ["real", "Real play"],
    ["shotmap", "Whiteboard"],
  ] as const;
  // What the coach changes on the left, and what the center-right shows, for each view.
  const LAB_GUIDES: Record<typeof activeView, [string, string]> = {
    real: ["Pick a real play. Choose how many go to the rebound, or set each player's role.", "The real play next to the model's plan, and what each is worth. Edit the plan to move players."],
    designer: ["Pick a real play. Choose how many go to the rebound, or set each player's role.", "Press any player marked ✎ on the plan court, then drag them inside the ground they can reach."],
    shotmap: ["Place any shot, give the ball to any player, then choose how many go to the rim or each player's role.", "Where each player should be when the ball reaches the rim, and the points it is worth."],
  };
  const viewSwitch = <nav className="lab-views" aria-label="Decision lab view"><div role="tablist">
    {LAB_VIEWS.map(([view, label]) => {
      const on = view === "shotmap" ? activeView === "shotmap" : activeView !== "shotmap";
      return <button key={view} type="button" role="tab" aria-selected={on} className={on ? "active" : ""} onClick={() => { if (!on) setActiveView(view); }}><b>{label}</b></button>;
    })}
  </div>
    <div className="lab-guide">
      <p className="is-edit"><b>Edit · left</b>{LAB_GUIDES[activeView][0]}</p>
      <p className="is-result"><b>Result · center-right</b>{LAB_GUIDES[activeView][1]}</p>
    </div>
  </nav>;
  // The play being looked at, chosen inside the panel of the views that use real plays.
  const planMode = <div className="plan-mode" role="group" aria-label="Plan shown">
    <button type="button" className={activeView === "real" ? "active" : ""} aria-pressed={activeView === "real"} onClick={() => setActiveView("real")}>Recommendation</button>
    <button type="button" className={activeView === "designer" ? "active" : ""} aria-pressed={activeView === "designer"} onClick={() => enterEdit()}>✎ Edit recommendation</button>
  </div>;
  const playPicker = <div className="lab-play-picker" aria-label="Choose a play">
    <div className="segmented lab-scope" role="group" aria-label="Shot sample"><div><button className={scope === "triples" ? "active" : ""} onClick={() => setScope("triples")}>Threes</button><button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>All shots</button></div></div>
    <select aria-label="Game" title="Game" value={gameId ?? ""} onChange={(event) => { const id = Number(event.target.value); setGameId(id); setShotId(scoped.find((shot) => shot.gameId === id)?.shotId ?? ""); }}>{games.map((game) => <option key={game} value={game}>{gameNames.get(game)}</option>)}</select>
    <select aria-label="Defensive rebound opportunity" title="Play" className="lab-shot-select" value={shotId} onChange={(event) => setShotId(event.target.value)}>{gameShots.map((shot) => <option key={shot.shotId} value={shot.shotId}>{shot.label}</option>)}</select>
  </div>;
  // Real play only lets the coach change how many go to the rebound; the model fills the roles.
  const candidates = observed?.shot.id === shotId ? observed.modelRecommendation?.candidates ?? [] : [];
  const modelCount = observed?.shot.id === shotId ? observed.modelRecommendation?.selectedRebounders : undefined;
  const shownCount = roles ? Object.values(roles).filter((action) => action === "rebound").length : modelCount;
  const pickCount = (count: number) => {
    const candidate = candidates.find((item) => item.rebounders === count);
    if (!candidate || !observed) return;
    if (count === modelCount) { setManual(null); return; }
    const picked: Record<number, AttackerAction> = {};
    observed.attackers.forEach((player) => { picked[player.id] = candidate.rebounderIds.includes(player.id) ? "rebound" : candidate.retreatIds.includes(player.id) ? "retreat" : "hold"; });
    setManual({ shotId, roles: picked });
  };
  const ROLE_LABELS: Record<AttackerAction, string> = { rebound: "Crash", hold: "Long rebound", retreat: "Get back" };
  // The backend's role names, as the roster reads them.
  const ASSIGNMENT_ROLES: Record<string, string> = { "Attack the rebound": "Crash", "Hold balance": "Long rebound", "Cover transition": "Get back" };
  // What the plan is worth and what it asks for. Real play shows it in a strip above
  // the two courts, so its side panel keeps only what can be changed.
  const leaking = displayed?.modelRecommendation?.leakingDefenders ?? 0;
  const planSummary = displayed && <>
    <div className="plan-headline">
      {realWasFine && <div className="plan-verdict"><span className="eyebrow">Verdict</span><strong>Real play was right</strong><small>no plan gains points on it</small></div>}
      <div><span className="eyebrow">Offensive rebound chance</span><strong className={realChance != null && offensiveRebound != null && offensiveRebound - realChance > 0.005 ? "is-gain" : ""}>{realChance == null ? "" : `${Math.round(100 * realChance)}% → `}{offensiveRebound == null ? "—" : `${Math.round(100 * offensiveRebound)}%`}</strong><small>{realChance == null ? (roles ? "your roles" : "model plan") : `real play → ${roles ? "your roles" : "plan"}${offensiveRebound != null ? ` · ${Math.round(100 * offensiveRebound) >= Math.round(100 * realChance) ? "+" : "−"}${Math.abs(Math.round(100 * offensiveRebound) - Math.round(100 * realChance))} pp` : ""}`}</small></div>
      {realPoints && planPoints && <div><span className="eyebrow">Conceded in transition</span><strong className={planPoints.transitionPointsPerMiss < realPoints.transitionPointsPerMiss - 0.005 ? "is-gain" : ""}>{`${Math.round(100 * realPoints.transitionPointsPerMiss)} → ${Math.round(100 * planPoints.transitionPointsPerMiss)}`}</strong><small>pts per 100 misses</small></div>}
      {realPoints && planPoints && <div><span className="eyebrow">Net points</span><strong className={planPoints.netPerMiss > realPoints.netPerMiss + 0.005 ? "is-gain" : ""}>{`${signed(100 * realPoints.netPerMiss)} → ${signed(100 * planPoints.netPerMiss)}`}</strong><small>per 100 misses · rebound value − transition</small></div>}
      <div><span className="eyebrow">Landing area covered</span><strong className={improvesCoverage ? "is-gain" : ""}>{`${Math.round(100 * (realCoverage?.attack ?? 0))}% → ${Math.round(100 * (coverage?.attack ?? 0))}%`}</strong><small>{improvesCoverage ? "real play → plan" : "no gain on this play"}</small></div>
    </div>
    <div className="plan-text">
      {realWasFine
        ? <p className="plan-action"><strong>No change recommended.</strong> What the players did is worth as many points as any plan the model can build, once the rebound and the rival's transition are both counted. The plan shown is the best alternative, for comparison only.</p>
        : null}
      {leaking > 0 && displayed.modelRecommendation!.maximumRebounders <= 3 && <button type="button" className="plan-flag" onClick={() => setLabDetail("why")}><strong>{leaking} defender{leaking === 1 ? "" : "s"} already running:</strong> at most {displayed.modelRecommendation!.maximumRebounders} go to the rebound.</button>}
    </div>
  </>;

  return (
    <div className="app-shell">
      {/* One header for both screens: brand, the screen switch, and the controls of the screen shown. */}
      <header className="topbar app-header">
        <a className="brand" href="#evidence" aria-label="Before the Bounce home"><span className="brand-mark">B</span><span><b>Before the Bounce</b></span></a>
        <nav className="page-nav" aria-label="Screen"><div role="tablist"><button type="button" role="tab" aria-selected={page === "evidence"} className={page === "evidence" ? "active" : ""} onClick={() => openPage("evidence")}>Why it matters</button><button type="button" role="tab" aria-selected={page === "lab"} className={page === "lab" ? "active" : ""} onClick={() => openPage("lab")}>Decision lab</button></div></nav>
        <div className="header-actions"><button type="button" className="method-button" aria-haspopup="dialog" onClick={() => setMethodRequest((count) => count + 1)}>Data &amp; method</button></div>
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
                  <div className="real-play-summary">{planMode}{planSummary}</div>
                  <header className="real-play-pair-heading">
                    <div className="real-play-court-heading"><h2>Real play</h2></div>
                    <div className="real-play-court-heading"><h2>{roles || ends ? "Your plan" : "Recommended positioning"}</h2>{ends && <button type="button" className="plan-edit-reset" onClick={() => setEdits(null)}>↺ Model spots</button>}</div>
                  </header>
                  <div className="real-play-pair">
                    <ReboundCanvas key="real-actual" data={observed ?? analysis} mode="actual" presentation={comparisonPresentation} movement="actual" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} onClockChange={setComparisonShotClock} onPhaseChange={setComparisonPhase} onPlaybackStateChange={setComparisonRunning} match={match} />
                    <ol className="comparison-phases" aria-label="Comparison phase">{([['build-up','Build-up'],['landing','Landing heatmap'],['routes','Player routes'],['coverage','Heatmap coverage'],['outcome','Shot & rebound']] as const).map(([phase, label], index) => <li key={phase} className={comparisonPhase === phase ? "active" : ""}><button type="button" disabled={activeView === "designer"} onClick={() => issueComparisonCommand("seek", phase)} aria-current={comparisonPhase === phase ? "step" : undefined} aria-label={`Show ${label} frame in both courts`}><b aria-hidden="true">{index + 1}</b><span>{label}</span></button></li>)}</ol>
                    <ReboundCanvas key="real-recommended" data={displayed} mode="actual" presentation={comparisonPresentation} movement="recommended" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} match={match} edit={planEdit} />
                  </div>
                  {activeView === "designer" ? <div className="real-play-shared-controls plan-edit-hint">
                    {(() => {
                      const picked = editTarget === null ? null : displayed.attackers.find(player => player.id === editTarget);
                      if (!picked) return <span>✎ Press any player on the right court to see how far they can get, then drag them.</span>;
                      const limit = picked.action === "rebound" ? " Crash: inside 4m of the rim." : picked.action === "hold" ? " Long rebound: 4m to 6.75m out." : " Get back: beyond 6.75m, out of the rebound.";
                      return <span>✎ <b>{surname(picked.name)}</b>: drag inside the shaded area, where they can get in time.{limit} Press elsewhere to let go.</span>;
                    })()}
                    {match && <span className="plan-edit-match">Team match <b>{Math.round(100 * match.team)}%</b></span>}
                  </div> : <>
                  <div className="real-play-shared-controls">
                    <span className="comparison-shot-clock" title="Possession time remaining at this frame" aria-live="off">{comparisonShotClock || `Shot clock ${analysis.shot.shotClock.toFixed(1)} s`}</span>
                    <button className="primary-button" type="button" disabled={comparisonPresentation === "still"} onClick={() => issueComparisonCommand(comparisonRunning ? "pause" : "play")} aria-label={comparisonRunning ? "Pause both playbacks" : "Play both playbacks"}>{comparisonRunning ? "Ⅱ Pause both" : "▶ Play comparison"}</button>
                    <button className="restart-button" type="button" disabled={comparisonPresentation === "still"} onClick={() => issueComparisonCommand("restart")} aria-label="Restart both playbacks">↻ Restart</button>
                    <label className="speed-control"><select aria-label="Playback speed" title="Playback speed" disabled={comparisonPresentation === "still"} value={comparisonSpeed} onChange={(event) => setComparisonSpeed(Number(event.target.value))}><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select></label>
                    <button className="icon-button comparison-fullscreen" type="button" onClick={toggleComparisonFullscreen} aria-label={comparisonFullscreen ? "Exit full screen comparison" : "Full screen comparison"} title={comparisonFullscreen ? "Exit full screen" : "Full screen"}>⛶</button>
                    <div className="real-play-toggle comparison-presentation" role="group" aria-label="Comparison presentation"><button type="button" className={comparisonPresentation === "still" ? "active" : ""} aria-pressed={comparisonPresentation === "still"} onClick={() => changeComparisonPresentation("still")}>Still</button><button type="button" className={comparisonPresentation === "playback" ? "active" : ""} aria-pressed={comparisonPresentation === "playback"} onClick={() => changeComparisonPresentation("playback")}>Playback</button></div>
                  </div>
                  </>}
                </div>}
              </section>
              <aside className={`role-strategy panel ${busy ? "is-refreshing" : ""} is-compact-panel`} aria-busy={busy}>
                {playPicker}
                {candidates.length > 0 && <div className="lab-count">
                  <span>Players to the rebound</span>
                  <div className="lab-count-buttons" role="group" aria-label="Players to the rebound">
                    {candidates.map((candidate) => <button key={candidate.rebounders} type="button" className={`${candidate.rebounders === shownCount ? "active" : ""} ${candidate.rebounders === modelCount ? "is-recommended" : ""} ${candidate.reachesArea === false ? "is-out-of-reach" : ""}`} aria-pressed={candidate.rebounders === shownCount} onClick={() => pickCount(candidate.rebounders)} title={`${candidate.rebounders} to the rebound: ${Math.round(100 * candidate.expectedOffensiveRebound)}% expected offensive rebound${candidate.rebounders === modelCount ? " · the model's plan" : ""}${candidate.reachesArea === false ? " · someone cannot reach the rim area from where they stood" : ""}`}>
                      <b>{candidate.rebounders}</b><small>{Math.round(100 * candidate.expectedOffensiveRebound)}%</small>
                    </button>)}
                  </div>
                </div>}
                <div className="role-strategy-copy">
                  <div><span className="eyebrow">Who does what · {roles || ends ? "your plan" : "model plan"}</span></div>
                  {(roles || ends) && <button type="button" className="reset-recommendation" onClick={() => { setManual(null); setEdits(null); }}>↺ Model plan</button>}
                </div>
                <div className="role-roster">
                  {displayed.attackers.map((player, index) => {
                    const action = roles?.[player.id] ?? player.action;
                    const assignment = displayed.assignments.find(row => row.player === player.name);
                    const cue = action === "rebound"
                      ? `${Math.round((playerCoverage.get(player.id) ?? 0) * 100)}% heatmap coverage`
                      : action === "retreat" ? "" : "Preserve spacing";
                    return <div key={player.id} className="role-player">
                      {activeView === "real" ? <button type="button" className="role-player-identity route-player-button" aria-label={`Show player route for ${player.name}`} aria-pressed={selectedRouteId === player.id} title={`Show ${player.name}'s route in both courts`} onClick={() => showPlayerRoute(player.id)}><span className="role-player-name">{surname(player.name)}</span><small>{cue}</small></button> : <div className="role-player-identity"><span className="role-player-name">{surname(player.name)}</span><small>{cue}</small></div>}
                      {<div className="role-picker" role="group" aria-label={`Role for ${player.name}`}>
                        {(["rebound", "hold", "retreat"] as AttackerAction[]).map(option => <button key={option} type="button" className={action === option ? "active" : ""} onClick={() => changeRole(player.id, option)}>{ROLE_LABELS[option]}</button>)}
                      </div>}

                    </div>;
                  })}
                </div>
                <div className="lab-detail-buttons" role="group" aria-label="More detail">
                  {LAB_DETAILS.filter(([id]) => id !== "curve" && (id !== "start" || activeView === "real")).filter(([id]) => id !== "checks" || validation).map(([id, label, hint]) => <button key={id} type="button" aria-haspopup="dialog" title={hint} onClick={() => setLabDetail(id)}>{label}</button>)}
                </div>
                {busy && <span className="strategy-updating" role="status">Recalculating positions…</span>}
              </aside>
            </div>
            {labDetail && <DetailsDialog title={LAB_DETAILS.find(([id]) => id === labDetail)?.[1] ?? "Details"} onClose={closeLabDetail}>
              <div className="lab-dialog-body">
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
                {labDetail === "start" && <ReleaseAdvicePanel shotId={shotId} roles={roles} />}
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
        {page === "lab" && insights && <Evidence report={insights} methodRequest={methodRequest} methodOnly />}
      </main>
    </div>
  );
}
