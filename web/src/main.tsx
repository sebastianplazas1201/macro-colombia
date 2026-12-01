import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Component, ReactNode, StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { fmt, getJSON, useKpis } from "./api";
import { AUTH, login, logout, NEUTRAL, resume, STATIC } from "./static";
import { Assistant } from "./components/Assistant";
import { DrawerProvider } from "./components/Drawers";
import { Metodologia } from "./pages";
import { Compare } from "./panel/Compare";
import { Monitor } from "./panel/Monitor";
import { Projections, Sources } from "./panel/Ops";
import { Series } from "./panel/Series";
import { CommandPalette, Rail, StatusBar, TopBar, useShortcuts } from "./panel/Shell";
import { Story } from "./story/Story";
import "./theme/app.css";
import "./theme/story.css";
import "./theme/panel.css";

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000, refetchOnWindowFocus: false, retry: 1 } } });

/** /api/events: cuando el pipeline publica un snapshot nuevo, refresca todo sin recargar. */
function useLiveUpdates() {
  const client = useQueryClient();
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (STATIC) {
      // sin servidor: revisa cada 5 min si GitHub Actions publicó un snapshot nuevo
      setLive(true);
      let last: string | undefined;
      const tick = async () => {
        try {
          // cada hora se republica aunque nada cambie: solo avisa si cambiaron las releases publicadas
          const m = await getJSON<{ publication: { releases?: Record<string, unknown> } }>("/api/meta");
          const t = JSON.stringify(m.publication.releases ?? {});
          if (last && t && t !== last) { client.invalidateQueries(); setToast("Llegó una publicación nueva: las cifras ya están actualizadas"); setTimeout(() => setToast(null), 6000); }
          last = t;
        } catch { /* sin red: se reintenta */ }
      };
      tick();
      const id = setInterval(tick, 5 * 60_000);
      return () => clearInterval(id);
    }
    const es = new EventSource("/api/events");
    es.addEventListener("hello", () => setLive(true));
    es.addEventListener("publication", () => {
      client.invalidateQueries();
      setToast("Llegó una publicación nueva: las cifras ya están actualizadas");
      setTimeout(() => setToast(null), 6000);
    });
    es.onerror = () => setLive(false);
    return () => es.close();
  }, [client]);
  return { live, toast };
}

function ThemeToggle() {
  const [t, setT] = useState<string>(() => { try { return localStorage.getItem("theme") ?? "auto"; } catch { return "auto"; } });
  useEffect(() => {
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("theme", t); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event("themechange"));
  }, [t]);
  const next = t === "auto" ? "light" : t === "light" ? "dark" : "auto";
  return <button className="theme-btn" onClick={() => setT(next)} title="Cambiar tema" aria-label="Cambiar tema">{t === "dark" ? "☾" : t === "light" ? "☀" : "◐"}</button>;
}

/** Cinta en vivo con las últimas cifras (como un tablero de bolsa). */
function Ticker() {
  const k = useKpis();
  const items = k.data?.items ?? [];
  if (!items.length) return null;
  const fmtK = (v: number, unit: string) => (unit === "COP" ? `$${fmt(v, 0)}` : unit === "USD mm" ? `${fmt(v, 1)} mil mm USD` : unit === "índice" ? fmt(v, 1) : `${fmt(v, 2)} %`);
  const row = items.map((i) => (
    <span key={i.key}>
      {i.label}: <b>{fmtK(i.value, i.unit)}</b>{" "}
      {i.change != null && <span className={i.change >= 0 ? "up" : "down"}>{i.change >= 0 ? "▲" : "▼"} {fmt(Math.abs(i.change), 2)}{i.change_unit === "%" ? " %" : ` ${i.change_unit}`}</span>}
    </span>
  ));
  return (
    <div className="ticker" aria-label="Últimas cifras">
      <div className="live"><i /> EN VIVO</div>
      <div className="track">{row}{row}</div>
    </div>
  );
}

function Shell() {
  const { live, toast } = useLiveUpdates();
  const loc = useLocation();
  const [pal, setPal] = useState(false);
  const openPal = useCallback(() => setPal(true), []);
  useShortcuts(openPal);
  useEffect(() => { if (!loc.hash) window.scrollTo(0, 0); }, [loc.pathname, loc.hash]);
  const story = loc.pathname === "/historia";
  return (
    <div className={`app${story ? " is-story" : ""}`}>
      <Rail />
      <div className="app-main">
        <TopBar live={live} onPalette={openPal} themeToggle={<><ThemeToggle />{AUTH && <button className="theme-btn" onClick={logout} title="Cerrar sesión">Salir</button>}</>} />
        {story && <Ticker />}
        <Routes>
          <Route path="/" element={<Safe><Monitor /></Safe>} />
          <Route path="/series" element={<Safe><Series /></Safe>} />
          <Route path="/comparar" element={<Safe><Compare /></Safe>} />
          <Route path="/proyecciones" element={<Safe><Projections /></Safe>} />
          <Route path="/fuentes" element={<Safe><Sources /></Safe>} />
          <Route path="/historia" element={<Story />} />
          <Route path="/metodologia" element={<main><Metodologia /></main>} />
          {/* rutas anteriores: se conservan para enlaces ya compartidos */}
          <Route path="/explorar/*" element={<Navigate to="/series" replace />} />
          <Route path="*" element={<main><div className="state">Página no encontrada</div></main>} />
        </Routes>
        {story ? (
          <footer>
            Fuentes: Banco Mundial (CC BY 4.0), BIS, OCDE (CC BY 4.0, cuentas nacionales DANE), FMI (World Economic Outlook) y
            datos.gov.co (TRM, Superfinanciera). Cada cifra enlaza a su publicación de origen. Versión de demostración interna.
          </footer>
        ) : <StatusBar />}
      </div>
      <CommandPalette open={pal} onClose={() => setPal(false)} />
      {!STATIC && <Assistant />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** Si un módulo falla, el resto del panel sigue funcionando. */
class Safe extends Component<{ children: ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: Error) { return { err: e.message }; }
  render() { return this.state.err ? <div className="state">Este módulo no pudo mostrarse: {this.state.err}</div> : this.props.children; }
}

// En GitHub Pages no hay servidor que redirija rutas: enlaces con # (…/macro-colombia/#/series?…)
const Router = STATIC ? HashRouter : BrowserRouter;

if (NEUTRAL) document.documentElement.setAttribute("data-brand", "neutral");

/** Pantalla de ingreso (solo versión publicada): descifra los datos con usuario y contraseña. */
function Login({ onOk }: { onOk: () => void }) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { if (await login(user, pass, remember)) onOk(); else setErr("Usuario o contraseña incorrectos"); }
    catch (x) { setErr((x as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="login-bg">
      <form className="login" onSubmit={submit}>
        <div className="login-logo" title="Espacio reservado para el logo oficial (portal de marca)">LOGO</div>
        <h1>Macro Colombia</h1>
        <p>Panel macroeconómico de Colombia frente a Sudamérica</p>
        <label>Usuario<input autoComplete="username" autoFocus value={user} onChange={(e) => setUser(e.target.value)} required /></label>
        <label>Contraseña<input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} required /></label>
        <label className="login-rem"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Recordarme en este equipo</label>
        {err && <div className="login-err" role="alert">{err}</div>}
        <button type="submit" disabled={busy}>{busy ? "Verificando…" : "Ingresar"}</button>
      </form>
    </div>
  );
}

function Gate() {
  const [ok, setOk] = useState<boolean | null>(AUTH ? null : true);
  useEffect(() => { if (AUTH) resume().then(setOk); }, []);
  if (ok === null) return <div className="login-bg"><div className="state">Cargando…</div></div>;
  if (!ok) return <Login onOk={() => setOk(true)} />;
  return (
    <QueryClientProvider client={qc}>
      <Router>
        <DrawerProvider><Shell /></DrawerProvider>
      </Router>
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gate /></StrictMode>);
