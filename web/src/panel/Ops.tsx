import { useMemo } from "react";
import { ago, fmt, fmtDateTime, Row, useMeta, useReleases, useView } from "../api";
import { EChart } from "../components/ChartCard";
import { STATIC } from "../static";
import { useRefresh } from "../story/hooks";
import { countryColor, palette } from "../theme/echarts";
import { Pane, Seg } from "./bits";
import { COUNTRY_NAME, usePanelState } from "./data";

const WEO: [string, string][] = [["gdp_growth", "Crecimiento"], ["inflation", "Inflación"], ["unemployment", "Desempleo"], ["current_account_gdp", "Cuenta corriente"], ["gov_debt_gdp", "Deuda pública"]];
const STATE_TEXT: Record<string, string> = {
  inactivo: "Pedir extracción", en_cola: "En cola…", procesando: "Procesando…", listo: "Al día",
  sin_orquestador: "Orquestador apagado", fallo: "Falló · reintentar",
};

export function RefreshButton({ source, label }: { source: string; label?: string }) {
  const { status, busy, trigger, error } = useRefresh(source);
  const st = status?.state ?? "inactivo";
  return (
    <button className={`wheel-btn ${busy ? "busy" : ""} st-${st}`} onClick={trigger} disabled={busy}
      title={error ?? (STATIC ? "Abre el workflow en GitHub: «Run workflow» extrae todas las fuentes y republica en 3-5 min" : "Pide al orquestador extraer ya esta fuente; la publicación llega sola por SSE")}>
      <span className="wb-ico" aria-hidden>↻</span>{label ?? ""}<span className="st">{error ?? (STATIC ? "Actualizar en GitHub ↗" : STATE_TEXT[st])}</span>
    </button>
  );
}

export function Projections() {
  const { countries, sp, set } = usePanelState();
  const q = useView("weo", { countries: countries.join(",") });
  const m = sp.get("wm") ?? "gdp_growth";
  const pal = palette();
  const rows = q.data?.rows ?? [];
  const lastActual = rows.find((r: Row) => r.country_iso3 === "COL")?.last_actual_year ?? 2025;
  const option = useMemo(() => {
    const by: Record<string, Row[]> = {};
    rows.forEach((r: Row) => (by[r.country_iso3] ??= []).push(r));
    const series = Object.entries(by).sort(([a], [b]) => (a === "COL" ? 1 : b === "COL" ? -1 : 0)).flatMap(([c, rs]) => {
      rs.sort((a, b) => a.year - b.year);
      const col = c === "COL", la = rs[0]?.last_actual_year ?? lastActual;
      const style = { color: countryColor(c), width: col ? 2.5 : 1.5 };
      const obs = rs.filter((r) => r.year <= la).map((r) => [String(r.year), r[m]]);
      const proj = rs.filter((r) => r.year >= la).map((r) => [String(r.year), r[m]]);
      const name = COUNTRY_NAME[c] ?? c;
      return [
        { name, type: "line", data: obs, showSymbol: false, z: col ? 5 : 2, lineStyle: style, itemStyle: { color: style.color } },
        { name, type: "line", data: proj, symbol: "circle", symbolSize: col ? 6 : 4, z: col ? 5 : 2, lineStyle: { ...style, type: "dashed" }, itemStyle: { color: style.color },
          markArea: col ? { silent: true, itemStyle: { color: pal.brandSoft }, label: { show: true, position: "insideTop", color: pal.muted, fontSize: 11 }, data: [[{ xAxis: String(la), name: "Proyección FMI" }, { xAxis: "2031" }]] } : undefined },
      ];
    });
    return {
      legend: { top: 0, data: Object.keys(by).map((c) => COUNTRY_NAME[c] ?? c) },
      grid: { top: 32, right: 16, bottom: 12 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "—" : fmt(v, 1)) },
      xAxis: { type: "category", boundaryGap: false, data: [...new Set(rows.map((r: Row) => String(r.year)))].sort() },
      yAxis: { type: "value", scale: true },
      series,
    };
  }, [rows, m, lastActual, pal.brandSoft, pal.muted]);

  const col = rows.filter((r: Row) => r.country_iso3 === "COL" && r.year >= lastActual - 1).sort((a: Row, b: Row) => a.year - b.year);
  return (
    <div className="mod projections">
      <Pane title="Proyecciones del FMI" meta={`World Economic Outlook · observado hasta ${lastActual}, luego proyección`}
        actions={<><Seg label="Indicador" value={m} options={WEO as [string, string][]} onChange={(v) => set({ wm: v })} /><RefreshButton source="IMF" label="FMI" /></>}
        className="weo-pane">
        <EChart option={option} className="weo-chart" />
      </Pane>
      <Pane title="Colombia, año por año" meta="FMI WEO" className="weo-table">
        <table className="grid-table">
          <thead><tr><th>Año</th>{WEO.map(([k, l]) => <th key={k} className="r">{l}</th>)}</tr></thead>
          <tbody>{col.map((r: Row) => (
            <tr key={r.year} className={r.is_projection ? "proj" : ""}>
              <td>{r.year}{r.is_projection ? <span className="tag">proy.</span> : ""}</td>
              {WEO.map(([k]) => <td key={k} className="r num">{fmt(r[k], 1)}</td>)}
            </tr>
          ))}</tbody>
        </table>
        <p className="hint">El FMI publica en abril y octubre. El botón ↻ pide la extracción ya; queda registrada como cualquier otra publicación.</p>
      </Pane>
    </div>
  );
}

const STATUS: Record<string, string> = { al_dia: "Al día", atrasado: "Atrasado", sin_datos: "Sin datos" };

export function Sources() {
  const meta = useMeta();
  const rel = useReleases(40);
  return (
    <div className="mod sources">
      <Pane title="Fuentes" meta={`Publicación vigente ${fmtDateTime(meta.data?.publication.published_at)}`} className="src-pane">
        <table className="grid-table src-table">
          <thead><tr><th>Fuente</th><th>Estado</th><th>Última publicación</th><th>Detección</th><th className="r">Sondeo</th><th className="r">SLA</th><th className="r">Releases</th><th></th></tr></thead>
          <tbody>{(meta.data?.sources ?? []).map((s) => (
            <tr key={s.source_id}>
              <td><b>{s.source_id}</b><br /><span className="muted small">{s.source_name}</span></td>
              <td><span className={`badge ${s.status}`}>{STATUS[s.status]}</span></td>
              <td className="nowrap">{ago(s.last_release_at)}<br /><span className="muted small">verificada {ago(s.last_successful_check)}</span></td>
              <td className="mono small">{s.probe_kind}</td>
              <td className="r num">{s.poll_minutes ? `${s.poll_minutes} min` : "manual"}</td>
              <td className="r num">{s.sla_hours >= 720 ? `${Math.round(s.sla_hours / 24)} d` : `${s.sla_hours} h`}</td>
              <td className="r num">{s.releases}</td>
              <td className="r"><RefreshButton source={s.source_id} /></td>
            </tr>
          ))}</tbody>
        </table>
        <p className="hint">{STATIC
          ? "Versión publicada: GitHub Actions revisa todas las fuentes cada hora y republica si hubo cambios. ↻ abre el workflow para forzarlo (botón «Run workflow»)."
          : "↻ pide extraer ya una fuente (solo desde la red local). Cada extracción queda con su SHA-256, versión y checks; la web se actualiza sola."}</p>
      </Pane>
      <Pane title="Bitácora de publicaciones" meta="cada fila es un archivo crudo inmutable" className="log-pane">
        <div className="log">
          {(rel.data ?? []).map((r: Row) => (
            <div key={r.release_id} className={`log-row ${r.status}`}>
              <time>{fmtDateTime(r.extracted_at)}</time>
              <b>{r.dataset_id}</b>
              <span className="muted">{r.marker ?? ""}</span>
              <span className="num" title="nuevas · revisadas · sin cambio">{r.rows != null ? <>{fmt(r.rows, 0)} filas{r.rows_revised ? <em className="rev"> · {fmt(r.rows_revised, 0)} revisadas</em> : null}</> : ""}</span>
              <code title={r.sha256}>{String(r.sha256 ?? "").slice(0, 10)}</code>
              <span className={`badge ${r.status === "parsed" ? "al_dia" : "atrasado"}`}>{r.status}</span>
            </div>
          ))}
        </div>
      </Pane>
    </div>
  );
}
