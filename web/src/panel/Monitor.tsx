import { useMemo } from "react";
import { Link } from "react-router-dom";
import { fmt } from "../api";
import { EChart } from "../components/ChartCard";
import { useDrawer } from "../components/Drawers";
import { countryColor, palette } from "../theme/echarts";
import { Pane, RangeBar, Seg, Spark } from "./bits";
import {
  byCountry, clip, COUNTRY_NAME, periodLabel, rangeStart, signals, transform, usePanelState, useSeries, useWatchStats, WATCH, WatchStat,
} from "./data";

const SPARK_N: Record<string, number> = { M: 36, D: 36, Q: 16, A: 15 };
const unitFmt = (v: number | undefined, s: WatchStat) =>
  v == null ? "—" : s.w.unit === "$" ? `$${fmt(v, 0)}` : `${fmt(v, s.w.dec)}${s.w.unit === "%" ? " %" : ""}`;

export function Monitor() {
  const { sp, set } = usePanelState();
  const stats = useWatchStats();
  const sel = sp.get("w") ?? "cpi";
  const cur = stats.find((s) => s.w.key === sel) ?? stats[0];
  const sig = useMemo(() => signals(stats), [stats]);

  // teclado: ↑/↓ recorren la lista de vigilancia
  const onKey = (e: React.KeyboardEvent) => {
    const i = WATCH.findIndex((w) => w.key === sel);
    if (e.key === "ArrowDown" && i < WATCH.length - 1) { e.preventDefault(); set({ w: WATCH[i + 1].key }); }
    if (e.key === "ArrowUp" && i > 0) { e.preventDefault(); set({ w: WATCH[i - 1].key }); }
  };

  return (
    <div className="mod monitor">
      <Pane title="Lista de vigilancia" meta="Colombia · último dato publicado" className="watch-pane">
        <table className="watch" tabIndex={0} onKeyDown={onKey} aria-label="Indicadores vigilados (use flechas para recorrer)">
          <thead>
            <tr><th>Indicador</th><th className="r">Último</th><th className="r">Cambio</th><th>Tendencia</th><th>En su historia</th><th>Dato</th></tr>
          </thead>
          <tbody>
            {stats.map((s) => {
              const tone = s.delta == null || !s.w.good || Math.abs(s.delta) < 1e-9 ? "" : (s.delta > 0) === (s.w.good === "up") ? "good" : "bad";
              return (
                <tr key={s.w.key} className={s.w.key === sel ? "on" : ""} onClick={() => set({ w: s.w.key })}>
                  <td><span className="w-topic">{s.w.topic}</span>{s.w.label}</td>
                  <td className="r num big">{s.loading ? <span className="skel" /> : unitFmt(s.last?.v, s)}</td>
                  <td className={`r num delta ${tone}`}>
                    {s.delta == null ? "—" : `${s.delta > 0 ? "▲" : s.delta < 0 ? "▼" : "■"} ${fmt(Math.abs(s.delta), s.w.unit === "$" ? 0 : s.w.dec)}${s.w.unit === "%" ? " pp" : ""}`}
                  </td>
                  <td><Spark pts={s.pts.slice(-(SPARK_N[s.w.freq] ?? 24))} band={s.w.band} /></td>
                  <td><RangeBar min={s.min} max={s.max} v={s.pts.at(-1)?.v} pct={s.pct} /></td>
                  <td className="muted nowrap">{s.last ? periodLabel(s.last.t, s.w.freq) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="hint">Clic o ↑ ↓ para ver el detalle. Cambio = frente al dato anterior. «En su historia»: dónde está hoy entre su mínimo y su máximo.</p>
      </Pane>

      {cur && <Focus s={cur} />}

      <Pane title="Señales" meta={`${sig.filter((x) => x.level !== "info").length} para revisar`} className="signals-pane">
        <ul className="signals">
          {sig.map((x, i) => (
            <li key={i} className={x.level} onClick={() => set({ w: x.key })}>
              <b className="lvl">{x.level === "alta" ? "Alta" : x.level === "media" ? "Media" : "Info"}</b>
              <div><strong>{x.title}</strong><span>{x.detail}</span></div>
              <time>{periodLabel(x.when, "M")}</time>
            </li>
          ))}
        </ul>
        <p className="hint">Reglas fijas y explicables sobre los datos publicados; no son pronósticos.</p>
      </Pane>
    </div>
  );
}

const MULTI = new Set(["CPI_YOY", "POLICY_RATE", "CCI", "BCI", "UNEMP", "FDI_USD"]);

function Focus({ s }: { s: WatchStat }) {
  const { countries, range, sp, set } = usePanelState();
  const { open } = useDrawer();
  const peers = sp.get("peers") === "1" && MULTI.has(s.w.ind);
  const q = useSeries(s.w.ind, peers ? countries : ["COL"]);
  const p = palette();
  const option = useMemo(() => {
    const by = byCountry(q.data, s.w.freq);
    const start = rangeStart(range);
    const series = Object.entries(by)
      .sort(([a], [b]) => (a === "COL" ? 1 : b === "COL" ? -1 : 0)) // Colombia encima
      .map(([c, pts]) => {
        const data = clip(transform(pts, s.w.tf, s.w.freq === "D" ? "M" : s.w.freq), start).map((x) => [x.t, x.v * (s.w.scale ?? 1)]);
        const col = c === "COL";
        return {
          name: COUNTRY_NAME[c] ?? c, type: "line", data, showSymbol: false, z: col ? 5 : 2, step: s.w.ind === "POLICY_RATE" ? "end" : undefined,
          lineStyle: { width: col ? 2.5 : 1.5, color: countryColor(c), opacity: col ? 1 : 0.85 }, itemStyle: { color: countryColor(c) },
          emphasis: { focus: "series" },
          endLabel: { show: col || Object.keys(by).length <= 5, formatter: (x: any) => `${x.seriesName}  ${fmt(x.value[1], s.w.dec)}`, color: p.muted, fontSize: 11 },
          markArea: col && s.w.band ? { silent: true, itemStyle: { color: p.brandSoft }, label: { show: true, position: "insideTopLeft", color: p.muted, fontSize: 11 },
            data: [[{ yAxis: s.w.band[0], name: "Rango meta" }, { yAxis: s.w.band[1] }]] } : undefined,
          markLine: col && s.w.key === "cci" ? { silent: true, symbol: "none", lineStyle: { color: p.muted, type: "dashed" }, data: [{ yAxis: 100 }], label: { formatter: "100", color: p.muted } } : undefined,
        };
      });
    return {
      animationDuration: 500,
      legend: { show: series.length > 1, top: 0 },
      grid: { top: series.length > 1 ? 32 : 12, right: 130, bottom: 36 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt(v, s.w.dec) },
      xAxis: { type: "time" },
      yAxis: { type: "value", scale: true, axisLabel: { formatter: (v: number) => fmt(v, s.w.unit === "$" ? 0 : Math.min(1, s.w.dec)) } },
      dataZoom: [{ type: "inside" }, { type: "slider", height: 18, bottom: 6, borderColor: "transparent", fillerColor: p.brandSoft, handleSize: 14, showDetail: false }],
      series,
    };
  }, [q.data, range, s, p.brandSoft, p.muted]);

  const names = Object.fromEntries(Object.entries(COUNTRY_NAME).map(([k, v]) => [v, k]));
  return (
    <Pane
      className="focus-pane"
      title={<>{s.w.label} <span className="unit">{s.w.unit === "$" ? "COP" : s.w.unit}</span></>}
      meta={s.w.note}
      actions={<>
        {MULTI.has(s.w.ind) && <Seg label="Comparar" value={peers ? "1" : "0"} options={[["0", "Colombia"], ["1", "+ países"]]} onChange={(v) => set({ peers: v === "1" ? "1" : null })} />}
        <Link className="btn-ghost" to={`/series?i=${s.w.ind}${s.w.tf === "yoy" ? "&tf=yoy" : ""}&c=${countries.join(",")}&r=${range}`}>Abrir en Series ↗</Link>
      </>}
    >
      <div className="focus-num">
        <b className="num">{s.last ? (s.w.unit === "$" ? `$${fmt(s.last.v, 0)}` : fmt(s.last.v, s.w.dec)) : "—"}</b>
        <span>{s.w.unit === "%" ? "%" : s.w.unit === "$" ? "" : s.w.unit}</span>
        <span className="muted">{s.last ? periodLabel(s.last.t, s.w.freq) : ""}</span>
        {s.last?.rel && <button className="rel" title="Ver la historia de este dato" onClick={() => open({ kind: "lineage", q: { indicator: s.w.ind, country: "COL", period: s.last!.t } })}>{s.last.rel}</button>}
      </div>
      <EChart option={option} className="focus-chart" onPoint={(name, x) => {
        // en var. anual el punto es un cálculo; el linaje apunta al dato publicado de ese período
        open({ kind: "lineage", q: { indicator: s.w.ind, country: names[name] ?? "COL", period: x.slice(0, 10) } });
      }} />
    </Pane>
  );
}
