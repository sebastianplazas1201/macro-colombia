import { useMemo, useState } from "react";
import { fmt, Row, useIndicators } from "../api";
import { EChart } from "../components/ChartCard";
import { useDrawer } from "../components/Drawers";
import { countryColor, palette } from "../theme/echarts";
import { Pane, Seg } from "./bits";
import { byCountry, clip, COUNTRY_NAME, downloadCSV, periodLabel, Pt, rangeStart, Tf, transform, usePanelState, useManySeries } from "./data";

const TF: [Tf, string][] = [["level", "Nivel"], ["yoy", "Var. anual %"], ["base100", "Base 100"]];
const MAX_PANELS = 4;

/** Mesa de trabajo: cualquier indicador del catálogo, varios países, transformaciones y paneles apilados con cursor común. */
export function Series() {
  const { sp, set, countries, range } = usePanelState();
  const cat = useIndicators();
  const ids = (sp.get("i") ?? "CPI_YOY,POLICY_RATE").split(",").filter(Boolean).slice(0, MAX_PANELS);
  const tf = (sp.get("tf") as Tf) ?? "level";
  const [q, setQ] = useState("");
  const [table, setTable] = useState(false);
  const meta = useMemo(() => Object.fromEntries((cat.data ?? []).map((i) => [i.indicator_id, i])), [cat.data]);
  const results = useManySeries(ids, countries);
  const start = rangeStart(range);

  const panels = ids.map((id, k) => {
    const m = meta[id] ?? { indicator_name: id, unit: "", freq: "M" };
    const freq = m.freq === "D" ? "M" : m.freq;
    const by = byCountry(results[k]?.data, m.freq);
    const lines = Object.fromEntries(Object.entries(by).map(([c, p]) => [c, clip(transform(p, tf, freq), start)]));
    return { id, m, freq, lines, loading: results[k]?.isLoading };
  });

  const groups = useMemo(() => {
    const g: Record<string, Row[]> = {};
    (cat.data ?? []).filter((i) => !i.indicator_id.endsWith("_NOM") && i.indicator_id !== "WEO_LAST_ACTUAL")
      .filter((i) => !q || `${i.indicator_name} ${i.indicator_id} ${i.topic}`.toLowerCase().includes(q.toLowerCase()))
      .forEach((i) => (g[i.topic] ??= []).push(i));
    return g;
  }, [cat.data, q]);

  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-MAX_PANELS);
    set({ i: next.join(",") || null });
  };
  const exportCSV = () => {
    const rows: (string | number | null)[][] = [];
    panels.forEach((p) => Object.entries(p.lines).forEach(([c, pts]) => pts.forEach((x) => rows.push([p.id, p.m.indicator_name, c, x.t, x.v, tf, x.rel ?? ""]))));
    downloadCSV(`series_${ids.join("-")}_${tf}`, ["indicador", "nombre", "pais", "periodo", "valor", "transformacion", "release_id"], rows);
  };
  const [copied, setCopied] = useState(false);
  const copyLink = async () => { try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sin portapapeles */ } };

  return (
    <div className="mod series">
      <aside className="picker" aria-label="Catálogo de indicadores">
        <input className="search" placeholder="Buscar indicador…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="picker-list">
          {Object.entries(groups).map(([topic, items]) => (
            <div key={topic}>
              <h3>{topic}</h3>
              {items.map((i) => (
                <label key={i.indicator_id} className={ids.includes(i.indicator_id) ? "on" : ""}>
                  <input type="checkbox" checked={ids.includes(i.indicator_id)} onChange={() => toggle(i.indicator_id)} />
                  <span>{i.indicator_name.replace(/ \(volumen encadenado, miles de millones COP\)/, " (real)")}</span>
                  <em>{i.freq}·{i.countries > 1 ? `${i.countries}p` : "COL"}</em>
                </label>
              ))}
            </div>
          ))}
        </div>
        <p className="hint">Hasta {MAX_PANELS} paneles. Cada indicador va en su propio panel (una sola escala por gráfico); el cursor y el zoom son comunes.</p>
      </aside>

      <Pane
        className="work"
        title={`${ids.length} ${ids.length === 1 ? "serie" : "series"}`}
        meta={(() => { const have = new Set(panels.flatMap((x) => Object.keys(x.lines))); return countries.filter((c) => have.has(c)).map((c) => COUNTRY_NAME[c] ?? c).join(", ") || "—"; })()}
        actions={<>
          <Seg label="Transformación" value={tf} options={TF} onChange={(v) => set({ tf: v === "level" ? null : v })} />
          <Seg label="Vista" value={table ? "t" : "g"} options={[["g", "Gráfico"], ["t", "Tabla"]]} onChange={(v) => setTable(v === "t")} />
          <button className="btn-ghost" onClick={exportCSV}>CSV ↓</button>
          <button className="btn-ghost" onClick={copyLink}>{copied ? "Copiado ✓" : "Copiar enlace"}</button>
        </>}
      >
        {!ids.length && <div className="empty">Elige un indicador en el catálogo de la izquierda.</div>}
        {table ? <SeriesTable panels={panels} /> : panels.map((p, k) => (
          <SeriesChart key={p.id} p={p} tf={tf} last={k === panels.length - 1} n={panels.length} onRemove={() => toggle(p.id)} />
        ))}
      </Pane>
    </div>
  );
}

type PanelData = { id: string; m: Row; freq: string; lines: Record<string, Pt[]>; loading?: boolean };

function SeriesChart({ p, tf, last, n, onRemove }: { p: PanelData; tf: Tf; last: boolean; n: number; onRemove: () => void }) {
  const { open } = useDrawer();
  const pal = palette();
  const unit = tf === "yoy" ? "%" : tf === "base100" ? "índice" : p.m.unit;
  const dec = tf === "level" && /COP|USD|LCU/.test(p.m.unit) ? 0 : 2;
  const names = Object.fromEntries(Object.keys(p.lines).map((c) => [COUNTRY_NAME[c] ?? c, c]));
  const option = useMemo(() => {
    const series = Object.entries(p.lines).sort(([a], [b]) => (a === "COL" ? 1 : b === "COL" ? -1 : 0)).map(([c, pts]) => ({
      name: COUNTRY_NAME[c] ?? c, type: "line", showSymbol: false, data: pts.map((x) => [x.t, x.v]), z: c === "COL" ? 5 : 2,
      step: p.id === "POLICY_RATE" && tf === "level" ? "end" : undefined,
      lineStyle: { width: c === "COL" ? 2.5 : 1.5, color: countryColor(c) }, itemStyle: { color: countryColor(c) }, emphasis: { focus: "series" },
    }));
    const scaleLabel = (v: number) => (Math.abs(v) >= 1e9 ? `${fmt(v / 1e9, 0)} mm` : Math.abs(v) >= 1e4 ? fmt(v, 0) : fmt(v, Math.abs(v) < 10 ? 1 : 0));
    return {
      animationDuration: 400,
      legend: { show: series.length > 1, top: 0, right: 0, left: "auto" },
      grid: { top: 28, right: 16, bottom: last ? 40 : 12, left: 8 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "—" : fmt(v, dec)) },
      xAxis: { type: "time", axisLabel: { show: true } },
      yAxis: { type: "value", scale: true, axisLabel: { formatter: scaleLabel } },
      dataZoom: [{ type: "inside" }, ...(last ? [{ type: "slider", height: 18, bottom: 6, borderColor: "transparent", fillerColor: pal.brandSoft, showDetail: false }] : [])],
      series,
    };
  }, [p.lines, p.id, tf, last, dec, pal.brandSoft]);

  return (
    <div className="sc">
      <div className="sc-h">
        <b>{p.m.indicator_name}</b><span className="unit">{unit}</span>
        <span className="muted">{p.m.source_id} · {({ M: "mensual", Q: "trimestral", A: "anual", D: "diaria" } as Record<string, string>)[p.m.freq] ?? p.m.freq}</span>
        {tf === "level" && p.m.unit === "LCU" && Object.keys(p.lines).length > 1 && <span className="warn-note">Monedas distintas: compare en Base 100 o Var. anual</span>}
        <div className="grow" />
        <button className="x" onClick={onRemove} aria-label={`Quitar ${p.m.indicator_name}`}>×</button>
      </div>
      {p.loading ? <div className="skel-chart" /> : !Object.keys(p.lines).length ? <div className="empty">Sin datos para esta selección de países.</div> :
        <EChart option={option} group="series" className="sc-chart" height={(n === 1 ? 540 : n === 2 ? 310 : 230) + (last ? 32 : 0)}
          onPoint={(name, x) => open({ kind: "lineage", q: { indicator: p.id, country: names[name] ?? "COL", period: x.slice(0, 10) } })} />}
    </div>
  );
}

function SeriesTable({ panels }: { panels: PanelData[] }) {
  const cols = panels.flatMap((p) => Object.keys(p.lines).map((c) => ({ p, c, map: new Map(p.lines[c].map((x) => [x.t, x.v])) })));
  const periods = [...new Set(cols.flatMap((x) => [...x.map.keys()]))].sort().reverse().slice(0, 60);
  const freq = panels[0]?.freq ?? "M";
  return (
    <div className="tbl-wrap">
      <table className="grid-table">
        <thead><tr><th>Período</th>{cols.map((x) => <th key={x.p.id + x.c} className="r">{x.p.id}<br /><span className="muted">{x.c}</span></th>)}</tr></thead>
        <tbody>{periods.map((t) => <tr key={t}><td className="nowrap">{periodLabel(t, freq)}</td>{cols.map((x) => <td key={x.p.id + x.c} className="r num">{fmt(x.map.get(t), 2)}</td>)}</tr>)}</tbody>
      </table>
      <p className="hint">Últimos 60 períodos. Para la serie completa use CSV.</p>
    </div>
  );
}
