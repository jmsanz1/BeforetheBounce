import type { AnalysisPayload, ShotCatalogItem } from "./types";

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

export function loadAnalysis(shotId: string, crashers: number, signal?: AbortSignal) {
  return request<AnalysisPayload>(`/api/analysis/${encodeURIComponent(shotId)}?crashers=${crashers}`, signal);
}
