import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadAnalysis, loadCatalog, loadDesigner, loadInsights, loadValidation } from "./api";
import DecisionCurve from "./DecisionCurve";
import DetailsDialog from "./DetailsDialog";
import Evidence from "./Evidence";
import PlayDesigner from "./PlayDesigner";
import ShotMap from "./ShotMap";
import ReleaseAdvicePanel from "./ReleaseAdvicePanel";
import { longReboundLines } from "./longRebounds";
import ReboundCanvas, { type PlaybackCommand } from "./ReboundCanvas";
import type { ComparisonPhase } from "./timeline";
import { heatmapCoverage, observedCoverage, recommendedCoverage } from "./coverage";
import type { AnalysisPayload, InsightsReport, ShotCatalogItem, AttackerAction, Point, StrategyProfile, ValidationReport } from "./types";

const DEFAULT_CRASHERS = 4;
// The evidence screen opens first; the lab keeps its own address so a demo can link straight to it.
const pageFromHash = (): "evidence" | "lab" => window.location.hash === "#lab" ? "lab" : "evidence";
const clock = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
const surname = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;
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
  // No profile: the designer starts from the Real play recommendation.
  const [designerProfile, setDesignerProfile] = useState<StrategyProfile | null>(null);
  const [manual, setManual] = useState<{ shotId: string; roles: Record<number, AttackerAction> } | null>(null);
  const roles = manual?.shotId === shotId ? manual.roles : undefined;
  const [observed, setObserved] = useState<AnalysisPayload | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisPayload | null>(null);
  const [designerData, setDesignerData] = useState<AnalysisPayload | null>(null);
  const [designerLayout, setDesignerLayout] = useState<{
    shotId: string;
    point: Point;
    positions: Record<number, Point>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [designerRefreshing, setDesignerRefreshing] = useState(false);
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

  useEffect(() => {
    if (activeView !== "designer" || !analysis || analysis.shot.id !== shotId) return;
    const layout = designerLayout?.shotId === shotId ? designerLayout : null;
    const point = layout?.point ?? analysis.shotStart;
    const controller = new AbortController();
    setDesignerRefreshing(true); setError("");
    // Without manual roles or a chosen profile, start from the recommended plan,
    // which always beats or matches the real play.
    const recommendedRoles = observed?.shot.id === shotId ? Object.fromEntries(observed.attackers.map((player) => [player.id, player.action])) as Record<number, AttackerAction> : undefined;
    const startRoles = roles ?? (designerProfile ? undefined : recommendedRoles);
    loadDesigner(shotId, point, DEFAULT_CRASHERS, controller.signal, startRoles, layout?.positions, roles ? undefined : designerProfile ?? undefined)
      .then((payload) => { setDesignerData(payload); setDesignerRefreshing(false); })
      .catch((reason: Error) => { if (reason.name !== "AbortError") { setError(reason.message); setDesignerRefreshing(false); } });
    return () => controller.abort();
  }, [activeView, analysis?.shot.id, observed, shotId, designerLayout, roles, designerProfile]);

  const changeRole = (id: number, action: AttackerAction) => {
    const roleSource = activeView === "designer" && designerData?.shot.id === shotId ? designerData : analysis;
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
  const displayed = activeView === "designer" && designerData?.shot.id === shotId ? designerData : analysis;
  const coverage = useMemo(() => displayed ? recommendedCoverage(displayed) : null, [displayed]);
  const realCoverage = useMemo(() => {
    const source = observed ?? displayed;
    return source ? observedCoverage(source) : null;
  }, [observed, displayed]);
  // The real play and the displayed plan priced in points per miss by the backend.
  const realPoints = (observed?.shot.id === shotId ? observed.realPlay : undefined) ?? displayed?.realPlay;
  const planPoints = displayed?.planPoints;
  const realChance = realPoints?.chance ?? null;
  // The verdict holds while the coach looks at the untouched recommendation, in either view.
  const untouchedDesigner = activeView === "designer" && !designerProfile && designerLayout?.shotId !== shotId;
  const realWasFine = !roles && (activeView === "real" || untouchedDesigner) && Boolean(observed?.shot.id === shotId && observed.modelRecommendation?.realWasFine);
  const playerCoverage = useMemo(() => new Map(displayed?.attackers.map(player => [player.id, heatmapCoverage(displayed.surface, [player.end], []).attack]) ?? []), [displayed]);
  // A plan is only presented as an improvement when it actually covers more of
  // the landing distribution than the players already covered. When it does
  // not, the honest answer is that this play has no improvement to recommend.
  const coverageGain = coverage && realCoverage ? coverage.attack - realCoverage.attack : null;
  const improvesCoverage = coverageGain !== null && coverageGain > 0.005;
  const offensiveRebound = displayed?.designer?.probabilities.offensiveRebound ?? displayed?.conversion?.recommended;
  const busy = refreshing || designerRefreshing;
  const comparisonRouteIds = useMemo(() => analysis
    ? analysis.attackers.filter(player => player.active || player.action === "retreat").map(player => player.id)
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

  // Three ways into the same question, always in the same place above the lab:
  // watch a real play against the plan, rearrange a real play, or draw any shot.
  const LAB_VIEWS = [
    ["real", "Real play", "Watch a real play next to the modeled plan"],
    ["designer", "Play designer", "Move the players of a real play"],
    ["shotmap", "Shot map", "Any shot, any setup"],
  ] as const;
  const viewSwitch = <nav className="lab-views" aria-label="Decision lab view"><div role="tablist">
    {LAB_VIEWS.map(([view, label, hint]) =>
      <button key={view} type="button" role="tab" aria-selected={activeView === view} className={activeView === view ? "active" : ""} onClick={() => setActiveView(view)}><b>{label}</b><small>{hint}</small></button>)}
  </div></nav>;
  // The play being looked at, chosen inside the panel of the views that use real plays.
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
  const ROLE_LABELS: Record<AttackerAction, string> = { rebound: "Rebound", hold: "Hold", retreat: "Get back" };
  // What the plan is worth and what it asks for. Real play shows it in a strip above
  // the two courts, so its side panel keeps only what can be changed.
  const leaking = displayed?.modelRecommendation?.leakingDefenders ?? 0;
  const planSummary = displayed && <>
    <div className="plan-headline">
      {realWasFine && <div className="plan-verdict"><span className="eyebrow">Verdict</span><strong>Real play was right</strong><small>no plan gains points on it</small></div>}
      <div><span className="eyebrow">Offensive rebound chance</span><strong className={realChance != null && offensiveRebound != null && offensiveRebound - realChance > 0.005 ? "is-gain" : ""}>{realChance == null ? "" : `${Math.round(100 * realChance)}% → `}{offensiveRebound == null ? "—" : `${Math.round(100 * offensiveRebound)}%`}</strong><small>{realChance == null ? (roles ? "your roles" : "model plan") : `real play → ${roles ? "your roles" : "plan"}${offensiveRebound != null ? ` · ${offensiveRebound >= realChance ? "+" : "−"}${Math.abs(Math.round(100 * offensiveRebound) - Math.round(100 * realChance))} pp` : ""}`}</small></div>
      {realPoints && planPoints && <div><span className="eyebrow">Conceded in transition</span><strong className={planPoints.transitionPointsPerMiss < realPoints.transitionPointsPerMiss - 0.005 ? "is-gain" : ""}>{`${Math.round(100 * realPoints.transitionPointsPerMiss)} → ${Math.round(100 * planPoints.transitionPointsPerMiss)}`}</strong><small>pts per 100 misses</small></div>}
      {realPoints && planPoints && <div><span className="eyebrow">Net points</span><strong className={planPoints.netPerMiss > realPoints.netPerMiss + 0.005 ? "is-gain" : ""}>{`${signed(100 * realPoints.netPerMiss)} → ${signed(100 * planPoints.netPerMiss)}`}</strong><small>per 100 misses · rebound value − transition</small></div>}
      <div><span className="eyebrow">Landing area covered</span><strong className={improvesCoverage ? "is-gain" : ""}>{`${Math.round(100 * (realCoverage?.attack ?? 0))}% → ${Math.round(100 * (coverage?.attack ?? 0))}%`}</strong><small>{improvesCoverage ? "real play → plan" : "no gain on this play"}</small></div>
    </div>
    <div className="plan-text">
      {realWasFine
        ? <p className="plan-action"><strong>No change recommended.</strong> What the players did is worth as many points as any plan the model can build, once the rebound and the rival's transition are both counted. The plan shown is the best alternative, for comparison only.</p>
        : displayed.recommendationSummary?.action && <p className="plan-action">{displayed.recommendationSummary.action}</p>}
      {roles && activeView === "real" && <p className="plan-action">Your choice: {Object.values(roles).filter((action) => action === "rebound").length} to the rebound. The model fills the roles; the green dot marks its own plan.</p>}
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
              <section className={`analysis-content panel ${activeView === "designer" ? "is-designer" : ""} ${activeView === "real" ? "is-real" : ""}`}>
                {activeView === "real" ? <div className="real-play-workspace has-summary" ref={realPlayRef} role="tabpanel" aria-label="Real play and recommended positioning">
                  <div className="real-play-summary">{planSummary}</div>
                  <header className="real-play-pair-heading">
                    <div className="real-play-court-heading"><h2>Real play</h2></div>
                    <div className="real-play-court-heading"><h2>Recommended positioning</h2></div>
                  </header>
                  <div className="real-play-pair">
                    <ReboundCanvas key="real-actual" data={observed ?? analysis} mode="actual" presentation={comparisonPresentation} movement="actual" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} onClockChange={setComparisonShotClock} onPhaseChange={setComparisonPhase} onPlaybackStateChange={setComparisonRunning} />
                    <ol className="comparison-phases" aria-label="Comparison phase">{([['build-up','Build-up'],['landing','Landing heatmap'],['routes','Player routes'],['coverage','Heatmap coverage'],['outcome','Shot & rebound']] as const).map(([phase, label], index) => <li key={phase} className={comparisonPhase === phase ? "active" : ""}><button type="button" onClick={() => issueComparisonCommand("seek", phase)} aria-current={comparisonPhase === phase ? "step" : undefined} aria-label={`Show ${label} frame in both courts`}><b aria-hidden="true">{index + 1}</b><span>{label}</span></button></li>)}</ol>
                    <ReboundCanvas key="real-recommended" data={analysis} mode="actual" presentation={comparisonPresentation} movement="recommended" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} />
                  </div>
                  <div className="real-play-shared-controls">
                    <span className="comparison-shot-clock" title="Possession time remaining at this frame" aria-live="off">{comparisonShotClock || `Shot clock ${analysis.shot.shotClock.toFixed(1)} s`}</span>
                    <button className="primary-button" type="button" disabled={comparisonPresentation === "still"} onClick={() => issueComparisonCommand(comparisonRunning ? "pause" : "play")} aria-label={comparisonRunning ? "Pause both playbacks" : "Play both playbacks"}>{comparisonRunning ? "Ⅱ Pause both" : "▶ Play comparison"}</button>
                    <button className="restart-button" type="button" disabled={comparisonPresentation === "still"} onClick={() => issueComparisonCommand("restart")} aria-label="Restart both playbacks">↻ Restart</button>
                    <label className="speed-control"><select aria-label="Playback speed" title="Playback speed" disabled={comparisonPresentation === "still"} value={comparisonSpeed} onChange={(event) => setComparisonSpeed(Number(event.target.value))}><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select></label>
                    <button className="icon-button comparison-fullscreen" type="button" onClick={toggleComparisonFullscreen} aria-label={comparisonFullscreen ? "Exit full screen comparison" : "Full screen comparison"} title={comparisonFullscreen ? "Exit full screen" : "Full screen"}>⛶</button>
                    <div className="real-play-toggle comparison-presentation" role="group" aria-label="Comparison presentation"><button type="button" className={comparisonPresentation === "still" ? "active" : ""} aria-pressed={comparisonPresentation === "still"} onClick={() => changeComparisonPresentation("still")}>Still</button><button type="button" className={comparisonPresentation === "playback" ? "active" : ""} aria-pressed={comparisonPresentation === "playback"} onClick={() => changeComparisonPresentation("playback")}>Playback</button></div>
                  </div>
                </div> : designerData?.designer ? <div className="designer-with-summary"><div className="real-play-summary">{planSummary}</div><PlayDesigner
                  data={designerData}
                  pending={designerRefreshing}
                  manualPositions={designerLayout?.shotId === shotId ? designerLayout.positions : {}}
                  onCommit={(point) => setDesignerLayout(previous => ({
                    shotId,
                    point,
                    positions: previous?.shotId === shotId ? previous.positions : {},
                  }))}
                  onMovePlayer={(id, point) => setDesignerLayout(previous => ({
                    shotId,
                    point: previous?.shotId === shotId
                      ? previous.point
                      : designerData.designer?.requested ?? analysis.shotStart,
                    positions: {
                      ...(previous?.shotId === shotId ? previous.positions : {}),
                      [id]: point,
                    },
                  }))}
                  strategyProfile={roles ? null : designerProfile}
                  onStrategyProfile={(profile) => { setDesignerProfile(profile); setManual(null); }}
                  onReset={() => setDesignerLayout(null)}
                /></div> : <div className="designer-loading" role="status">Recalculating the play…</div>}
              </section>
              <aside className={`role-strategy panel ${busy ? "is-refreshing" : ""} is-compact-panel`} aria-busy={busy}>
                {playPicker}
                {activeView === "real" && candidates.length > 0 && <div className="lab-count">
                  <span>Players to the rebound</span>
                  <div className="lab-count-buttons" role="group" aria-label="Players to the rebound">
                    {candidates.map((candidate) => <button key={candidate.rebounders} type="button" className={`${candidate.rebounders === shownCount ? "active" : ""} ${candidate.rebounders === modelCount ? "is-recommended" : ""} ${candidate.reachesArea === false ? "is-out-of-reach" : ""}`} aria-pressed={candidate.rebounders === shownCount} onClick={() => pickCount(candidate.rebounders)} title={`${candidate.rebounders} to the rebound: ${Math.round(100 * candidate.expectedOffensiveRebound)}% expected offensive rebound${candidate.rebounders === modelCount ? " · the model's plan" : ""}${candidate.reachesArea === false ? " · someone cannot reach the rim area from where they stood" : ""}`}>
                      <b>{candidate.rebounders}</b><small>{Math.round(100 * candidate.expectedOffensiveRebound)}%</small>
                    </button>)}
                  </div>
                </div>}
                <div className="role-strategy-copy">
                  <div>{activeView === "real" ? <span className="eyebrow">Player roles · click one for its route</span> : <h2>Player roles</h2>}</div>
                  {(roles || (activeView === "designer" && designerProfile)) && <button type="button" className="reset-recommendation" onClick={() => { setManual(null); setDesignerProfile(null); }}>{activeView === "real" ? "Model plan" : "Reset recommendation"}</button>}
                </div>
                <div className="role-roster">
                  {displayed.attackers.map((player, index) => {
                    const action = roles?.[player.id] ?? player.action;
                    const assignment = displayed.assignments.find(row => row.player === player.name);
                    const cue = action === "rebound"
                      ? `${Math.round((playerCoverage.get(player.id) ?? 0) * 100)}% heatmap coverage`
                      : action === "retreat" && assignment?.transition_threat
                        ? `Cover ${surname(assignment.transition_threat)}`
                        : "Preserve spacing";
                    return <div key={player.id} className="role-player">
                      {activeView === "real" ? <button type="button" className="role-player-identity route-player-button" aria-label={`Show player route for ${player.name}`} aria-pressed={selectedRouteId === player.id} title={`Show ${player.name}'s route in both courts`} onClick={() => showPlayerRoute(player.id)}><span className="role-player-name"><b style={{ background: player.colour }}>{index + 1}</b>{surname(player.name)}</span><small>{cue}</small></button> : <div className="role-player-identity"><span className="role-player-name"><b style={{ background: player.colour }}>{index + 1}</b>{surname(player.name)}</span><small>{cue}</small></div>}
                      {activeView === "real" ? <span className={`role-label is-${action}`}>{ROLE_LABELS[action]}</span> : <div className="role-picker" role="group" aria-label={`Role for ${player.name}`}>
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
                    <Metric label={activeView === "designer" ? "Estimated ball to rim" : "Observed ball to rim"} value={`${(activeView === "designer" ? displayed.metrics.estimatedRimArrivalS : displayed.observedRimTimeS ?? displayed.metrics.estimatedRimArrivalS).toFixed(2)} s`} accent="#66d1ff" />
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
                    {displayed.assignments.map((row) => <tr key={row.player} className={row.active ? "active-row" : ""}><td><strong>{row.player}</strong>{row.shooter && <span className="tag">Shooter</span>}</td><td><strong className="assignment-role">{row.role}</strong><small className="assignment-reason">{row.reason}</small></td><td>{row.defender}</td><td>{row.distance_m.toFixed(1)}m</td><td>{row.max_reach_m.toFixed(1)}m</td><td>{row.contact_cost_m === null ? "—" : `${row.contact_cost_m.toFixed(1)}m`}</td><td>{row.paint_cost_m === null ? "—" : `${row.paint_cost_m.toFixed(1)}m`}</td><td>{row.inside_gain_m == null ? "—" : `${row.inside_gain_m >= 0 ? "+" : "−"}${Math.abs(row.inside_gain_m).toFixed(1)}m`}</td><td>{row.zone_coverage === null ? "—" : `${Math.round(row.zone_coverage * 100)}%`}</td></tr>)}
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
                  <section className="method-note"><span>{activeView === "designer" ? "Designed release" : "Selected event"}</span><strong>{displayed.shot.shooter} · Q{displayed.shot.period} {clock(displayed.shot.gameClock)} · {displayed.shot.distanceM.toFixed(1)}m</strong><p>{activeView === "designer" ? "The selected game is excluded from local estimates. Expected points combine shot value and modeled second-chance value." : "The selected shot is excluded from its own landing estimate. Recommendations are model-based counterfactuals, not causal claims."} Data: SkillCorner Open Data, Liga Endesa ACB 2025/26.</p></section>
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
