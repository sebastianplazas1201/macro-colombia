import { useMemo } from "react";
import { fmt, Row, useView } from "../api";
import { EChart } from "../components/ChartCard";
import { countryColor, palette } from "../theme/echarts";
import { Pane } from "./bits";
import { usePanelState } from "./data";

type Metric = { key: string; label: string; dec: number; unit: string; better: "up" | "down" | null; scale?: number; src: "wb" | "weo" };
const METRICS: Metric[] = [
  { key: "gdp_usd", label: "PIB", unit: "mil mm USD", dec: 0, better: null, scale: 1e-9, src: "wb" },
  { key: "gdp_growth", label: "Crecimiento", unit: "%", dec: 1, better: "up", src: "wb" },
  { key: "gdp_pc_ppp", label: "PIB pc PPA", unit: "USD", dec: 0, better: "up", src: "wb" },
  { key: "inflation", label: "Inflación", unit: "%", dec: 1, better: "down", src: "wb" },
  { key: "unemployment", label: "Desempleo", unit: "%", dec: 1, better: "down", src: "wb" },
  { key: "fdi_gdp", label: "IED", unit: "% PIB", dec: 1, better: "up", src: "wb" },
  { key: "dem_inv", label: "Inversión", unit: "% PIB", dec: 1, better: "up", src: "wb" },
  { key: "dem_exp", label: "Exportaciones", unit: "% PIB", dec: 1, better: null, src: "wb" },
  { key: "w_growth", label: "Crec. proy.", unit: "%", dec: 1, better: "up", src: "weo" },
  { key: "w_debt", label: "Deuda proy.", unit: "% PIB", dec: 0, better: "down", src: "weo" },
];

interface Cell { v: number; year: number }

/** Matriz país × indicador: último dato de cada país, posición en la región y clic para ver la distribución. */
export function Compare() {
  const { sp, set } = usePanelState();
  const wb = useView("gdp_region");
  const weo = useView("weo");
  const pal = palette();
  const projYear = new Date().getFullYear() + 1;
  const sortKey = sp.get("m") ?? "gdp_growth";
  const metric = METRICS.find((m) => m.key === sortKey) ?? METRICS[1];

  const table = useMemo(() => {
    const out: Record<string, { name: string; cells: Record<string, Cell> }> = {};
    const put = (iso: string, name: string, k: string, v: number | null, year: number) => {
      if (v == null || iso === "LCN") return;
      const r = (out[iso] ??= { name, cells: {} });
      if (!r.cells[k] || r.cells[k].year <= year) r.cells[k] = { v, year };
    };
    (wb.data?.rows ?? []).forEach((r: Row) => METRICS.filter((m) => m.src === "wb").forEach((m) => put(r.country_iso3, r.country_name, m.key, r[m.key] != null ? r[m.key] * (m.scale ?? 1) : null, r.year)));
    (weo.data?.rows ?? []).filter((r: Row) => r.year === projYear).forEach((r: Row) => {
      put(r.country_iso3, r.country_name, "w_growth", r.gdp_growth, r.year);
      put(r.country_iso3, r.country_name, "w_debt", r.gov_debt_gdp, r.year);
    });
    return out;
  }, [wb.data, weo.data, projYear]);

  // posición (1 = mejor) por métrica, según su dirección "buena"
  const ranks = useMemo(() => {
    const rk: Record<string, Record<string, number>> = {};
    METRICS.forEach((m) => {
      const xs = Object.entries(table).filter(([, r]) => r.cells[m.key]).map(([iso, r]) => [iso, r.cells[m.key].v] as [string, number]);
      xs.sort((a, b) => (m.better === "down" ? a[1] - b[1] : b[1] - a[1]));
      rk[m.key] = Object.fromEntries(xs.map(([iso], i) => [iso, i + 1]));
      rk[m.key].__n = xs.length;
    });
    return rk;
  }, [table]);

  const rows = Object.entries(table).filter(([, r]) => Object.keys(r.cells).length >= 4).sort(([a, ra], [b, rb]) => {
    const va = ra.cells[metric.key]?.v, vb = rb.cells[metric.key]?.v;
    if (va == null) return 1; if (vb == null) return -1;
    return metric.better === "down" ? va - vb : vb - va;
  });

  const dist = useMemo(() => {
    const xs = rows.filter(([, r]) => r.cells[metric.key]).map(([iso, r]) => ({ iso, name: r.name, v: r.cells[metric.key].v }));
    return {
      animationDurationUpdate: 600,
      grid: { top: 8, left: 8, right: 56, bottom: 8 },
      tooltip: { trigger: "item", formatter: (p: any) => `${p.name}: <b>${fmt(p.value, metric.dec)} ${metric.unit}</b>` },
      xAxis: { type: "value", scale: metric.key !== "gdp_usd", splitLine: { show: false }, axisLabel: { show: false } },
      yAxis: { type: "category", inverse: true, data: xs.map((x) => x.name), axisLabel: { color: pal.muted, fontSize: 11 } },
      series: [{
        type: "bar", barWidth: 10, data: xs.map((x) => ({ value: x.v, name: x.name, itemStyle: { color: x.iso === "COL" ? pal.brand : pal.grey, borderRadius: [0, 4, 4, 0] } })),
        label: { show: true, position: "right", color: pal.muted, fontSize: 11, formatter: (p: any) => fmt(p.value, metric.dec) },
      }],
    };
  }, [rows, metric, pal.brand, pal.grey, pal.muted]);

  const shade = (m: Metric, iso: string) => {
    const r = ranks[m.key]?.[iso], n = ranks[m.key]?.__n;
    if (!r || !n || !m.better) return undefined;
    const k = 1 - (r - 1) / Math.max(1, n - 1); // 1 = mejor
    return { background: `color-mix(in srgb, var(--brand) ${Math.round(6 + k * 30)}%, transparent)` };
  };

  return (
    <div className="mod compare">
      <Pane title="Colombia frente a la región" meta={`Último dato disponible por país · proyecciones FMI ${projYear}`} className="matrix-pane">
        <div className="tbl-wrap">
          <table className="matrix">
            <thead>
              <tr>
                <th>País</th>
                {METRICS.map((m) => (
                  <th key={m.key} className={`r ${m.key === metric.key ? "on" : ""}`}>
                    <button onClick={() => set({ m: m.key })} title={`Ordenar por ${m.label}`}>
                      {m.label}<span className="unit">{m.unit}{m.src === "weo" ? ` ${projYear}` : ""}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([iso, r]) => (
                <tr key={iso} className={iso === "COL" ? "focus" : ""}>
                  <td className="nowrap"><i className="dot" style={{ background: countryColor(iso) }} />{r.name}</td>
                  {METRICS.map((m) => {
                    const c = r.cells[m.key];
                    return (
                      <td key={m.key} className={`r num ${m.key === metric.key ? "on" : ""}`} style={shade(m, iso)}
                        title={c ? `${r.name} · ${m.label}: ${fmt(c.v, m.dec)} ${m.unit} (${c.year}) · puesto ${ranks[m.key][iso]} de ${ranks[m.key].__n}` : "sin dato"}>
                        {c ? fmt(c.v, m.dec) : "—"}
                        {c && m.src === "wb" && c.year < (wb.data?.rows.reduce((a: number, x: Row) => Math.max(a, x.year), 0) ?? 0) && <sup>{String(c.year).slice(2)}</sup>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">Más intenso = mejor posición en la región (cuando la dirección es clara). Superíndice = año del dato si es anterior. Clic en una columna para ordenar y ver su distribución.</p>
      </Pane>
      <Pane title={metric.label} meta={`${metric.unit}${metric.src === "weo" ? ` · FMI ${projYear}` : ""} · puesto de Colombia: ${ranks[metric.key]?.COL ?? "—"} de ${ranks[metric.key]?.__n ?? "—"}`} className="dist-pane">
        <EChart option={dist} className="dist-chart" transition />
      </Pane>
    </div>
  );
}
