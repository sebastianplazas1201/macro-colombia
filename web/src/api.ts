import { useQuery } from "@tanstack/react-query";
import { STATIC, staticGet } from "./static";

export type Row = Record<string, any>;

export interface Provenance {
  indicator_id: string; indicator_name: string; release_id: string; source_id: string; source_name: string;
  url: string; marker: string | null; extracted_at: string; sha256: string; license: string;
}
export interface ViewResponse { name: string; description: string; rows: Row[]; provenance: Provenance[] }
export interface Kpi {
  key: string; label: string; unit: string; value: number; period: string; release_id: string; source_id: string;
  good: "up" | "down" | "neutral" | null; change?: number; change_unit?: string;
}
export interface KpiResponse {
  items: Kpi[]; region: { year: number; rank_gdp: number; share_sa_gdp: number; gdp_usd_bn: number } | null;
  inflation_target: { center: number; low: number; high: number }; published_at: string;
}
export interface Freshness {
  source_id: string; source_name: string; license: string; status: "al_dia" | "atrasado" | "sin_datos";
  probe_kind: string; poll_minutes: number; sla_hours: number; last_successful_check: string | null;
  last_release_at: string | null; releases: number;
}
export interface Meta { publication: { published_at?: string; dagster_run_id?: string; releases?: Record<string, any> }; sources: Freshness[] }
export interface Lineage {
  indicator: Row | null; country_iso3: string; period: string; revisions: number;
  versions: Row[]; quality_checks: Row[]; pipeline: { step: string; detail: string | null }[];
}

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function getJSON<T>(path: string): Promise<T> {
  if (STATIC) return staticGet(path) as Promise<T>;
  const r = await fetch(path);
  if (!r.ok) {
    let detail = r.statusText;
    try { detail = (await r.json()).detail ?? detail; } catch { /* sin cuerpo */ }
    throw new ApiError(r.status, detail);
  }
  return r.json();
}

const qs = (p: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString();
  return s ? `?${s}` : "";
};

export const useView = (name: string, p: { countries?: string; start?: string; end?: string } = {}) =>
  useQuery({ queryKey: ["view", name, p], queryFn: () => getJSON<ViewResponse>(`/api/views/${name}${qs(p)}`) });
export const useKpis = () => useQuery({ queryKey: ["kpis"], queryFn: () => getJSON<KpiResponse>("/api/kpis") });
export const useMeta = () => useQuery({ queryKey: ["meta"], queryFn: () => getJSON<Meta>("/api/meta") });
export const useReleases = (limit = 50) =>
  useQuery({ queryKey: ["releases", limit], queryFn: () => getJSON<Row[]>(`/api/releases?limit=${limit}`) });
export const useIndicators = () => useQuery({ queryKey: ["indicators"], queryFn: () => getJSON<Row[]>("/api/indicators") });
export const useLineage = (q: { indicator: string; country: string; period: string } | null) =>
  useQuery({
    queryKey: ["lineage", q], enabled: !!q, retry: false,
    queryFn: () => getJSON<Lineage>(`/api/lineage${qs(q!)}`),
  });

// ---------- formato (es-CO) ----------
const nf = (d: number) => new Intl.NumberFormat("es-CO", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmt = (v: number | null | undefined, d = 1) => (v == null || Number.isNaN(v) ? "—" : nf(d).format(v));
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const fmtMonth = (iso: string) => { const [y, m] = iso.slice(0, 7).split("-"); return `${MONTHS[+m - 1]}-${y}`; };
export const fmtQuarter = (iso: string) => { const [y, m] = iso.slice(0, 7).split("-"); return `T${Math.floor((+m - 1) / 3) + 1}-${y}`; };
export const fmtDateTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" }) : "—";
export const ago = (iso?: string | null) => {
  if (!iso) return "—";
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  if (h < 1) return `hace ${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `hace ${Math.round(h)} h`;
  return `hace ${Math.round(h / 24)} días`;
};
