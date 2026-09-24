import { useEffect, useMemo, useRef, useState } from "react";
import { loadAnalysis, loadCatalog } from "./api";
import CourtOverview from "./CourtOverview";
import ReboundCanvas from "./ReboundCanvas";
import type { AnalysisPayload, ShotCatalogItem, AttackerAction } from "./types";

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
  const [activeView, setActiveView] = useState<"real" | "simulations">("real");
  const [manual, setManual] = useState<{ shotId: string; roles: Record<number, AttackerAction> } | null>(null);
  const roles = manual?.shotId === shotId ? manual.roles : undefined;
  const [observed, setObserved] = useState<AnalysisPayload | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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
    if (!analysis || analysis.shot.id !== shotId) return;
    setManual(previous => {
      const current = previous?.shotId === shotId
        ? previous.roles
        : Object.fromEntries(analysis.attackers.map(player => [player.id, player.action]));
      const next = { ...current, [id]: action };
      return Object.values(next).filter(value => value === "rebound").length > 4
        ? previous
        : { shotId, roles: next };
    });
  };
  const gameNames = new Map(catalog.map(shot => [shot.gameId, `${shot.homeTeam} – ${shot.awayTeam}`]));
  const selected = catalog.find((shot) => shot.shotId === shotId);

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Before the Bounce home"><span className="brand-mark">B</span><span><b>Before the Bounce</b><small>Rebound decision lab</small></span></a>
        <div className="competition-badge"><span /> PySport Analytics Cup 2.0</div>
      </header>

      <main id="top">
        <section className="hero">
          <div><span className="eyebrow">From tracking to decision</span><h1>Own the space <em>before</em> the bounce.</h1><p>We estimate where a missed shot will land, identify which attackers can reach distinct rebound zones and model how the defence closes those routes.</p></div>
          {selected && <div className="hero-shot"><span>Selected play</span><strong>{selected.shooter}</strong><small>{gameNames.get(selected.gameId)} · {selected.region.replaceAll("_", " ")}</small></div>}
        </section>

        <section className="control-deck">
          <div className="control-group segmented"><span>Shot sample</span><div><button className={scope === "triples" ? "active" : ""} onClick={() => setScope("triples")}>Three-pointers</button><button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>All shots</button></div></div>
          <label className="control-group"><span>Game</span><select value={gameId ?? ""} onChange={(event) => { const id = Number(event.target.value); setGameId(id); setShotId(scoped.find((shot) => shot.gameId === id)?.shotId ?? ""); }}>{games.map((game) => <option key={game} value={game}>{gameNames.get(game)}</option>)}</select></label>
          <label className="control-group shot-select"><span>Missed shot</span><select value={shotId} onChange={(event) => setShotId(event.target.value)}>{gameShots.map((shot) => <option key={shot.shotId} value={shot.shotId}>{shot.label}</option>)}</select></label>
        </section>
        <nav className="view-switch segmented" aria-label="Analysis view"><div role="tablist"><button role="tab" aria-selected={activeView === "real"} className={activeView === "real" ? "active" : ""} onClick={() => setActiveView("real")}>Real play</button><button role="tab" aria-selected={activeView === "simulations"} className={activeView === "simulations" ? "active" : ""} onClick={() => setActiveView("simulations")}>Simulations</button></div></nav>

        {error && <div className="error-banner"><strong>Could not load the analysis.</strong><span>{error}</span></div>}
        {loading || (!analysis && refreshing) ? <Skeleton /> : analysis && (
          <>
            <div className="analysis-layout">
              <section className="analysis-content panel">
                {activeView === "real" ? <div className="comparison-grid" role="tabpanel" aria-label="Real play">
                  <ReboundCanvas key="actual" data={observed ?? analysis} mode="actual" />
                  <CourtOverview data={analysis} kind="recommended" pending={refreshing} />
                </div> : <div className={`simulation-view ${refreshing ? "is-refreshing" : ""}`} role="tabpanel" aria-label="Simulations">
                  <ReboundCanvas key="simulation" data={analysis} mode="simulation" compact />
                  {refreshing && <div className="simulation-update-overlay" role="status">Updating the simulated strategy…</div>}
                </div>}
              </section>
              <aside className={`role-strategy panel ${refreshing ? "is-refreshing" : ""}`} aria-busy={refreshing}>
                <div className="role-strategy-copy">
                  <div><span className="eyebrow">{roles ? "Custom strategy" : "Model recommendation"}</span><h2>Player roles</h2></div>
                  <p>{roles
                    ? "Every change recalculates the rebound zones as one coordinated plan. A lone rebounder is sent towards the highest-probability reachable zone."
                    : `${analysis.metrics.crashers} players attack separate high-probability zones; ${analysis.metrics.balance} ${analysis.metrics.balance === 1 ? "player protects" : "players protect"} the possession balance.`}</p>
                  {roles && <button type="button" className="reset-recommendation" onClick={() => setManual(null)}>Reset recommendation</button>}
                </div>
                <div className="role-roster">
                  {analysis.attackers.map((player, index) => {
                    const action = roles?.[player.id] ?? player.action;
                    const reboundCount = analysis.attackers.filter(item => (roles?.[item.id] ?? item.action) === "rebound").length;
                    return <div key={player.id} className="role-player">
                      <span className="role-player-name"><b style={{ background: player.colour }}>{index + 1}</b>{surname(player.name)}</span>
                      <div className="role-picker" role="group" aria-label={`Role for ${player.name}`}>
                        {(["rebound", "hold", "retreat"] as AttackerAction[]).map(option => <button key={option} type="button" className={action === option ? "active" : ""} disabled={option === "rebound" && reboundCount >= 4 && action !== "rebound"} onClick={() => changeRole(player.id, option)}>{option === "rebound" ? "Rebound" : option === "hold" ? "Hold" : "Get back"}</button>)}
                      </div>
                    </div>;
                  })}
                </div>
                {refreshing && <span className="strategy-updating" role="status">Recalculating positions…</span>}
              </aside>
            </div>
            <section className={`metric-strip ${refreshing ? "is-refreshing" : ""}`}>
              <Metric label="Similar shots" value={String(analysis.metrics.effectiveSamples)} />
              <Metric label="Time to rebound" value={`${analysis.metrics.availableTimeS.toFixed(2)} s`} accent="#66d1ff" />
              <Metric label="Attack the glass" value={`${analysis.metrics.crashers} / 5`} accent="#ff7a4b" />
              <Metric label="Transition balance" value={`${analysis.metrics.balance} / 5`} accent="#77d59a" />
              <Metric label="Actual rebound" value={analysis.shot.actualOffensiveRebound ? "OFF" : "DEF"} accent={analysis.shot.actualOffensiveRebound ? "#ff7a4b" : "#65aef2"} />
            </section>
            <section className="panel assignment-panel">
              <div className="section-heading"><div><span className="eyebrow">Route detail</span><h2>Attacker assignments</h2></div><p>The recommendation balances landing coverage, travel time and defensive friction.</p></div>
              <div className="table-wrap"><table><thead><tr><th>Attacker</th><th>Role</th><th>Primary defender</th><th>Travel</th><th>Open reach</th><th>Contact cost</th><th>Landing coverage</th></tr></thead><tbody>
                {analysis.assignments.map((row) => <tr key={row.player} className={row.role.includes("Carga") ? "active-row" : ""}><td><strong>{row.player}</strong>{row.shooter && <span className="tag">Shooter</span>}</td><td>{row.role}</td><td>{row.defender}</td><td>{row.distance_m.toFixed(1)} m</td><td>{row.max_reach_m.toFixed(1)} m</td><td>{row.contact_cost_m === null ? "—" : `${row.contact_cost_m.toFixed(1)} m`}</td><td>{row.zone_coverage === null ? "—" : `${Math.round(row.zone_coverage * 100)}%`}</td></tr>)}
              </tbody></table></div>
            </section>
            <section className="method-note"><span>Selected event</span><strong>{analysis.shot.shooter} · Q{analysis.shot.period} {clock(analysis.shot.gameClock)} · {analysis.shot.distanceM.toFixed(1)} m</strong><p>The selected shot is excluded from its own landing estimate. Recommendations are model-based counterfactuals, not causal claims.</p></section>
          </>
        )}
      </main>
      <footer><span>Before the Bounce</span><span>SkillCorner Open Data · Liga Endesa ACB 2025/26</span></footer>
    </div>
  );
}
