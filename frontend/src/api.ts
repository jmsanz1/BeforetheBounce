import type { AnalysisPayload, ShotCatalogItem, AttackerAction } from "./types";

async function request<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? `Error ${response.status}`);
  }
  return response.json() as Promise<T>;
}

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
  return request<AnalysisPayload>(`/api/analysis/${encodeURIComponent(shotId)}?${params}`, signal);
}
