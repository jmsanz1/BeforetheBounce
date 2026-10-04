import { useEffect, useMemo, useRef, useState } from "react";
import { loadAnalysis, loadCatalog, loadDesigner, loadValidation } from "./api";
import PlayDesigner from "./PlayDesigner";
import ReboundCanvas from "./ReboundCanvas";
import type { AnalysisPayload, ShotCatalogItem, AttackerAction, Point, StrategyProfile, ValidationReport } from "./types";

const DEFAULT_CRASHERS = 4;
const clock = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
const surname = (name: string) => name.trim().split(/\s+/).at(-1) ?? name;

function Metric({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return <div className="metric-card"><span>{label}</span><strong style={{ color: accent }}>{value}</strong></div>;
}

function Skeleton() {
  return <div className="panel loading-panel"><div className="skeleton wide" /><div className="skeleton" /><div className="skeleton short" /></div>;
}

export default function App() {
  const [catalog, setCatalog] = useState<ShotCatalogItem[]>([]);
  const [scope, setScope] = useState<"triples" | "all">("triples");
  const [gameId, setGameId] = useState<number | null>(null);
  const [shotId, setShotId] = useState("");
  const [activeView, setActiveView] = useState<"real" | "simulations" | "designer">("real");
  const [actualPresentation, setActualPresentation] = useState<"still" | "playback">("playback");
  const [recommendedPresentation, setRecommendedPresentation] = useState<"still" | "playback">("playback");
  const [comparisonCommand, setComparisonCommand] = useState<{ id: number; action: "play" | "pause" | "restart" }>({ id: 0, action: "restart" });
  const [comparisonRunning, setComparisonRunning] = useState(false);
  const [comparisonSpeed, setComparisonSpeed] = useState(1);
  const [comparisonShotClock, setComparisonShotClock] = useState("");
  const [comparisonPhase, setComparisonPhase] = useState<"build-up" | "landing" | "routes" | "outcome">("build-up");
  const [comparisonFullscreen, setComparisonFullscreen] = useState(false);
  const realPlayRef = useRef<HTMLDivElement>(null);
  const [designerProfile, setDesignerProfile] = useState<StrategyProfile>("balanced");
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
    loadDesigner(shotId, point, DEFAULT_CRASHERS, controller.signal, roles, layout?.positions, roles ? undefined : designerProfile)
      .then((payload) => { setDesignerData(payload); setDesignerRefreshing(false); })
      .catch((reason: Error) => { if (reason.name !== "AbortError") { setError(reason.message); setDesignerRefreshing(false); } });
    return () => controller.abort();
  }, [activeView, analysis?.shot.id, shotId, designerLayout, roles, designerProfile]);

  const changeRole = (id: number, action: AttackerAction) => {
    const roleSource = activeView === "designer" && designerData?.shot.id === shotId ? designerData : analysis;
    if (!roleSource || roleSource.shot.id !== shotId) return;
    setManual(previous => {
      const current = previous?.shotId === shotId
        ? previous.roles
        : Object.fromEntries(roleSource.attackers.map(player => [player.id, player.action]));
      const next = { ...current, [id]: action };
      return Object.values(next).filter(value => value === "rebound").length > 4
        ? previous
        : { shotId, roles: next };
    });
  };
  const gameNames = new Map(catalog.map(shot => [shot.gameId, `${shot.homeTeam} – ${shot.awayTeam}`]));
  const selected = catalog.find((shot) => shot.shotId === shotId);
  const displayed = activeView === "designer" && designerData?.shot.id === shotId ? designerData : analysis;
  const busy = refreshing || designerRefreshing;
  const comparisonRouteIds = useMemo(() => analysis
    ? analysis.attackers.filter(player => player.active || player.action === "retreat").map(player => player.id)
    : [], [analysis]);
  const issueComparisonCommand = (action: "play" | "pause" | "restart") => {
    setComparisonCommand(previous => ({ id: previous.id + 1, action }));
  };
  const changeComparisonPresentation = (side: "actual" | "recommended", presentation: "still" | "playback") => {
    if (side === "actual") setActualPresentation(presentation);
    else setRecommendedPresentation(presentation);
  };
  const toggleComparisonFullscreen = () => {
    if (document.fullscreenElement === realPlayRef.current) void document.exitFullscreen();
    else void realPlayRef.current?.requestFullscreen?.();
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Before the Bounce home"><span className="brand-mark">B</span><span><b>Before the Bounce</b><small>Rebound decision lab</small></span></a>
      </header>

      <main id="top">
        <section className="hero">
          <div><span className="eyebrow">From tracking to decision</span><h1>Own the space <em>before</em> the bounce.</h1><p>We estimate where a missed shot will land, identify which attackers can reach distinct rebound zones and model how the defence closes those routes.</p></div>
          {selected && <div className="hero-shot"><span>Selected play</span><strong>{selected.shooter}</strong><small>{gameNames.get(selected.gameId)} · {selected.region.replaceAll("_", " ")}</small></div>}
        </section>

        <section className="control-deck">
          <div className="control-group segmented"><span>Shot sample</span><div><button className={scope === "triples" ? "active" : ""} onClick={() => setScope("triples")}>Three-pointers</button><button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>All shots</button></div></div>
          <label className="control-group"><span>Game</span><select value={gameId ?? ""} onChange={(event) => { const id = Number(event.target.value); setGameId(id); setShotId(scoped.find((shot) => shot.gameId === id)?.shotId ?? ""); }}>{games.map((game) => <option key={game} value={game}>{gameNames.get(game)}</option>)}</select></label>
          <label className="control-group shot-select"><span>Defensive rebound opportunity</span><select value={shotId} onChange={(event) => setShotId(event.target.value)}>{gameShots.map((shot) => <option key={shot.shotId} value={shot.shotId}>{shot.label}</option>)}</select></label>
        </section>
        {error && <div className="error-banner"><strong>Could not load the analysis.</strong><span>{error}</span></div>}
        {loading || (!analysis && refreshing) ? <Skeleton /> : analysis && displayed && (
          <>
            <div className="analysis-layout">
              <section className={`analysis-content panel ${activeView === "designer" ? "is-designer" : ""} ${activeView === "real" ? "is-real" : ""}`}>
                {activeView === "real" ? <div className="real-play-workspace" ref={realPlayRef} role="tabpanel" aria-label="Real play and recommended positioning">
                  <header className="real-play-pair-heading">
                    <div className="real-play-court-heading"><h2>Real play</h2><div className="real-play-toggle" role="group" aria-label="Real play presentation"><button type="button" className={actualPresentation === "still" ? "active" : ""} aria-pressed={actualPresentation === "still"} onClick={() => changeComparisonPresentation("actual", "still")}>Still</button><button type="button" className={actualPresentation === "playback" ? "active" : ""} aria-pressed={actualPresentation === "playback"} onClick={() => changeComparisonPresentation("actual", "playback")}>Playback</button></div></div>
                    <div className="real-play-court-heading"><h2>Recommended positioning</h2><div className="real-play-toggle" role="group" aria-label="Recommended positioning presentation"><button type="button" className={recommendedPresentation === "still" ? "active" : ""} aria-pressed={recommendedPresentation === "still"} onClick={() => changeComparisonPresentation("recommended", "still")}>Still</button><button type="button" className={recommendedPresentation === "playback" ? "active" : ""} aria-pressed={recommendedPresentation === "playback"} onClick={() => changeComparisonPresentation("recommended", "playback")}>Playback</button></div></div>
                  </header>
                  <div className="real-play-pair">
                    <ReboundCanvas key="real-actual" data={observed ?? analysis} mode="actual" presentation={actualPresentation} movement="actual" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} onClockChange={setComparisonShotClock} onPhaseChange={setComparisonPhase} onPlaybackStateChange={setComparisonRunning} />
                    <ol className="comparison-phases" aria-label="Comparison phase">{([['build-up','Build-up'],['landing','Landing heatmap'],['routes','Player routes'],['outcome','Shot & rebound']] as const).map(([phase, label], index) => <li key={phase} className={comparisonPhase === phase ? "active" : ""} aria-current={comparisonPhase === phase ? "step" : undefined}><b aria-hidden="true">{index + 1}</b><span>{label}</span></li>)}</ol>
                    <ReboundCanvas key="real-recommended" data={analysis} mode="actual" presentation={recommendedPresentation} movement="recommended" paired routePlayerIds={comparisonRouteIds} hideControls playbackCommand={comparisonCommand} speedOverride={comparisonSpeed} />
                  </div>
                  <div className="real-play-shared-controls">
                    <button className="primary-button" type="button" onClick={() => issueComparisonCommand(comparisonRunning ? "pause" : "play")} aria-label={comparisonRunning ? "Pause both playbacks" : "Play both playbacks"}>{comparisonRunning ? "Ⅱ Pause both" : "▶ Play comparison"}</button>
                    <button className="restart-button" type="button" onClick={() => issueComparisonCommand("restart")} aria-label="Restart both playbacks">↻ Restart</button>
                    <span className="shot-clock-readout" aria-live="off">{comparisonShotClock || `Shot clock ${analysis.shot.shotClock.toFixed(1)} s`}</span>
                    <label className="speed-control">Speed<select value={comparisonSpeed} onChange={(event) => setComparisonSpeed(Number(event.target.value))}><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select></label>
                    <button className="icon-button comparison-fullscreen" type="button" onClick={toggleComparisonFullscreen} aria-label={comparisonFullscreen ? "Exit full screen comparison" : "Full screen comparison"} title={comparisonFullscreen ? "Exit full screen" : "Full screen"}>⛶</button>
                  </div>
                </div> : activeView === "simulations" ? <div className={`simulation-view ${refreshing ? "is-refreshing" : ""}`} role="tabpanel" aria-label="Simulations">
                  <ReboundCanvas key="simulation" data={analysis} mode="simulation" compact />
                  {refreshing && <div className="simulation-update-overlay" role="status">Updating the simulated strategy…</div>}
                </div> : designerData?.designer ? <PlayDesigner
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
                /> : <div className="designer-loading" role="status">Recalculating the play…</div>}
              </section>
              <aside className={`role-strategy panel ${busy ? "is-refreshing" : ""}`} aria-busy={busy}>
                <nav className="view-switch segmented" aria-label="Analysis view"><div role="tablist"><button role="tab" aria-selected={activeView === "real"} className={activeView === "real" ? "active" : ""} onClick={() => setActiveView("real")}>Real play</button><button role="tab" aria-selected={activeView === "simulations"} className={activeView === "simulations" ? "active" : ""} onClick={() => setActiveView("simulations")}>Simulations</button><button role="tab" aria-selected={activeView === "designer"} className={activeView === "designer" ? "active" : ""} onClick={() => setActiveView("designer")}>Play designer</button></div></nav>
                <div className="role-strategy-copy">
                  <div><span className="eyebrow">{roles ? "Custom strategy" : "Model recommendation"}</span><h2>Player roles</h2></div>
                  {roles && <button type="button" className="reset-recommendation" onClick={() => setManual(null)}>Reset recommendation</button>}
                </div>
                <div className="role-roster">
                  {displayed.attackers.map((player, index) => {
                    const action = roles?.[player.id] ?? player.action;
                    const reboundCount = displayed.attackers.filter(item => (roles?.[item.id] ?? item.action) === "rebound").length;
                    const assignment = displayed.assignments.find(row => row.player === player.name);
                    const cue = action === "rebound"
                      ? `${Math.round((assignment?.zone_coverage ?? 0) * 100)}% landing coverage`
                      : action === "retreat" && assignment?.transition_threat
                        ? `Cover ${surname(assignment.transition_threat)}`
                        : "Preserve spacing";
                    return <div key={player.id} className="role-player">
                      <div className="role-player-identity"><span className="role-player-name"><b style={{ background: player.colour }}>{index + 1}</b>{surname(player.name)}</span><small>{cue}</small></div>
                      <div className="role-picker" role="group" aria-label={`Role for ${player.name}`}>
                        {(["rebound", "hold", "retreat"] as AttackerAction[]).map(option => <button key={option} type="button" className={action === option ? "active" : ""} disabled={option === "rebound" && reboundCount >= 4 && action !== "rebound"} onClick={() => changeRole(player.id, option)}>{option === "rebound" ? "Rebound" : option === "hold" ? "Hold" : "Get back"}</button>)}
                      </div>
                    </div>;
                  })}
                </div>
                {busy && <span className="strategy-updating" role="status">Recalculating positions…</span>}
              </aside>
            </div>
            <section className={`metric-strip ${busy ? "is-refreshing" : ""}`}>
              <Metric label="Expected offensive rebound" value={`${Math.round(100 * (displayed.designer?.probabilities.offensiveRebound ?? displayed.conversion?.recommended ?? 0))}%`} />
              <Metric label="Time to rebound" value={`${displayed.metrics.availableTimeS.toFixed(2)} s`} accent="#66d1ff" />
              <Metric label="Attack the glass" value={`${displayed.metrics.crashers} / 5`} accent="#ff7a4b" />
              <Metric label="Transition balance" value={`${displayed.metrics.balance} / 5`} accent="#77d59a" />
              <Metric label="Actual rebound" value={displayed.shot.actualOffensiveRebound ? "OFF" : "DEF"} accent={displayed.shot.actualOffensiveRebound ? "#ff7a4b" : "#65aef2"} />
            </section>
            <section className="panel assignment-panel">
              <div className="section-heading"><div><span className="eyebrow">Why this plan</span><h2>Attacker assignments</h2></div><p>Every role states the spatial or transition reason behind it.</p></div>
              <div className="table-wrap"><table><thead><tr><th>Attacker</th><th>Role rationale</th><th>Primary defender</th><th>Travel</th><th>Open reach</th><th>Contact cost</th><th>Landing coverage</th></tr></thead><tbody>
                {displayed.assignments.map((row) => <tr key={row.player} className={row.role.includes("Carga") ? "active-row" : ""}><td><strong>{row.player}</strong>{row.shooter && <span className="tag">Shooter</span>}</td><td><strong className="assignment-role">{row.role}</strong><small className="assignment-reason">{row.reason}</small></td><td>{row.defender}</td><td>{row.distance_m.toFixed(1)} m</td><td>{row.max_reach_m.toFixed(1)} m</td><td>{row.contact_cost_m === null ? "—" : `${row.contact_cost_m.toFixed(1)} m`}</td><td>{row.zone_coverage === null ? "—" : `${Math.round(row.zone_coverage * 100)}%`}</td></tr>)}
              </tbody></table></div>
            </section>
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
            <section className="method-note"><span>{activeView === "designer" ? "Designed release" : "Selected event"}</span><strong>{displayed.shot.shooter} · Q{displayed.shot.period} {clock(displayed.shot.gameClock)} · {displayed.shot.distanceM.toFixed(1)} m</strong><p>{activeView === "designer" ? "The selected game is excluded from local estimates. Expected points combine shot value and modeled second-chance value." : "The selected shot is excluded from its own landing estimate. Recommendations are model-based counterfactuals, not causal claims."}</p></section>
          </>
        )}
      </main>
      <footer><span>Before the Bounce</span><span>SkillCorner Open Data · Liga Endesa ACB 2025/26</span></footer>
    </div>
  );
}
