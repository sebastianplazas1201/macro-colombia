/* Modo estático (GitHub Pages): responde las mismas rutas /api/... leyendo los JSON que genera
   api/export_static.py y filtrando en el navegador. Sin servidor, sin claves, sin instalar nada. */
export const STATIC = import.meta.env.VITE_STATIC === "1";
export const NEUTRAL = import.meta.env.VITE_BRAND === "neutral";
export const REPO = (import.meta.env.VITE_REPO as string | undefined) ?? "";
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export const AUTH = STATIC && import.meta.env.VITE_AUTH === "1";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/* ── Ingreso: los datos publicados van cifrados (AES-256-GCM) con una clave derivada de usuario:contraseña
   (PBKDF2-SHA256, ver web/scripts/encrypt-data.mjs). Sin la clave correcta no se pueden leer. ── */
const KEY_STORE = "mc-key";
let dataKey: CryptoKey | null = null;
const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (u: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(u)));
const store = {
  get: () => { try { return sessionStorage.getItem(KEY_STORE) ?? localStorage.getItem(KEY_STORE); } catch { return null; } },
  set: (v: string, remember: boolean) => { try { (remember ? localStorage : sessionStorage).setItem(KEY_STORE, v); } catch { /* sin almacenamiento */ } },
  clear: () => { try { sessionStorage.removeItem(KEY_STORE); localStorage.removeItem(KEY_STORE); } catch { /* sin almacenamiento */ } },
};
const open = async (key: CryptoKey, buf: ArrayBuffer) => {
  const u = new Uint8Array(buf);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12) }, key, u.slice(12));
};
const authInfo = () => fetch(`${BASE}/data/_auth.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => {
  if (!r.ok) throw new Error("No se pudo contactar el sitio");
  return r.json() as Promise<{ iter: number; salt: string; check: string }>;
});
async function verify(key: CryptoKey, check: string) {
  try { return new TextDecoder().decode(await open(key, b64d(check).buffer)) === "macro-colombia-ok"; } catch { return false; }
}

/** Intenta reanudar la sesión guardada. Si la clave ya no sirve (se cambió la contraseña), la borra. */
export async function resume(): Promise<boolean> {
  if (!AUTH) return true;
  const raw = store.get();
  if (!raw) return false;
  try {
    const key = await crypto.subtle.importKey("raw", b64d(raw), "AES-GCM", false, ["decrypt"]);
    if (await verify(key, (await authInfo()).check)) { dataKey = key; return true; }
  } catch { /* clave inválida */ }
  store.clear();
  return false;
}

export async function login(user: string, pass: string, remember: boolean): Promise<boolean> {
  const a = await authInfo();
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${user.trim().toLowerCase()}:${pass}`), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: b64d(a.salt), iterations: a.iter }, base,
    { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
  if (!(await verify(key, a.check))) return false;
  store.set(b64e(await crypto.subtle.exportKey("raw", key)), remember);
  dataKey = key;
  return true;
}

export function logout() { store.clear(); dataKey = null; cache.clear(); location.reload(); }

const cache = new Map<string, Promise<Any>>();
const load = (file: string, fresh = false) => {
  if (fresh) cache.delete(file);
  if (!cache.has(file)) {
    cache.set(file, fetch(`${BASE}/data/${file}${fresh ? `?t=${Date.now()}` : ""}`, { cache: fresh ? "no-store" : "default" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Sin datos (${r.status})`);
        if (!AUTH) return r.json();
        if (!dataKey) throw new Error("Sesión cerrada");
        try { return JSON.parse(new TextDecoder().decode(await open(dataKey, await r.arrayBuffer()))); }
        catch { throw new Error("Los datos se publicaron con otra contraseña: vuelve a ingresar"); }
      })
      .catch((e) => { cache.delete(file); throw e; }));
  }
  return cache.get(file)!;
};

const YEAR_VIEWS = new Set(["gdp_region", "fdi", "weo"]);

export async function staticGet(path: string): Promise<Any> {
  const u = new URL(path, "http://x");
  const p = u.pathname.replace(/^\/api/, "");
  const q = (k: string) => u.searchParams.get(k) ?? undefined;
  const countries = q("countries")?.split(",").filter(Boolean);

  if (p === "/meta") {
    // la página puede llevar horas abierta: meta siempre fresco para detectar publicaciones nuevas
    const m = await load("meta.json", true);
    return m;
  }
  if (p === "/kpis") return load("kpis.json");
  if (p === "/indicators") return load("indicators.json");
  if (p === "/countries") return load("countries.json");
  if (p === "/releases") return (await load("releases.json")).slice(0, Number(q("limit") ?? 50));
  if (p === "/chat/status") return { available: false, reason: "El asistente funciona solo en la versión local (requiere una clave privada)." };
  if (p.startsWith("/refresh")) return { source_id: p.split("/")[2], mode: "static", state: "inactivo", request: null };

  if (p.startsWith("/views/")) {
    const name = p.split("/")[2];
    const v = await load(`views/${name}.json`);
    const tcol = YEAR_VIEWS.has(name) ? "year" : "period";
    const start = q("start"), end = q("end");
    const key = (r: Any) => (tcol === "year" ? Number(r.year) : String(r.period));
    const s = start && (tcol === "year" ? Number(start.slice(0, 4)) : start);
    const e = end && (tcol === "year" ? Number(end.slice(0, 4)) : end);
    const rows = v.rows.filter((r: Any) =>
      (!countries || r.country_iso3 == null || countries.includes(r.country_iso3)) &&
      (!s || key(r) >= s) && (!e || key(r) <= e));
    return { ...v, rows };
  }
  if (p === "/series") {
    const rows = await load(`series/${q("indicator")}.json`);
    const start = q("start"), end = q("end");
    return rows.filter((r: Any) => (!countries || countries.includes(r.country_iso3)) &&
      (!start || r.period >= start) && (!end || r.period <= end)).slice(0, Number(q("limit") ?? 5000));
  }
  if (p === "/lineage") {
    const ind = q("indicator")!, country = q("country")!, period = q("period")!.slice(0, 10);
    const L = await load(`lineage/${ind}.json`);
    const pts: Any[] = L.points[`${country}|${period}`] ?? [];
    if (!pts.length) throw new Error("No existe ese dato");
    const versions = pts.map(([value, release_id, valid_from, valid_to, is_current, source_marker]) => {
      const r = L.releases[release_id] ?? {};
      return { value, release_id, valid_from, valid_to, is_current, source_marker, source_url: r.source_url,
        extracted_at: r.extracted_at, sha256: r.sha256, raw_path: r.raw_path, source_name: r.source_name, dataset_title: r.dataset_title };
    });
    return {
      indicator: L.indicator, country_iso3: country, period, versions, revisions: Math.max(0, versions.length - 1),
      quality_checks: L.checks[versions.at(-1)!.release_id] ?? [],
      pipeline: [
        { step: "Fuente", detail: L.indicator?.source_name ?? null },
        { step: "Bronze", detail: "Crudo inmutable guardado con SHA-256 (raw_path)" },
        { step: "Silver", detail: "Parser + contrato de datos pandera (parquet por release)" },
        { step: "Warehouse", detail: "core.observation_vintage (SCD2) + reglas DQ por release" },
        { step: "dbt", detail: "staging.stg_observation → marts.fact_observation → analytics.*" },
        { step: "Publicación", detail: "Snapshot validado (checks bloqueantes), exportado a esta página por GitHub Actions" },
      ],
    };
  }
  throw new Error(`Ruta no disponible en la versión estática: ${p}`);
}

/** Enlace para pedir una actualización en la versión publicada (ejecuta el workflow en GitHub). */
export const workflowUrl = () => (REPO ? `https://github.com/${REPO}/actions/workflows/publicar.yml` : "");
