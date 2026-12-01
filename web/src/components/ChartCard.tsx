import * as echarts from "echarts";
import { ReactNode, useEffect, useRef } from "react";
import { Provenance } from "../api";
import { baseOption } from "../theme/echarts";
import { useDrawer } from "./Drawers";

export type Lineage = (seriesName: string, xValue: string) => { indicator: string; country: string; period: string } | null;

/** Tarjeta de gráfico: título, botón «Fuente» con las releases, y clic en un punto → linaje de ese dato. */
export function ChartCard({ title, sub, provenance, option, tall, lineage, children, actions, note }: {
  title: string; sub?: string; provenance?: Provenance[]; option?: any; tall?: boolean; lineage?: Lineage;
  children?: ReactNode; actions?: ReactNode; note?: ReactNode;
}) {
  const { open } = useDrawer();
  return (
    <section className="card">
      <div className="card-head">
        <div className="grow">
          <h3>{title}</h3>
          {sub && <div className="sub">{sub}</div>}
        </div>
        {actions}
        {provenance && provenance.length > 0 && (
          <button className="src-btn" onClick={() => open({
            kind: "source", title, provenance,
            lineageHint: lineage ? "Haga clic en un punto del gráfico para ver la historia completa de ese dato." : undefined,
          })}>Fuente</button>
        )}
      </div>
      {option && <EChart option={option} tall={tall} onPoint={lineage ? (s, x) => {
        const q = lineage(s, x);
        if (q) open({ kind: "lineage", q });
      } : undefined} />}
      {children}
      {note && <div className="note">{note}</div>}
    </section>
  );
}

export function EChart({ option, tall, onPoint, transition, className, height, group }: {
  option: any; tall?: boolean; onPoint?: (series: string, x: string) => void; transition?: boolean; className?: string; height?: number | string;
  /** gráficos con el mismo grupo comparten cursor y zoom */ group?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts>();
  const cb = useRef(onPoint);
  cb.current = onPoint;

  useEffect(() => {
    const c = echarts.init(ref.current!, undefined, { renderer: "svg" });
    chart.current = c;
    if (group) { c.group = group; echarts.connect(group); }
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current!);
    c.on("click", (p: any) => cb.current?.(p.seriesName, String(Array.isArray(p.value) ? p.value[0] : p.name)));
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const retheme = () => c.setOption(merge(baseOption(), optRef.current), { notMerge: true });
    mq.addEventListener("change", retheme);
    window.addEventListener("themechange", retheme);
    return () => { ro.disconnect(); mq.removeEventListener("change", retheme); window.removeEventListener("themechange", retheme); c.dispose(); };
  }, []);

  const optRef = useRef(option);
  optRef.current = option;
  useEffect(() => {
    // transition: conserva las series por id y anima el cambio (scrollytelling)
    chart.current?.setOption(merge(baseOption(), option), transition ? { replaceMerge: ["series"] } : { notMerge: true });
  }, [option, transition]);

  return <div ref={ref} className={className ?? `chart${tall ? " tall" : ""}`} style={{ ...(onPoint ? { cursor: "pointer" } : {}), ...(height ? { height } : {}) }} />;
}

// Fusión superficial por eje/leyenda: lo específico del gráfico manda sobre la base
function merge(base: any, o: any) {
  const out: any = { ...base, ...o };
  for (const k of ["grid", "tooltip", "legend", "textStyle"]) if (o[k] && !Array.isArray(o[k])) out[k] = { ...base[k], ...o[k] };
  for (const k of ["xAxis", "yAxis"]) {
    if (!o[k]) continue;
    out[k] = Array.isArray(o[k]) ? o[k].map((a: any) => ({ ...base[k], ...a })) : { ...base[k], ...o[k] };
  }
  return out;
}
