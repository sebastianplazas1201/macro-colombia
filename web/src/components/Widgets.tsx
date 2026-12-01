import { ReactNode } from "react";
import { ago, fmt, fmtMonth, fmtQuarter, Kpi, useMeta } from "../api";

const STATUS: Record<string, string> = { al_dia: "Al día", atrasado: "Atrasado", sin_datos: "Sin datos" };

export function FreshBadge({ sourceId }: { sourceId: string }) {
  const { data } = useMeta();
  const s = data?.sources.find((x) => x.source_id === sourceId);
  if (!s) return null;
  return (
    <span className={`badge ${s.status}`} title={`Última verificación ${ago(s.last_successful_check)} · SLA ${s.sla_hours} h`}>
      {STATUS[s.status] ?? s.status} · {ago(s.last_release_at)}
    </span>
  );
}

const periodLabel = (k: Kpi) =>
  k.key === "gdp_growth" ? fmtQuarter(k.period) : k.key === "fdi" ? k.period.slice(0, 4) :
  k.key === "trm" ? new Date(k.period + "T12:00:00").toLocaleDateString("es-CO", { dateStyle: "medium" }) : fmtMonth(k.period);

export function KpiCard({ k, onSource }: { k: Kpi; onSource: () => void }) {
  const dec = k.unit === "COP" ? 0 : k.unit === "índice" ? 1 : k.unit === "USD mm" ? 1 : 2;
  let tone = "neutral";
  if (k.change != null && k.good && k.good !== "neutral" && Math.abs(k.change) > 1e-9)
    tone = (k.change > 0) === (k.good === "up") ? "good" : "bad";
  const arrow = k.change == null ? "" : k.change > 0 ? "▲" : k.change < 0 ? "▼" : "■";
  return (
    <div className="card kpi">
      <div className="label">{k.label}</div>
      <div className="value num">
        {k.unit === "COP" ? "$" : ""}{fmt(k.value, dec)}
        <span className="unit">{k.unit === "COP" ? "" : k.unit === "USD mm" ? "mil mm USD" : k.unit === "índice" ? "" : "%"}</span>
      </div>
      <div className="row">
        <span className={`chg ${tone}`}>
          {k.change != null ? `${arrow} ${fmt(Math.abs(k.change), k.change_unit === "%" ? 1 : 2)} ${k.change_unit === "pts" ? "pts" : k.change_unit} a/a` : " "}
        </span>
        <span className="muted">{periodLabel(k)}</span>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <FreshBadge sourceId={k.source_id} />
        <button className="src-btn" onClick={onSource}>Fuente</button>
      </div>
    </div>
  );
}

export function PageHead({ title, accent, children }: { title: string; accent?: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <h1>{title} {accent && <span className="accent">{accent}</span>}</h1>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Loading({ q, children }: { q: { isLoading: boolean; error: unknown }; children: () => ReactNode }) {
  if (q.isLoading) return <div className="state">Cargando datos…</div>;
  if (q.error) return <div className="state err">No se pudieron cargar los datos: {(q.error as Error).message}</div>;
  return <>{children()}</>;
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group">
      {options.map(([v, l]) => <button key={v} className={v === value ? "on" : ""} onClick={() => onChange(v)} aria-pressed={v === value}>{l}</button>)}
    </div>
  );
}
