import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJSON } from "../api";
import { STATIC, workflowUrl } from "../static";

/** Índice del paso de texto que está en el centro de la pantalla (scrollytelling).
 *  Observa cada paso en cuanto se monta (los pasos pueden aparecer después de cargar los datos). */
export function useActiveStep(_count: number) {
  const [active, setActive] = useState(0);
  const io = useRef<IntersectionObserver | null>(null);
  const els = useRef(new Map<number, HTMLDivElement>());
  if (!io.current && typeof IntersectionObserver !== "undefined") {
    io.current = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i)); }),
      { rootMargin: "-45% 0px -45% 0px" },
    );
  }
  useEffect(() => () => io.current?.disconnect(), []);
  const ref = (i: number) => (el: HTMLDivElement | null) => {
    const prev = els.current.get(i);
    if (prev === el) return;
    if (prev) io.current?.unobserve(prev);
    if (el) { els.current.set(i, el); io.current?.observe(el); } else els.current.delete(i);
  };
  return { active, ref };
}

/** true cuando el elemento entra en pantalla (una sola vez). Ref de callback: sirve aunque el nodo se monte tarde. */
export function useInView<T extends HTMLElement>(threshold = 0.2) {
  const [inView, setInView] = useState(false);
  const io = useRef<IntersectionObserver | null>(null);
  // sin efecto de limpieza: React llama al ref con null al desmontar (y StrictMode no lo desconecta por error)
  const ref = useCallback((el: T | null) => {
    io.current?.disconnect();
    if (!el || inView) return;
    io.current = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setInView(true); io.current?.disconnect(); } }, { threshold });
    io.current.observe(el);
  }, [threshold, inView]);
  return { ref, inView };
}

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Número que cuenta desde 0 hasta su valor cuando aparece. */
export function useCountUp(target: number | undefined, run: boolean, ms = 1600) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (target == null || !run) return;
    if (reduced()) { setV(target); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setV(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // si la pestaña está en segundo plano no hay frames: garantiza el valor final
    const done = window.setTimeout(() => { cancelAnimationFrame(raf); setV(target); }, ms + 150);
    return () => { cancelAnimationFrame(raf); clearTimeout(done); };
  }, [target, run, ms]);
  return v;
}

/** Capítulo visible (para el riel lateral). */
export function useActiveChapter(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: "-40% 0px -55% 0px" },
    );
    ids.forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, [ids]);
  return active;
}

export type RefreshState = "inactivo" | "en_cola" | "procesando" | "listo" | "sin_orquestador" | "fallo";
export interface RefreshStatus { source_id: string; mode: string; state: RefreshState; published_at?: string; last_release_at?: string; request?: { requested_at: string } | null }

/** La «rueda»: pide extraer ya una fuente y sigue el estado hasta que se publica. */
export function useRefresh(source: string) {
  const client = useQueryClient();
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["refresh", source], queryFn: () => getJSON<RefreshStatus>(`/api/refresh/${source}`),
    refetchInterval: polling ? 2500 : false,
  });
  const state = q.data?.state;
  useEffect(() => {
    if (!polling) return;
    if (state === "listo") { setPolling(false); client.invalidateQueries(); }
    if (state === "sin_orquestador" || state === "fallo") setPolling(false);
  }, [state, polling, client]);
  const trigger = async () => {
    setError(null);
    if (STATIC) { const u = workflowUrl(); if (u) window.open(u, "_blank", "noopener"); return; }
    const r = await fetch(`/api/refresh/${source}`, { method: "POST" });
    if (!r.ok) { setError((await r.json().catch(() => ({}))).detail ?? `Error ${r.status}`); return; }
    client.setQueryData(["refresh", source], await r.json());
    setPolling(true);
  };
  const busy = polling && (state === "en_cola" || state === "procesando");
  return { status: q.data, busy, trigger, error };
}
