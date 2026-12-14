import type { AnalysisPayload, Point, ShotMapPayload, ShotMapRole, InsightsReport, ReleaseAdvice, ShotCatalogItem, AttackerAction, StrategyProfile, ValidationReport } from "./types";

async function request<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? `Error ${response.status}`);
  }
  return response.json() as Promise<T>;
}

// Every attacker is drawn in one attack color, so the court reads as two teams, not five players.
export const ATTACK_COLOR = "#ff7847";
const oneAttackColor = (payload: AnalysisPayload): AnalysisPayload => ({ ...payload, attackers: payload.attackers.map((player) => ({ ...player, colour: ATTACK_COLOR })) });

export async function loadCatalog(signal?: AbortSignal): Promise<ShotCatalogItem[]> {
  const body = await request<{ shots: ShotCatalogItem[] }>("/api/catalog", signal);
  return body.shots;
}

export function loadAnalysis(shotId: string, crashers: number, signal?: AbortSignal, roles?: Record<number, AttackerAction>) {
  const params = new URLSearchParams({crashers: String(crashers)});
  if (roles) {
    params.set("rebounders", Object.entries(roles).filter(([,action]) => action === "rebound").map(([id]) => id).sort().join(","));
    params.set("retreat", Object.entries(roles).filter(([,action]) => action === "retreat").map(([id]) => id).sort().join(","));
  }
  return request<AnalysisPayload>(`/api/analysis/${encodeURIComponent(shotId)}?${params}`, signal).then(oneAttackColor);
}

export function loadReleaseAdvice(shotId: string, signal?: AbortSignal, roles?: Record<number, AttackerAction>) {
  const params = new URLSearchParams();
  if (roles) {
    params.set("rebounders", Object.entries(roles).filter(([,action]) => action === "rebound").map(([id]) => id).sort().join(","));
    params.set("retreat", Object.entries(roles).filter(([,action]) => action === "retreat").map(([id]) => id).sort().join(","));
  }
  const query = params.toString();
  return request<ReleaseAdvice>(`/api/release-advice/${encodeURIComponent(shotId)}${query ? `?${query}` : ""}`, signal);
}

export function loadValidation(signal?: AbortSignal) {
  return request<ValidationReport>("/api/validation", signal);
}

export function loadInsights(signal?: AbortSignal) {
  return request<InsightsReport>("/api/insights", signal);
}

export function loadDesigner(
  shotId: string,
  point: [number, number],
  crashers: number,
  signal?: AbortSignal,
  roles?: Record<number, AttackerAction>,
  positions?: Record<number, [number, number]>,
  profile?: StrategyProfile,
) {
  const params = new URLSearchParams({
    x: point[0].toFixed(3),
    y: point[1].toFixed(3),
    crashers: String(crashers),
  });
  if (roles) {
    params.set("rebounders", Object.entries(roles).filter(([, action]) => action === "rebound").map(([id]) => id).sort().join(","));
    params.set("retreat", Object.entries(roles).filter(([, action]) => action === "retreat").map(([id]) => id).sort().join(","));
  }
  if (positions && Object.keys(positions).length) {
    params.set("positions", Object.entries(positions)
      .sort(([first], [second]) => Number(first) - Number(second))
      .map(([id, position]) => `${id}:${position[0].toFixed(3)}:${position[1].toFixed(3)}`)
      .join(";"));
  }
  if (profile) params.set("profile", profile);
  return request<AnalysisPayload>(`/api/designer/${encodeURIComponent(shotId)}?${params}`, signal).then(oneAttackColor);
}

export function loadShotMap(shot: Point, setup: { teammates: Point[]; defenders: Point[] } | null, rebounders: number | null, signal?: AbortSignal, roles?: ShotMapRole[] | null) {
  const params = new URLSearchParams({ x: shot[0].toFixed(2), y: shot[1].toFixed(2) });
  const pack = (points: Point[]) => points.map(([x, y]) => `${x.toFixed(2)}:${y.toFixed(2)}`).join(";");
  if (setup) { params.set("teammates", pack(setup.teammates)); params.set("defenders", pack(setup.defenders)); }
  if (rebounders !== null) params.set("rebounders", String(rebounders));
  if (roles) params.set("roles", roles.join(","));
  return request<ShotMapPayload>(`/api/shot-map?${params}`, signal);
}
