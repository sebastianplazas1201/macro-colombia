import { useMemo, useState } from "react";
import { ago, fmt, fmtDateTime, fmtMonth, fmtQuarter, Kpi, Row, useIndicators, useKpis, useMeta, useReleases, useView } from "./api";
import { ChartCard } from "./components/ChartCard";
import { useDrawer } from "./components/Drawers";
import { FreshBadge, KpiCard, Loading, PageHead, Segmented } from "./components/Widgets";
import { countryColor, palette } from "./theme/echarts";

// ---------------- utilidades de series ----------------
const PEERS = ["COL", "BRA", "CHL", "PER", "MEX"];
const SA = ["COL", "ARG", "BOL", "BRA", "CHL", "ECU", "GUY", "PRY", "PER", "SUR", "URY", "VEN"];
const uniq = <T,>(a: T[]) => [...new Set(a)];
const byCountry = (rows: Row[]) => rows.reduce<Record<string, Row[]>>((acc, r) => ((acc[r.country_iso3] ??= []).push(r), acc), {});
const names = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.country_iso3, r.country_name]));
const pct = (d = 1) => (v: number) => `${fmt(v, d)} %`;

function lineOption(periods: string[], series: { name: string; data: (number | null)[]; color: string; width?: number; dashed?: boolean; area?: boolean }[],
  opts: { yFmt?: (v: number) => string; xFmt?: (s: string) => string; band?: [number, number]; baseline?: number } = {}) {
  const p = palette();
  const xFmt = opts.xFmt ?? fmtMonth;
  return {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "—" : (opts.yFmt ?? ((x: number) => fmt(x, 2)))(v)) },
    xAxis: { type: "category", data: periods, boundaryGap: false, axisLabel: { color: p.muted, formatter: xFmt, hideOverlap: true } },
    yAxis: { type: "value", scale: true, axisLabel: { color: p.muted, formatter: opts.yFmt } },
    series: series.map((s, i) => ({
      type: "line", name: s.name, data: s.data, showSymbol: false, symbolSize: 6, connectNulls: true,
      lineStyle: { width: s.width ?? 2, type: s.dashed ? "dashed" : "solid", color: s.color }, itemStyle: { color: s.color },
      emphasis: { focus: "series" }, z: s.color === p.brand ? 5 : 2,
      ...(i === 0 && opts.band ? { markArea: { silent: true, itemStyle: { color: p.brandSoft }, data: [[{ yAxis: opts.band[0], name: "Meta" }, { yAxis: opts.band[1] }]], label: { color: p.muted, position: "insideTopLeft", fontSize: 11 } } } : {}),
      ...(i === 0 && opts.baseline != null ? { markLine: { silent: true, symbol: "none", data: [{ yAxis: opts.baseline }], lineStyle: { color: p.grey, type: "dashed" }, label: { color: p.muted } } } : {}),
    })),
  };
}

function barOption(cats: string[], values: (number | null)[], colors: string[], opts: { yFmt?: (v: number) => string; horizontal?: boolean } = {}) {
  const p = palette();
  const cat = { type: "category", data: cats, axisLabel: { color: p.muted, interval: 0, fontSize: 11 } };
  const val = { type: "value", axisLabel: { color: p.muted, formatter: opts.yFmt } };
  return {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => (opts.yFmt ?? ((x: number) => fmt(x, 1)))(v) },
    grid: { top: 12 },
    xAxis: opts.horizontal ? val : { ...cat, axisLabel: { ...cat.axisLabel, rotate: cats.length > 8 ? 35 : 0 } },
    yAxis: opts.horizontal ? { ...cat, inverse: true } : val,
    series: [{
      type: "bar", data: values.map((v, i) => ({ value: v, itemStyle: { color: colors[i], borderRadius: opts.horizontal ? [0, 2, 2, 0] : [2, 2, 0, 0] } })),
      barMaxWidth: 28, label: { show: cats.length <= 14, position: opts.horizontal ? "right" : "top", color: p.muted, fontSize: 11, formatter: (x: any) => fmt(x.value, 1) },
    }],
  };
}

/** Barras de un corte transversal (un año o un mes) con Colombia en naranja. */
function rankBars(rows: Row[], key: string, opts: { yFmt?: (v: number) => string } = {}) {
  const r = rows.filter((x) => x[key] != null).sort((a, b) => b[key] - a[key]);
  const p = palette();
  return barOption(r.map((x) => x.country_name), r.map((x) => x[key]), r.map((x) => (x.country_iso3 === "COL" ? p.brand : p.grey)), opts);
}

const lastWith = (rows: Row[], key: string, tcol = "year", iso = "COL") =>
  rows.filter((r) => r.country_iso3 === iso && r[key] != null).map((r) => r[tcol]).sort().at(-1);

// ---------------- Resumen ----------------
const KPI_LINEAGE: Record<string, (k: Kpi) => { indicator: string; period: string }> = {
  gdp_growth: (k) => ({ indicator: "QDEM_B1GQ_REAL", period: k.period }),
  cpi: (k) => ({ indicator: "CPI_YOY", period: k.period }),
  policy_rate: (k) => ({ indicator: "POLICY_RATE", period: k.period }),
  real_rate: (k) => ({ indicator: "POLICY_RATE", period: k.period }),
  trm: (k) => ({ indicator: "TRM", period: k.period }),
  fdi: (k) => ({ indicator: "FDI_USD", period: k.period }),
  cci: (k) => ({ indicator: "CCI", period: k.period }),
};

export function Resumen() {
  const kpis = useKpis();
  const mon = useView("monetary", { countries: "COL", start: "2018-01-01" });
  const rel = useReleases(8);
  const { open } = useDrawer();
  const p = palette();
  return (
    <>
      <PageHead title="Colombia frente a la región," accent="hoy">
        Indicadores clave con su última publicación oficial. Cada cifra muestra su fuente, cuándo se extrajo y su historial de
        revisiones. Los datos se actualizan solos cuando la fuente publica.
      </PageHead>
      <Loading q={kpis}>{() => (
        <>
          <div className="kpis">
            {kpis.data!.items.map((k) => (
              <KpiCard key={k.key} k={k} onSource={() => open({ kind: "lineage", q: { country: "COL", ...KPI_LINEAGE[k.key](k) } })} />
            ))}
          </div>
          {kpis.data!.region && (
            <div className="card" style={{ marginBottom: 18, borderLeft: `4px solid ${p.brand}` }}>
              <strong>Posición regional {kpis.data!.region.year}:</strong> Colombia es la economía n.º {kpis.data!.region.rank_gdp} de
              Suramérica por tamaño, con un PIB de {fmt(kpis.data!.region.gdp_usd_bn, 0)} mil millones de USD
              ({fmt(kpis.data!.region.share_sa_gdp, 1)} % del total regional). Meta de inflación del Banco de la República:
              {" "}{fmt(kpis.data!.inflation_target.center, 0)} % ± 1 pp.
            </div>
          )}
        </>
      )}</Loading>
      <div className="grid g2">
        <Loading q={mon}>{() => {
          const r = mon.data!.rows;
          return (
            <ChartCard title="Inflación vs. tasa de política" sub="Colombia, % anual · banda = meta 2-4 %" provenance={mon.data!.provenance}
              option={lineOption(r.map((x) => x.period), [
                { name: "Inflación anual", data: r.map((x) => x.cpi_yoy), color: p.brand, width: 3 },
                { name: "Tasa BanRep", data: r.map((x) => x.policy_rate), color: p.ink },
              ], { yFmt: pct(1), band: [2, 4] })}
              lineage={(s, x) => ({ indicator: s === "Tasa BanRep" ? "POLICY_RATE" : "CPI_YOY", country: "COL", period: x })} />
          );
        }}</Loading>
        <Loading q={rel}>{() => (
          <ChartCard title="Últimas publicaciones detectadas" sub="Cada fila es una release con su archivo crudo y huella">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Dataset</th><th>Extraído</th><th className="r">Nuevas</th><th className="r">Revisadas</th></tr></thead>
                <tbody>{rel.data!.map((r) => (
                  <tr key={r.release_id}><td>{r.dataset_title}</td><td className="small">{ago(r.extracted_at)}</td>
                    <td className="r num">{fmt(r.rows_new, 0)}</td><td className="r num">{fmt(r.rows_revised, 0)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </ChartCard>
        )}</Loading>
      </div>
    </>
  );
}

// ---------------- Colombia vs Región ----------------
export function Region() {
  const q = useView("gdp_region");
  const p = palette();
  return (
    <>
      <PageHead title="Colombia vs." accent="Suramérica">Tamaño, crecimiento y nivel de ingreso frente a los países de la región (Banco Mundial, anual).</PageHead>
      <Loading q={q}>{() => {
        const rows = q.data!.rows.filter((r) => SA.includes(r.country_iso3));
        const y = lastWith(rows, "gdp_usd")!;
        const yp = lastWith(rows, "gdp_pc_ppp")!;
        const col = rows.filter((r) => r.country_iso3 === "COL");
        const cut = rows.filter((r) => r.year === y).map((r) => ({ ...r, gdp_bn: r.gdp_usd / 1e9 }));
        return (
          <div className="grid g2">
            <ChartCard title={`PIB nominal ${y}`} sub="Miles de millones de USD corrientes" provenance={q.data!.provenance}
              option={rankBars(cut, "gdp_bn", { yFmt: (v) => fmt(v, 0) })} />
            <ChartCard title="Crecimiento del PIB real" sub="% anual · Colombia vs. promedio simple de Suramérica" provenance={q.data!.provenance}
              option={lineOption(col.map((r) => String(r.year)), [
                { name: "Colombia", data: col.map((r) => r.gdp_growth), color: p.brand, width: 3 },
                { name: "Promedio Suramérica", data: col.map((r) => r.sa_avg_growth), color: p.grey, dashed: true },
              ], { yFmt: pct(1), xFmt: (s) => s, baseline: 0 })}
              lineage={(s, x) => (s === "Colombia" ? { indicator: "GDP_GROWTH", country: "COL", period: `${x}-01-01` } : null)} />
            <ChartCard title={`PIB per cápita PPA ${yp}`} sub="USD internacionales" provenance={q.data!.provenance}
              option={rankBars(rows.filter((r) => r.year === yp), "gdp_pc_ppp", { yFmt: (v) => fmt(v, 0) })} />
            <ChartCard title="Participación de Colombia en el PIB regional" sub="% del PIB de Suramérica y posición (ranking)" provenance={q.data!.provenance}
              option={{
                ...lineOption(col.map((r) => String(r.year)), [{ name: "Participación", data: col.map((r) => r.share_sa_gdp), color: p.brand, width: 3, area: true }], { yFmt: pct(1), xFmt: (s) => s }),
                tooltip: { trigger: "axis", formatter: (ps: any[]) => { const r = col[ps[0].dataIndex]; return `${r.year}<br/>Participación: ${fmt(r.share_sa_gdp, 1)} %<br/>Ranking PIB: n.º ${r.rank_gdp}`; } },
              }} />
          </div>
        );
      }}</Loading>
    </>
  );
}

// ---------------- Política monetaria e IPC ----------------
export function Monetaria() {
  const q = useView("monetary", { start: "2015-01-01" });
  const [range, setRange] = useState<"5" | "10">("5");
  const p = palette();
  return (
    <>
      <PageHead title="Política monetaria e" accent="inflación">
        Tasa de intervención del Banco de la República frente a la inflación anual, la meta de 3 % ± 1 pp y los pares regionales (BIS, mensual).
      </PageHead>
      <Loading q={q}>{() => {
        const all = q.data!.rows;
        const from = `${new Date().getFullYear() - +range}-01-01`;
        const rows = all.filter((r) => r.period >= from);
        const by = byCountry(rows);
        const nm = names(all);
        const col = by.COL ?? [];
        const periods = uniq(rows.map((r) => r.period)).sort();
        const series = (key: string, isos: string[]) => isos.filter((c) => by[c]).map((c) => {
          const m = Object.fromEntries(by[c].map((r) => [r.period, r[key]]));
          return { name: nm[c], data: periods.map((d) => m[d] ?? null), color: countryColor(c), width: c === "COL" ? 3 : 1.5 };
        });
        const lastM = lastWith(all, "cpi_yoy", "period")!;
        const iso = Object.fromEntries(Object.entries(nm).map(([k, v]) => [v, k]));
        const toLineage = (ind: string) => (s: string, x: string) => (iso[s] ? { indicator: ind, country: iso[s], period: x } : null);
        return (
          <>
            <div style={{ marginBottom: 12 }}><Segmented value={range} onChange={setRange} options={[["5", "5 años"], ["10", "10 años"]]} /></div>
            <div className="grid g2">
              <ChartCard title="Colombia: tasa de política, inflación y tasa real" sub="% · banda naranja = rango meta 2-4 %" provenance={q.data!.provenance} tall
                option={lineOption(col.map((r) => r.period), [
                  { name: "Inflación anual", data: col.map((r) => r.cpi_yoy), color: p.brand, width: 3 },
                  { name: "Tasa BanRep", data: col.map((r) => r.policy_rate), color: p.ink, width: 2 },
                  { name: "Tasa real ex-post", data: col.map((r) => r.real_rate_expost), color: p.grey, dashed: true },
                ], { yFmt: pct(1), band: [2, 4] })}
                lineage={(s, x) => (s === "Tasa real ex-post" ? null : { indicator: s === "Tasa BanRep" ? "POLICY_RATE" : "CPI_YOY", country: "COL", period: x })} />
              <ChartCard title={`Inflación anual por país, ${fmtMonth(lastM)}`} sub="% · último dato disponible de cada país en ese mes" provenance={q.data!.provenance} tall
                option={rankBars(all.filter((r) => r.period === lastM), "cpi_yoy", { yFmt: pct(1) })} />
              <ChartCard title="Inflación anual: Colombia y pares" sub="%" provenance={q.data!.provenance}
                option={lineOption(periods, series("cpi_yoy", PEERS), { yFmt: pct(1) })} lineage={toLineage("CPI_YOY")} />
              <ChartCard title="Tasas de política: Colombia y pares" sub="%" provenance={q.data!.provenance}
                option={lineOption(periods, series("policy_rate", PEERS), { yFmt: pct(2) })} lineage={toLineage("POLICY_RATE")} />
            </div>
          </>
        );
      }}</Loading>
    </>
  );
}

// ---------------- Sector externo ----------------
export function Externo() {
  const fdi = useView("fdi");
  const fx = useView("fx", { countries: PEERS.join(","), start: "2020-01-01" });
  const trm = useView("trm_monthly", { start: "2015-01-01" });
  const p = palette();
  return (
    <>
      <PageHead title="Sector" accent="externo">Inversión extranjera directa (Banco Mundial), tasas de cambio frente al dólar (BIS) y la TRM oficial (Superfinanciera vía datos.gov.co).</PageHead>
      <div className="grid g2">
        <Loading q={fdi}>{() => {
          const col = fdi.data!.rows.filter((r) => r.country_iso3 === "COL" && r.fdi_usd != null);
          const y = lastWith(fdi.data!.rows, "fdi_gdp")!;
          return (
            <>
              <ChartCard title="IED neta en Colombia" sub="Entradas netas, miles de millones de USD" provenance={fdi.data!.provenance}
                option={barOption(col.map((r) => String(r.year)), col.map((r) => r.fdi_usd / 1e9), col.map(() => p.brand), { yFmt: (v) => fmt(v, 1) })} />
              <ChartCard title={`IED como % del PIB, ${y}`} sub="Suramérica" provenance={fdi.data!.provenance}
                option={rankBars(fdi.data!.rows.filter((r) => r.year === y && SA.includes(r.country_iso3)), "fdi_gdp", { yFmt: pct(1) })} />
            </>
          );
        }}</Loading>
        <Loading q={fx}>{() => {
          const by = byCountry(fx.data!.rows);
          const nm = names(fx.data!.rows);
          const periods = uniq(fx.data!.rows.map((r) => r.period)).sort();
          return (
            <ChartCard title="Tasas de cambio frente al USD" sub="Índice ene-2020 = 100 · arriba = depreciación de la moneda local" provenance={fx.data!.provenance}
              option={lineOption(periods, Object.keys(by).map((c) => {
                const m = Object.fromEntries(by[c].map((r) => [r.period, r.idx_2020]));
                return { name: `${nm[c]} (${by[c][0].currency})`, data: periods.map((d) => m[d] ?? null), color: countryColor(c), width: c === "COL" ? 3 : 1.5 };
              }), { yFmt: (v) => fmt(v, 0), baseline: 100 })} />
          );
        }}</Loading>
        <Loading q={trm}>{() => {
          const r = trm.data!.rows;
          return (
            <ChartCard title="TRM mensual" sub="COP por USD · promedio del mes y rango mínimo-máximo" provenance={trm.data!.provenance}
              option={{
                ...lineOption(r.map((x) => x.period), [{ name: "Promedio", data: r.map((x) => x.trm_avg), color: p.brand, width: 2.5 }], { yFmt: (v) => fmt(v, 0) }),
                series: [
                  { type: "line", name: "Mínimo", data: r.map((x) => x.trm_min), stack: "rng", lineStyle: { opacity: 0 }, showSymbol: false, tooltip: { show: true } },
                  { type: "line", name: "Rango", data: r.map((x) => x.trm_max - x.trm_min), stack: "rng", lineStyle: { opacity: 0 }, showSymbol: false, areaStyle: { color: p.brandSoft }, tooltip: { show: false } },
                  { type: "line", name: "Promedio", data: r.map((x) => x.trm_avg), showSymbol: false, lineStyle: { color: p.brand, width: 2.5 }, itemStyle: { color: p.brand } },
                ],
                legend: { show: false },
              }}
              lineage={(_s, x) => { const row = r.find((y) => y.period === x); return row ? { indicator: "TRM", country: "COL", period: row.last_day } : null; }}
              note="Clic en un mes: linaje del último dato diario de ese mes." />
          );
        }}</Loading>
      </div>
    </>
  );
}

// ---------------- Sectores ----------------
export function Sectores() {
  const q = useView("sector_quarterly", { start: "2019-01-01" });
  const p = palette();
  return (
    <>
      <PageHead title="PIB por" accent="sectores">Valor agregado por ramas de actividad (DANE vía OCDE, trimestral): participación en el PIB, crecimiento anual y contribución al crecimiento.</PageHead>
      <Loading q={q}>{() => {
        const rows = q.data!.rows;
        const last = uniq(rows.filter((r) => r.contrib_pp != null).map((r) => r.period)).sort().at(-1)!;
        const cut = rows.filter((r) => r.period === last && !["TOTAL", "D21X31"].includes(r.sector_code)).sort((a, b) => b.contrib_pp - a.contrib_pp);
        const total = rows.find((r) => r.period === last && r.sector_code === "TOTAL");
        const color = (v: number) => (v >= 0 ? p.brand : p.grey);
        return (
          <div className="grid g2">
            <ChartCard title={`Contribución al crecimiento, ${fmtQuarter(last)}`} sub={`Puntos porcentuales · PIB: ${fmt(cut[0]?.gdp_growth_yoy, 2)} % anual`} provenance={q.data!.provenance} tall
              option={barOption(cut.map((r) => r.sector_name), cut.map((r) => r.contrib_pp), cut.map((r) => color(r.contrib_pp)), { horizontal: true, yFmt: (v) => fmt(v, 2) })} />
            <ChartCard title={`Crecimiento anual por sector, ${fmtQuarter(last)}`} sub="% real" provenance={q.data!.provenance} tall
              option={barOption(cut.map((r) => r.sector_name), cut.map((r) => r.growth_yoy), cut.map((r) => color(r.growth_yoy)), { horizontal: true, yFmt: pct(1) })} />
            <div style={{ gridColumn: "1 / -1" }}>
              <ChartCard title={`Detalle por sector, ${fmtQuarter(last)}`} provenance={q.data!.provenance}
                note={total ? `Valor agregado total: crecimiento ${fmt(total.growth_yoy, 2)} %. La diferencia con el PIB corresponde a impuestos netos de subvenciones.` : undefined}>
                <div className="table-wrap"><table>
                  <thead><tr><th>Sector</th><th className="r">Participación PIB (nominal)</th><th className="r">Crecimiento real</th><th className="r">Contribución (pp)</th></tr></thead>
                  <tbody>{[...cut].sort((a, b) => a.sort_order - b.sort_order).map((r) => (
                    <tr key={r.sector_code}><td>{r.sector_name}</td><td className="r num">{fmt(r.share_gdp_nom, 1)} %</td>
                      <td className="r num">{fmt(r.growth_yoy, 1)} %</td><td className="r num">{fmt(r.contrib_pp, 2)}</td></tr>
                  ))}</tbody>
                </table></div>
              </ChartCard>
            </div>
          </div>
        );
      }}</Loading>
    </>
  );
}

// ---------------- Oferta y demanda ----------------
const COMPONENTS: [string, string][] = [["P3HH", "--peer-1"], ["P3GOV", "--peer-2"], ["P5", "--accent-tangerine"], ["P6", "--accent-yellow"], ["P7", "--accent-rose"]];

export function Demanda() {
  const q = useView("demand_quarterly", { start: "2019-01-01" });
  const p = palette();
  return (
    <>
      <PageHead title="Componentes de la" accent="demanda">Contribución del consumo, la inversión y el comercio exterior al crecimiento anual del PIB (DANE vía OCDE, precios constantes).</PageHead>
      <Loading q={q}>{() => {
        const rows = q.data!.rows;
        const periods = uniq(rows.filter((r) => r.component === "B1GQ" && r.growth_yoy != null).map((r) => r.period)).sort();
        const get = (c: string, k: string) => { const m = Object.fromEntries(rows.filter((r) => r.component === c).map((r) => [r.period, r[k]])); return periods.map((d) => m[d] ?? null); };
        const name = Object.fromEntries(rows.map((r) => [r.component, r.component_name]));
        const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
        const last = periods.at(-1)!;
        const cut = rows.filter((r) => r.period === last);
        return (
          <div className="grid">
            <ChartCard title="Contribuciones al crecimiento del PIB" sub="Puntos porcentuales · línea = crecimiento anual del PIB (%)" provenance={q.data!.provenance} tall
              option={{
                tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt(v, 2) },
                xAxis: { type: "category", data: periods, axisLabel: { formatter: fmtQuarter, color: p.muted, hideOverlap: true } },
                yAxis: { type: "value", axisLabel: { formatter: (v: number) => fmt(v, 0), color: p.muted } },
                series: [
                  ...COMPONENTS.map(([c, v]) => ({ type: "bar", stack: "c", name: name[c], data: get(c, "contrib_pp"), itemStyle: { color: css(v) }, barMaxWidth: 26 })),
                  { type: "line", name: "PIB", data: get("B1GQ", "growth_yoy"), lineStyle: { color: p.brand, width: 3 }, itemStyle: { color: p.brand }, symbolSize: 5, z: 10 },
                ],
              }}
              lineage={(s, x) => (s === "PIB" ? { indicator: "QDEM_B1GQ_REAL", country: "COL", period: x } : null)}
              note="Las importaciones restan: su contribución aparece con signo negativo. La diferencia entre la suma y el PIB se debe a variación de existencias y discrepancia estadística." />
            <ChartCard title={`Detalle ${fmtQuarter(last)}`} provenance={q.data!.provenance}>
              <div className="table-wrap"><table>
                <thead><tr><th>Componente</th><th className="r">Participación PIB (nominal)</th><th className="r">Crecimiento real</th><th className="r">Contribución (pp)</th></tr></thead>
                <tbody>{["B1GQ", "P3", "P3HH", "P3GOV", "P5", "P51G", "P6", "P7"].map((c) => cut.find((r) => r.component === c)).filter(Boolean).map((r) => (
                  <tr key={r!.component} style={r!.component === "B1GQ" ? { fontWeight: 700 } : undefined}>
                    <td>{r!.component_name}</td><td className="r num">{fmt(r!.share_gdp_nom, 1)} %</td>
                    <td className="r num">{fmt(r!.growth_yoy, 1)} %</td><td className="r num">{r!.component === "B1GQ" ? "—" : fmt(r!.contrib_pp, 2)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </ChartCard>
          </div>
        );
      }}</Loading>
    </>
  );
}

// ---------------- Confianza ----------------
export function Confianza() {
  const q = useView("confidence", { start: "2015-01-01" });
  return (
    <>
      <PageHead title="Confianza del" accent="consumidor">Indicadores compuestos de confianza de la OCDE (amplitud normalizada, promedio de largo plazo = 100). Disponibles para Colombia, Brasil, Chile y México.</PageHead>
      <Loading q={q}>{() => {
        const rows = q.data!.rows;
        const by = byCountry(rows);
        const nm = names(rows);
        const iso = Object.fromEntries(Object.entries(nm).map(([k, v]) => [v, k]));
        const periods = uniq(rows.map((r) => r.period)).sort();
        const mk = (k: string) => Object.keys(by).sort((a) => (a === "COL" ? -1 : 1)).map((c) => {
          const m = Object.fromEntries(by[c].map((r) => [r.period, r[k]]));
          return { name: nm[c], data: periods.map((d) => m[d] ?? null), color: countryColor(c), width: c === "COL" ? 3 : 1.5 };
        });
        return (
          <div className="grid g2">
            <ChartCard title="Confianza del consumidor (CCI)" sub="100 = promedio de largo plazo" provenance={q.data!.provenance} tall
              option={lineOption(periods, mk("cci"), { yFmt: (v) => fmt(v, 1), baseline: 100 })}
              lineage={(s, x) => (iso[s] ? { indicator: "CCI", country: iso[s], period: x } : null)} />
            <ChartCard title="Confianza empresarial (BCI)" sub="100 = promedio de largo plazo" provenance={q.data!.provenance} tall
              option={lineOption(periods, mk("bci"), { yFmt: (v) => fmt(v, 1), baseline: 100 })}
              lineage={(s, x) => (iso[s] ? { indicator: "BCI", country: iso[s], period: x } : null)} />
          </div>
        );
      }}</Loading>
    </>
  );
}

// ---------------- Novedades ----------------
const PROBE: Record<string, string> = {
  metadata_rowsUpdatedAt: "metadatos rowsUpdatedAt", content_sha256: "huella SHA-256 del contenido",
  sdmx_updatedAfter: "SDMX updatedAfter", source_lastupdated: "fecha lastupdated de la fuente",
};

export function Novedades() {
  const meta = useMeta();
  const rel = useReleases(100);
  return (
    <>
      <PageHead title="Novedades y" accent="frescura">
        Estado de cada fuente y feed de publicaciones. Los sensores revisan cada fuente según su frecuencia; cuando detectan una
        publicación nueva, el pipeline la procesa, la valida y esta página se actualiza sola.
      </PageHead>
      <Loading q={meta}>{() => (
        <div className="kpis">
          {meta.data!.sources.map((s) => (
            <div className="card kpi" key={s.source_id}>
              <div className="label">{s.source_name}</div>
              <div style={{ margin: "6px 0" }}><FreshBadge sourceId={s.source_id} /></div>
              <div className="small muted">
                Sondeo cada {s.poll_minutes >= 60 ? `${s.poll_minutes / 60} h` : `${s.poll_minutes} min`} por {PROBE[s.probe_kind] ?? s.probe_kind}.
                SLA {s.sla_hours} h · {s.releases} releases · licencia {s.license}.
              </div>
            </div>
          ))}
        </div>
      )}</Loading>
      <Loading q={rel}>{() => (
        <ChartCard title="Feed de publicaciones (releases)" sub="Filas nuevas, revisadas y sin cambio respecto a la versión anterior">
          <div className="table-wrap"><table>
            <thead><tr><th>Dataset</th><th>Fuente</th><th>Extraído</th><th className="r">Filas</th><th className="r">Nuevas</th><th className="r">Revisadas</th><th>Release</th></tr></thead>
            <tbody>{rel.data!.map((r) => (
              <tr key={r.release_id}>
                <td>{r.dataset_title}</td><td>{r.source_id}</td><td className="small">{fmtDateTime(r.extracted_at)}</td>
                <td className="r num">{fmt(r.rows, 0)}</td><td className="r num">{fmt(r.rows_new, 0)}</td>
                <td className="r num">{r.rows_revised ? <strong>{fmt(r.rows_revised, 0)}</strong> : "0"}</td>
                <td className="mono">{r.release_id}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </ChartCard>
      )}</Loading>
    </>
  );
}

// ---------------- Metodología y fuentes ----------------
export function Metodologia() {
  const meta = useMeta();
  const inds = useIndicators();
  const { open } = useDrawer();
  const [ind, setInd] = useState("CPI_YOY");
  const [country, setCountry] = useState("COL");
  const [period, setPeriod] = useState("");
  const sel = useMemo(() => inds.data?.find((i) => i.indicator_id === ind), [inds.data, ind]);
  return (
    <>
      <PageHead title="Metodología y" accent="fuentes">Cómo se construye cada cifra, de la publicación oficial a este sitio.</PageHead>
      <div className="grid g2">
        <ChartCard title="Recorrido de los datos">
          <ol className="steps">
            <li><strong>Detección</strong><br /><span className="muted">Sensores consultan metadatos livianos de cada fuente (fecha de actualización, huella o SDMX updatedAfter). Sin cambios, no se procesa nada.</span></li>
            <li><strong>Bronze</strong><br /><span className="muted">El archivo original se guarda sin modificar, con su huella SHA-256 y la marca de publicación de la fuente.</span></li>
            <li><strong>Silver</strong><br /><span className="muted">Un parser por fuente normaliza a un formato común y un contrato de datos (pandera) valida tipos, claves y rangos.</span></li>
            <li><strong>Warehouse con vintages</strong><br /><span className="muted">Cada valor se guarda con su release y vigencia (SCD tipo 2): las revisiones de la fuente no borran la historia.</span></li>
            <li><strong>Modelos dbt + tests</strong><br /><span className="muted">Esquema estrella y tablas analíticas con pruebas automáticas, más la reconciliación contable PIB = C + G + I + X − M.</span></li>
            <li><strong>Publicación</strong><br /><span className="muted">Solo si todos los checks bloqueantes pasan, se publica un snapshot nuevo y este sitio se actualiza en vivo.</span></li>
          </ol>
        </ChartCard>
        <ChartCard title="Explorar el linaje de un dato" sub="Todas las versiones de un valor, con la release y el archivo crudo de cada una">
          <Loading q={inds}>{() => (
            <form className="form-row" onSubmit={(e) => { e.preventDefault(); if (period) open({ kind: "lineage", q: { indicator: ind, country, period } }); }}>
              <label>Indicador
                <select value={ind} onChange={(e) => { setInd(e.target.value); setPeriod(""); }}>
                  {inds.data!.map((i) => <option key={i.indicator_id} value={i.indicator_id}>{i.indicator_name}</option>)}
                </select>
              </label>
              <label>País
                <select value={country} onChange={(e) => setCountry(e.target.value)}>
                  {SA.concat("MEX").map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>Período
                <input type="date" value={period} onChange={(e) => setPeriod(e.target.value)} min={sel?.first_period} max={sel?.last_period} required />
              </label>
              <button className="btn">Ver linaje</button>
              {sel && <div className="small muted" style={{ flexBasis: "100%" }}>
                Frecuencia {sel.freq} · disponible {sel.first_period} a {sel.last_period} · {sel.source_name}. Use el primer día del período
                (p. ej. 2026-07-01 para T3-2026; para la TRM, la fecha del día).
              </div>}
            </form>
          )}</Loading>
        </ChartCard>
        <div style={{ gridColumn: "1 / -1" }}>
          <Loading q={meta}>{() => (
            <ChartCard title="Fuentes y licencias">
              <div className="table-wrap"><table>
                <thead><tr><th>Fuente</th><th>Licencia</th><th>Detección</th><th className="r">SLA</th><th>Último dato</th></tr></thead>
                <tbody>{meta.data!.sources.map((s) => (
                  <tr key={s.source_id}><td>{s.source_name}</td><td>{s.license}</td><td>{PROBE[s.probe_kind] ?? s.probe_kind}</td>
                    <td className="r">{s.sla_hours} h</td><td>{fmtDateTime(s.last_release_at)}</td></tr>
                ))}</tbody>
              </table></div>
              <p className="note">
                El FMI (IFS/WEO) no está incluido: su API negó el acceso automatizado durante la construcción. Las cuentas
                nacionales del DANE se consumen vía OCDE (mismo dato, formato SDMX estable). Los datos se publican con atribución
                a cada fuente según su licencia.
              </p>
            </ChartCard>
          )}</Loading>
        </div>
      </div>
    </>
  );
}
