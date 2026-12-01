import { useQueries, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { getJSON, Row } from "../api";

// ---------- estado global del panel en la URL (se puede compartir el enlace tal cual) ----------
export const ALL_COUNTRIES: [string, string][] = [
  ["COL", "Colombia"], ["BRA", "Brasil"], ["CHL", "Chile"], ["PER", "Perú"], ["MEX", "México"], ["ARG", "Argentina"],
  ["ECU", "Ecuador"], ["URY", "Uruguay"], ["PRY", "Paraguay"], ["BOL", "Bolivia"], ["VEN", "Venezuela"],
  ["GUY", "Guyana"], ["SUR", "Surinam"], ["LCN", "Am. Latina (BM)"],
];
export const COUNTRY_NAME = Object.fromEntries(ALL_COUNTRIES);
export const RANGES: [string, string][] = [["1", "1A"], ["3", "3A"], ["5", "5A"], ["10", "10A"], ["max", "Máx"]];

export function usePanelState() {
  const [sp, setSp] = useSearchParams();
  const countries = (sp.get("c") ?? "COL,BRA,CHL,PER,MEX").split(",").filter(Boolean);
  const range = sp.get("r") ?? "10";
  const set = useCallback((patch: Record<string, string | null>) => {
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      Object.entries(patch).forEach(([k, v]) => (v == null ? n.delete(k) : n.set(k, v)));
      return n;
    }, { replace: true });
  }, [setSp]);
  const toggleCountry = (c: string) => {
    if (c === "COL") return; // Colombia siempre está
    const next = countries.includes(c) ? countries.filter((x) => x !== c) : [...countries, c];
    set({ c: next.join(",") });
  };
  return { sp, set, countries, range, toggleCountry };
}

export const rangeStart = (range: string, freq = "M") => {
  if (range === "max") return undefined;
  void freq;
  const y = new Date().getFullYear() - Number(range);
  return `${y}-${String(new Date().getMonth() + 1).padStart(2, "0")}-01`;
};

// ---------- series ----------
export interface Pt { t: string; v: number; rel?: string }
export type Tf = "level" | "yoy" | "base100";

const seriesQuery = (indicator: string, countries?: string[]) => ({
  queryKey: ["series", indicator, countries?.join(",") ?? "*"],
  queryFn: () => getJSON<Row[]>(`/api/series?indicator=${indicator}${countries ? `&countries=${countries.join(",")}` : ""}&limit=20000`)
    .catch(() => [] as Row[]),
  staleTime: 5 * 60_000,
});
export const useSeries = (indicator: string | undefined, countries?: string[]) =>
  useQuery({ ...seriesQuery(indicator ?? "", countries), enabled: !!indicator });
export const useManySeries = (indicators: string[], countries?: string[]) =>
  useQueries({ queries: indicators.map((i) => seriesQuery(i, countries)) });

/** Agrupa por país, ordena y (si es diaria) promedia por mes. */
export function byCountry(rows: Row[] | undefined, freq?: string): Record<string, Pt[]> {
  const out: Record<string, Pt[]> = {};
  for (const r of rows ?? []) {
    if (r.value == null) continue;
    (out[r.country_iso3] ??= []).push({ t: r.period, v: r.value, rel: r.release_id });
  }
  for (const k of Object.keys(out)) {
    out[k].sort((a, b) => a.t.localeCompare(b.t));
    if (freq === "D") out[k] = monthly(out[k]);
  }
  return out;
}
export function monthly(p: Pt[]): Pt[] {
  const m = new Map<string, { s: number; n: number; rel?: string }>();
  p.forEach((x) => { const k = x.t.slice(0, 7) + "-01"; const c = m.get(k) ?? { s: 0, n: 0 }; c.s += x.v; c.n++; c.rel = x.rel; m.set(k, c); });
  return [...m.entries()].map(([t, c]) => ({ t, v: c.s / c.n, rel: c.rel }));
}
export function transform(p: Pt[], tf: Tf, freq: string): Pt[] {
  if (tf === "level" || !p.length) return p;
  if (tf === "base100") { const b = p[0].v; return b ? p.map((x) => ({ ...x, v: (x.v / b) * 100 })) : p; }
  // var. anual: mismo período un año antes (mensual, trimestral o anual: siempre 12 meses atrás)
  const idx = new Map(p.map((x) => [x.t, x.v]));
  void freq;
  return p.flatMap((x) => {
    const prev = idx.get(shiftMonths(x.t, -12));
    return prev ? [{ ...x, v: (x.v / prev - 1) * 100 }] : [];
  });
}
export function shiftMonths(iso: string, n: number) {
  const [y, m] = iso.slice(0, 7).split("-").map(Number);
  const k = y * 12 + (m - 1) + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-01`;
}
export const clip = (p: Pt[], start?: string) => (start ? p.filter((x) => x.t >= start) : p);

// ---------- lista de vigilancia: qué mira un analista de Colombia cada mañana ----------
export interface Watch {
  key: string; label: string; ind: string; freq: string; tf: Tf; unit: string; dec: number;
  good?: "up" | "down"; topic: string; band?: [number, number]; scale?: number; note?: string;
}
export const WATCH: Watch[] = [
  { key: "cpi", label: "Inflación anual", ind: "CPI_YOY", freq: "M", tf: "level", unit: "%", dec: 2, good: "down", topic: "Precios", band: [2, 4] },
  { key: "rate", label: "Tasa de política BanRep", ind: "POLICY_RATE", freq: "M", tf: "level", unit: "%", dec: 2, topic: "Monetaria" },
  { key: "trm", label: "TRM (COP por USD)", ind: "TRM", freq: "D", tf: "level", unit: "$", dec: 0, topic: "Cambiaria", note: "promedio mensual en el gráfico" },
  { key: "gdp", label: "PIB real, var. anual", ind: "QDEM_B1GQ_REAL", freq: "Q", tf: "yoy", unit: "%", dec: 1, good: "up", topic: "Actividad" },
  { key: "hh", label: "Consumo de hogares, var. anual", ind: "QDEM_P3HH_REAL", freq: "Q", tf: "yoy", unit: "%", dec: 1, good: "up", topic: "Actividad" },
  { key: "inv", label: "Inversión fija, var. anual", ind: "QDEM_P51G_REAL", freq: "Q", tf: "yoy", unit: "%", dec: 1, good: "up", topic: "Actividad" },
  { key: "cci", label: "Confianza del consumidor", ind: "CCI", freq: "M", tf: "level", unit: "pts", dec: 1, good: "up", topic: "Expectativas" },
  { key: "bci", label: "Confianza empresarial", ind: "BCI", freq: "M", tf: "level", unit: "pts", dec: 1, good: "up", topic: "Expectativas" },
  { key: "unemp", label: "Desempleo", ind: "UNEMP", freq: "A", tf: "level", unit: "%", dec: 1, good: "down", topic: "Empleo" },
  { key: "fdi", label: "IED neta (entradas)", ind: "FDI_USD", freq: "A", tf: "level", unit: "mil mm USD", dec: 1, scale: 1e-9, good: "up", topic: "Externo" },
];

export interface WatchStat {
  w: Watch; pts: Pt[]; last?: Pt; prev?: Pt; delta?: number; min?: number; max?: number; pct?: number; loading: boolean;
}
/** Calcula último valor, cambio, rango histórico y percentil de cada indicador vigilado (Colombia). */
export function useWatchStats(): WatchStat[] {
  const qs = useManySeries(WATCH.map((w) => w.ind), ["COL"]);
  return useMemo(() => WATCH.map((w, i) => {
    const rows = qs[i].data;
    let pts = byCountry(rows, w.freq).COL ?? [];
    pts = transform(pts, w.tf, w.freq === "D" ? "M" : w.freq).map((p) => ({ ...p, v: p.v * (w.scale ?? 1) }));
    // para la TRM el "último" es el dato diario, no el promedio del mes
    let last = pts.at(-1), prev = pts.at(-2);
    if (w.freq === "D" && rows && rows.length > 1) {
      const d = [...rows].sort((a, b) => a.period.localeCompare(b.period));
      const [p2, p1] = d.slice(-2);
      last = { t: p1.period, v: p1.value, rel: p1.release_id };
      prev = { t: p2.period, v: p2.value }; // cambio frente al día hábil anterior
    }
    const vals = pts.map((p) => p.v);
    const min = vals.length ? Math.min(...vals) : undefined, max = vals.length ? Math.max(...vals) : undefined;
    const pct = last && vals.length ? (vals.filter((v) => v <= last!.v).length / vals.length) * 100 : undefined;
    return { w, pts, last, prev, delta: last && prev ? last.v - prev.v : undefined, min, max, pct, loading: qs[i].isLoading };
  }), [qs.map((q) => q.dataUpdatedAt).join()]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------- señales: reglas simples y explicables, calculadas sobre los mismos datos ----------
export interface Signal { level: "alta" | "media" | "info"; title: string; detail: string; when: string; key: string }
export function signals(stats: WatchStat[]): Signal[] {
  const out: Signal[] = [];
  const s = Object.fromEntries(stats.map((x) => [x.w.key, x]));
  const cpi = s.cpi?.pts ?? [];
  if (cpi.length) {
    let n = 0;
    for (let i = cpi.length - 1; i >= 0 && (cpi[i].v > 4 || cpi[i].v < 2); i--) n++;
    const last = cpi.at(-1)!;
    if (n > 0) out.push({ level: n >= 6 ? "alta" : "media", key: "cpi", when: last.t,
      title: `Inflación fuera del rango meta hace ${n} ${n === 1 ? "mes" : "meses"}`,
      detail: `${fmtN(last.v, 2)} % frente al rango 2-4 %. ${s.cpi.delta != null ? (s.cpi.delta > 0 ? "Subió" : "Bajó") + ` ${fmtN(Math.abs(s.cpi.delta), 2)} pp en el último mes.` : ""}` });
    else out.push({ level: "info", key: "cpi", when: last.t, title: "Inflación dentro del rango meta", detail: `${fmtN(last.v, 2)} %` });
  }
  const rate = s.rate?.pts ?? [];
  const lastMove = [...rate].reverse().findIndex((p, i, a) => i + 1 < a.length && p.v !== a[i + 1].v);
  if (lastMove >= 0) {
    const i = rate.length - 1 - lastMove, d = rate[i].v - rate[i - 1].v;
    out.push({ level: lastMove <= 1 ? "alta" : "info", key: "rate", when: rate[i].t,
      title: `BanRep ${d > 0 ? "subió" : "bajó"} la tasa ${fmtN(Math.abs(d) * 100, 0)} pb`,
      detail: `De ${fmtN(rate[i - 1].v, 2)} % a ${fmtN(rate[i].v, 2)} %${lastMove === 0 ? " en el último dato." : `; sin cambios en los ${lastMove} meses siguientes.`}` });
  }
  if (s.rate?.last && s.cpi?.last) {
    const real = s.rate.last.v - s.cpi.last.v;
    out.push({ level: real > 4 ? "media" : "info", key: "rate", when: s.cpi.last.t,
      title: `Tasa real ex post de ${fmtN(real, 1)} %`, detail: real > 4 ? "Política claramente contractiva." : real < 0 ? "Tasa real negativa: política expansiva." : "Política moderadamente restrictiva." });
  }
  const trm = s.trm?.pts ?? [];
  if (trm.length > 12) {
    const y = (trm.at(-1)!.v / trm.at(-13)!.v - 1) * 100;
    if (Math.abs(y) > 8) out.push({ level: "media", key: "trm", when: trm.at(-1)!.t,
      title: `El peso se ${y < 0 ? "apreció" : "depreció"} ${fmtN(Math.abs(y), 1)} % en un año`, detail: `TRM promedio del mes: $${fmtN(trm.at(-1)!.v, 0)}.` });
  }
  const gdp = s.gdp?.pts ?? [];
  if (gdp.length > 8) {
    const last = gdp.at(-1)!, worse = gdp.slice(0, -1).reverse().findIndex((p) => p.v <= last.v);
    if (worse === -1 || worse >= 4) out.push({ level: last.v < 1 ? "alta" : "media", key: "gdp", when: last.t,
      title: `Crecimiento más bajo en ${worse === -1 ? "toda la serie" : `${worse + 1} trimestres`}`, detail: `El PIB real creció ${fmtN(last.v, 1)} % anual.` });
  }
  const cci = s.cci?.pts ?? [];
  if (cci.length > 2) {
    const a = cci.at(-2)!.v, b = cci.at(-1)!.v;
    if ((a < 100) !== (b < 100)) out.push({ level: "media", key: "cci", when: cci.at(-1)!.t,
      title: `La confianza del consumidor cruzó ${b >= 100 ? "por encima" : "por debajo"} de 100`, detail: `${fmtN(a, 1)} → ${fmtN(b, 1)} puntos.` });
  }
  const rank = { alta: 0, media: 1, info: 2 };
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}
const fmtN = (v: number, d: number) => new Intl.NumberFormat("es-CO", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);

export function periodLabel(t: string, freq: string) {
  const [y, m] = t.slice(0, 7).split("-").map(Number);
  if (freq === "A") return String(y);
  if (freq === "Q") return `T${Math.floor((m - 1) / 3) + 1}-${y}`;
  if (freq === "D") return new Date(t + "T12:00:00").toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" });
  return `${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][m - 1]}-${y}`;
}

export function downloadCSV(name: string, header: string[], rows: (string | number | null)[][]) {
  const esc = (x: unknown) => (x == null ? "" : /[",;\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x));
  const blob = new Blob(["﻿" + [header, ...rows].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${name}.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
