import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { fmt, fmtDateTime, Provenance, useLineage } from "../api";

type LineageQ = { indicator: string; country: string; period: string };
type DrawerState =
  | { kind: "source"; title: string; provenance: Provenance[]; lineageHint?: string }
  | { kind: "lineage"; q: LineageQ }
  | null;

const Ctx = createContext<{ open: (s: DrawerState) => void }>({ open: () => {} });
export const useDrawer = () => useContext(Ctx);

export function DrawerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DrawerState>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Ctx.Provider value={{ open: setState }}>
      {children}
      {state && (
        <>
          <div className="drawer-bg" onClick={() => setState(null)} />
          <aside className="drawer" role="dialog" aria-modal="true" aria-label="Trazabilidad">
            <div className="drawer-head">
              <h2>{state.kind === "source" ? `Fuente · ${state.title}` : "Linaje del dato"}</h2>
              <button className="x-btn" aria-label="Cerrar" onClick={() => setState(null)}>×</button>
            </div>
            <div className="drawer-body">
              {state.kind === "source" ? <SourceBody {...state} /> : <LineageBody q={state.q} />}
            </div>
          </aside>
        </>
      )}
    </Ctx.Provider>
  );
}

function SourceBody({ provenance, lineageHint }: { provenance: Provenance[]; lineageHint?: string }) {
  return (
    <>
      <p className="small muted" style={{ marginTop: 0 }}>
        Publicaciones (releases) vigentes que alimentan este gráfico. Cada release guarda el archivo crudo original con su
        huella SHA-256, de modo que cualquier cifra puede reconstruirse y auditarse.
      </p>
      {provenance.map((p) => (
        <div className="src-item" key={p.indicator_id}>
          <strong>{p.indicator_name}</strong> <span className="muted small">({p.indicator_id})</span>
          <dl>
            <dt>Fuente</dt><dd>{p.source_name}</dd>
            <dt>Licencia</dt><dd>{p.license}</dd>
            <dt>Release</dt><dd className="mono">{p.release_id}</dd>
            <dt>Extraído</dt><dd>{fmtDateTime(p.extracted_at)}</dd>
            {p.marker && (<><dt>Marca fuente</dt><dd className="mono">{p.marker}</dd></>)}
            <dt>SHA-256</dt><dd className="mono" title={p.sha256}>{p.sha256.slice(0, 16)}…</dd>
            <dt>Original</dt><dd><a href={p.url} target="_blank" rel="noreferrer noopener">Consulta a la fuente ↗</a></dd>
          </dl>
        </div>
      ))}
      {lineageHint && <p className="note">{lineageHint}</p>}
    </>
  );
}

function LineageBody({ q }: { q: LineageQ }) {
  const { data, isLoading, error } = useLineage(q);
  if (isLoading) return <div className="state">Cargando…</div>;
  if (error || !data) return <div className="state err">{(error as Error)?.message ?? "Sin datos"}</div>;
  return (
    <>
      <p style={{ marginTop: 0 }}>
        <strong>{data.indicator?.indicator_name}</strong> · {data.country_iso3} · período {data.period}
        <br />
        <span className="small muted">
          {data.revisions === 0 ? "Sin revisiones: valor tal como se publicó." : `${data.revisions} revisión(es) registradas.`}
        </span>
      </p>
      <h3 style={{ fontSize: 14, margin: "14px 0 8px" }}>Versiones (vintages)</h3>
      <div className="table-wrap">
        <table>
          <thead><tr><th className="r">Valor</th><th>Vigente desde</th><th>Hasta</th><th>Release</th></tr></thead>
          <tbody>
            {data.versions.map((v) => (
              <tr key={v.release_id + v.valid_from}>
                <td className="r num"><strong>{fmt(v.value, 2)}</strong></td>
                <td>{fmtDateTime(v.valid_from)}</td>
                <td>{v.valid_to ? fmtDateTime(v.valid_to) : <span className="badge al_dia">vigente</span>}</td>
                <td className="mono">{v.release_id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.versions.at(-1) && (
        <div className="src-item" style={{ marginTop: 12 }}>
          <dl>
            <dt>Fuente</dt><dd>{data.versions.at(-1)!.source_name}</dd>
            <dt>Archivo crudo</dt><dd className="mono">{data.versions.at(-1)!.raw_path}</dd>
            <dt>SHA-256</dt><dd className="mono">{String(data.versions.at(-1)!.sha256).slice(0, 24)}…</dd>
            <dt>Original</dt><dd><a href={data.versions.at(-1)!.source_url} target="_blank" rel="noreferrer noopener">Consulta ↗</a></dd>
          </dl>
        </div>
      )}
      <h3 style={{ fontSize: 14, margin: "16px 0 8px" }}>Checks de calidad de la release</h3>
      <table>
        <tbody>
          {data.quality_checks.map((c) => (
            <tr key={c.check_name}>
              <td>{c.check_name}</td>
              <td><span className={`badge ${c.status === "ok" ? "al_dia" : c.severity === "error" ? "error" : "atrasado"}`}>{c.status}</span></td>
              <td className="small muted">{c.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 style={{ fontSize: 14, margin: "16px 0 10px" }}>Recorrido del dato</h3>
      <ol className="steps">
        {data.pipeline.map((s) => <li key={s.step}><strong>{s.step}</strong><br /><span className="muted">{s.detail}</span></li>)}
      </ol>
    </>
  );
}
