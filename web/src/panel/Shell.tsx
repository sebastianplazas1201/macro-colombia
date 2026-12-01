import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { ago, Row, useIndicators, useMeta } from "../api";
import { NEUTRAL, STATIC } from "../static";
import { countryColor } from "../theme/echarts";
import { ALL_COUNTRIES, RANGES, usePanelState } from "./data";

export const MODULES: { to: string; label: string; key: string; icon: string; hint: string }[] = [
  { to: "/", label: "Monitor", key: "1", icon: "M3 12h4l3-8 4 16 3-8h4", hint: "Lista de vigilancia y señales" },
  { to: "/series", label: "Series", key: "2", icon: "M3 17l5-5 4 3 8-9M3 21h18", hint: "Mesa de trabajo con cualquier indicador" },
  { to: "/comparar", label: "Comparar", key: "3", icon: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z", hint: "Matriz país × indicador" },
  { to: "/proyecciones", label: "Proyecciones", key: "4", icon: "M3 18l6-6 4 4 8-8M15 8h6v6", hint: "FMI World Economic Outlook" },
  { to: "/fuentes", label: "Fuentes", key: "5", icon: "M4 6h16M4 12h16M4 18h10", hint: "Estado, bitácora y actualización manual" },
  { to: "/historia", label: "Historia", key: "6", icon: "M5 4h10l4 4v12H5zM9 12h6M9 16h6", hint: "Relato guiado para presentar" },
];

function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}

export function Rail() {
  return (
    <nav className="apprail" aria-label="Módulos">
      <NavLink to="/" className="apprail-logo" aria-label="Inicio" title={NEUTRAL ? "Macro Colombia" : "Espacio reservado para el logo oficial (portal de marca)"}>{NEUTRAL ? "MC" : "LOGO"}</NavLink>
      {MODULES.map((m) => (
        <NavLink key={m.to} to={m.to} end={m.to === "/"} title={`${m.hint} · tecla ${m.key}`}>
          <Icon d={m.icon} /><span>{m.label}</span>
        </NavLink>
      ))}
      <div className="grow" />
      <NavLink to="/metodologia" title="Metodología y fuentes"><Icon d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v.01M11 12h1v5h1" /><span>Método</span></NavLink>
    </nav>
  );
}

export function TopBar({ live, onPalette, themeToggle }: { live: boolean; onPalette: () => void; themeToggle: React.ReactNode }) {
  const { countries, toggleCountry, range, set } = usePanelState();
  const loc = useLocation();
  const meta = useMeta();
  const showFilters = !["/historia", "/metodologia", "/fuentes", "/comparar"].includes(loc.pathname);
  const mod = MODULES.find((m) => (m.to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(m.to)));
  return (
    <header className="topbar">
      <div className="tb-title">
        <b>Macro Colombia</b>
        <span>{mod?.label ?? "Metodología"}</span>
      </div>
      <button className="cmdk" onClick={onPalette} aria-label="Buscar (Ctrl o Cmd + K)">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        Buscar indicador o módulo<kbd>⌘K</kbd>
      </button>
      {showFilters && (
        <div className="filters">
          <div className="chips" role="group" aria-label="Países">
            {ALL_COUNTRIES.filter(([c]) => c !== "LCN").map(([c, n]) => (
              <button key={c} aria-pressed={countries.includes(c)} disabled={c === "COL"} onClick={() => toggleCountry(c)} title={n}>
                <i style={{ background: countryColor(c) }} />{c}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Horizonte">
            {RANGES.map(([k, l]) => <button key={k} aria-pressed={range === k} onClick={() => set({ r: k === "10" ? null : k })}>{l}</button>)}
          </div>
        </div>
      )}
      <div className="grow" />
      <span className={`livepill ${live ? "" : "off"}`} title={meta.data?.publication.published_at ?? ""}>
        <i />{STATIC ? "Se actualiza cada hora" : live ? "En vivo" : "Sin conexión"} · {ago(meta.data?.publication.published_at)}
      </span>
      {themeToggle}
    </header>
  );
}

/** Paleta de comandos: módulos e indicadores del catálogo; Enter abre el indicador en Series. */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const nav = useNavigate();
  const loc = useLocation();
  const cat = useIndicators();
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQ(""); setI(0); setTimeout(() => inp.current?.focus(), 0); } }, [open]);
  const items = useMemo(() => {
    const keep = new URLSearchParams(loc.search);
    const c = keep.get("c"), r = keep.get("r");
    const extra = `${c ? `&c=${c}` : ""}${r ? `&r=${r}` : ""}`;
    const mods = MODULES.map((m) => ({ kind: "Módulo", label: m.label, sub: m.hint, go: m.to + (extra ? `?${extra.slice(1)}` : "") }));
    const inds = (cat.data ?? []).filter((x: Row) => !x.indicator_id.endsWith("_NOM") && x.indicator_id !== "WEO_LAST_ACTUAL")
      .map((x: Row) => ({ kind: x.topic, label: x.indicator_name, sub: `${x.indicator_id} · ${x.source_id} · ${x.countries > 1 ? `${x.countries} países` : "Colombia"}`, go: `/series?i=${x.indicator_id}${extra}` }));
    const all = [...mods, ...inds];
    const t = q.trim().toLowerCase();
    return (t ? all.filter((x) => `${x.label} ${x.sub} ${x.kind}`.toLowerCase().includes(t)) : all).slice(0, 12);
  }, [cat.data, q, loc.search]);
  if (!open) return null;
  const go = (k: number) => { const x = items[k]; if (x) { nav(x.go); onClose(); } };
  return (
    <div className="pal-bg" onMouseDown={onClose}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Buscar" onMouseDown={(e) => e.stopPropagation()}>
        <input ref={inp} autoFocus value={q} placeholder="Inflación, TRM, construcción, desempleo…" onChange={(e) => { setQ(e.target.value); setI(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
            if (e.key === "Enter") go(i);
            if (e.key === "Escape") onClose();
          }} />
        <ul>
          {items.map((x, k) => (
            <li key={x.go + k} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onClick={() => go(k)}>
              <em>{x.kind}</em><b>{x.label}</b><span>{x.sub}</span>
            </li>
          ))}
          {!items.length && <li className="none">Sin resultados</li>}
        </ul>
        <footer><kbd>↑↓</kbd> moverse <kbd>Enter</kbd> abrir <kbd>Esc</kbd> cerrar · teclas <kbd>1</kbd>–<kbd>6</kbd> cambian de módulo</footer>
      </div>
    </div>
  );
}

/** Atajos globales: ⌘K / Ctrl+K / «/» abren la paleta; 1–6 cambian de módulo (fuera de campos de texto). */
export function useShortcuts(openPalette: () => void) {
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); openPalette(); return; }
      const m = MODULES.find((x) => x.key === e.key);
      if (m) {
        const p = new URLSearchParams(loc.search), keep = new URLSearchParams();
        ["c", "r"].forEach((k) => p.get(k) && keep.set(k, p.get(k)!));
        nav(m.to + (keep.toString() ? `?${keep}` : ""));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav, loc.search, openPalette]);
}

export function StatusBar() {
  const meta = useMeta();
  const srcs = meta.data?.sources ?? [];
  return (
    <footer className="statusbar">
      {srcs.map((s) => <span key={s.source_id} className={`sb-src ${s.status}`} title={`${s.source_name} · última publicación ${ago(s.last_release_at)}`}><i />{s.source_id}</span>)}
      <span className="grow" />
      <span>Fuentes: Banco Mundial y OCDE (CC BY 4.0), BIS, FMI, datos.gov.co · cada cifra enlaza a su publicación</span>
      {meta.data?.publication.dagster_run_id && <span className="mono">run {String(meta.data.publication.dagster_run_id).slice(0, 8)}</span>}
    </footer>
  );
}
