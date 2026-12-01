import { ReactNode } from "react";
import { Pt } from "./data";

/** Mini serie en SVG (cientos en pantalla sin costo de un gráfico completo). */
export function Spark({ pts, w = 112, h = 28, band }: { pts: Pt[]; w?: number; h?: number; band?: [number, number] }) {
  if (pts.length < 2) return <svg width={w} height={h} aria-hidden />;
  const vs = pts.map((p) => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (band) { lo = Math.min(lo, band[0]); hi = Math.max(hi, band[1]); }
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad; hi += pad;
  const x = (i: number) => (i / (pts.length - 1)) * (w - 4) + 2;
  const y = (v: number) => h - 2 - ((v - lo) / (hi - lo)) * (h - 4);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  return (
    <svg width={w} height={h} className="spark" aria-hidden>
      {band && <rect x={0} width={w} y={y(band[1])} height={y(band[0]) - y(band[1])} className="spark-band" />}
      <path d={d} className="spark-line" />
      <circle cx={x(pts.length - 1)} cy={y(pts.at(-1)!.v)} r={2.5} className="spark-dot" />
    </svg>
  );
}

/** Dónde está el último dato dentro de su rango histórico (mín–máx) y su percentil. */
export function RangeBar({ min, max, v, pct }: { min?: number; max?: number; v?: number; pct?: number }) {
  if (min == null || max == null || v == null) return null;
  const k = max === min ? 0.5 : (v - min) / (max - min);
  return (
    <div className="rangebar" title={`Percentil ${Math.round(pct ?? 0)} de su historia`}>
      <div className="rb-track"><i style={{ left: `${k * 100}%` }} /></div>
      <span>p{Math.round(pct ?? 0)}</span>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([k, l]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

/** Módulo del panel: cabecera fina con título y acciones, sin tarjetas con sombra. */
export function Pane({ title, meta, actions, children, className = "", id }: {
  title: ReactNode; meta?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string;
}) {
  return (
    <section className={`pane ${className}`} id={id}>
      <header className="pane-h">
        <h2>{title}</h2>
        {meta && <span className="pane-meta">{meta}</span>}
        <div className="grow" />
        {actions}
      </header>
      <div className="pane-b">{children}</div>
    </section>
  );
}
