import { Component, ReactNode, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ago, fmt, fmtMonth, fmtQuarter, Provenance, Row, useKpis, useMeta, useView } from "../api";
import { EChart } from "../components/ChartCard";
import { useDrawer } from "../components/Drawers";
import { countryColor, palette } from "../theme/echarts";
import { STATIC } from "../static";
import { useActiveChapter, useActiveStep, useCountUp, useInView, useRefresh } from "./hooks";

const CHAPTERS: [string, string][] = [
  ["inicio", "Hoy"], ["dinero", "El precio del dinero"], ["bolsillo", "Tu bolsillo"], ["vecindario", "El vecindario"],
  ["motor", "Qué mueve la economía"], ["peso", "El peso y la inversión"], ["animo", "El ánimo"], ["futuro", "Lo que viene"],
  ["como", "Cómo lo sabemos"],
];
const SA = ["COL", "ARG", "BOL", "BRA", "CHL", "ECU", "GUY", "PRY", "PER", "SUR", "URY", "VEN"];
const PEERS = ["BRA", "CHL", "PER", "MEX"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const monthLong = (iso: string) => `${MONTHS_LONG[+iso.slice(5, 7) - 1]} de ${iso.slice(0, 4)}`;
const ord = (n: number) => `${n}.ª`;
const pctf = (v: number | null | undefined, d = 1) => `${fmt(v, d)} %`;
const cop = (v: number) => `$${fmt(v, 0)}`;

function SourceNote({ label, provenance }: { label: string; provenance?: Provenance[] }) {
  const { open } = useDrawer();
  return (
    <span className="src-note">
      Fuente: {label}.{" "}
      {provenance && provenance.length > 0 && <button onClick={() => open({ kind: "source", title: label, provenance })}>Ver publicación y linaje</button>}
    </span>
  );
}

function Reveal({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const { ref, inView } = useInView<HTMLDivElement>(0.15);
  return <div ref={ref} className={`reveal ${inView ? "in" : ""} ${className}`}>{children}</div>;
}

// ======================================================================= PORTADA
function Hero() {
  const kpis = useKpis();
  const trm = useView("trm_monthly", { start: "2019-01-01" });
  const { ref, inView } = useInView<HTMLDivElement>(0.1);
  const k = Object.fromEntries((kpis.data?.items ?? []).map((i) => [i.key, i]));
  const cpi = useCountUp(k.cpi?.value, inView), gdp = useCountUp(k.gdp_growth?.value, inView), rate = useCountUp(k.policy_rate?.value, inView);
  const t = kpis.data?.inflation_target;
  const headline = !k.cpi || !t ? "Colombia, en cifras vivas"
    : k.cpi.value > t.high ? "Los precios en Colombia todavía corren más rápido que la meta"
    : k.cpi.value < t.low ? "La inflación cayó por debajo de la meta" : "La inflación volvió al rango meta";

  const line = useMemo(() => {
    const r = trm.data?.rows ?? [];
    if (r.length < 2) return null;
    const vals = r.map((x) => x.trm_avg as number), min = Math.min(...vals), max = Math.max(...vals);
    const W = 1000, H = 260;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * W, H - 20 - ((v - min) / (max - min)) * (H - 50)]);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
    return { d, area: `${d}L${W},${H}L0,${H}Z`, last: r.at(-1)!, first: r[0], W, H };
  }, [trm.data]);

  return (
    <section className="hero" id="inicio" ref={ref}>
      <div className="kicker">Panorama macro · Colombia frente a Suramérica · {kpis.data ? `publicado ${ago(kpis.data.published_at)}` : "cargando"}</div>
      <h1 style={{ marginTop: 18 }}>{headline}</h1>
      {k.cpi && k.policy_rate && k.gdp_growth && t && (
        <p className="dek">
          La inflación anual llegó a <strong>{pctf(k.cpi.value)}</strong> en {monthLong(k.cpi.period)}
          {k.cpi.value > t.high ? `, ${fmt(k.cpi.value - t.high, 1)} puntos por encima del techo del rango meta. ` : ". "}
          El Banco de la República tiene su tasa en <strong>{pctf(k.policy_rate.value, 2)}</strong> y la economía creció{" "}
          <strong>{pctf(k.gdp_growth.value)}</strong> anual en el {fmtQuarter(k.gdp_growth.period).replace("-", " de ")}.
          Esta página se actualiza sola cada vez que una fuente oficial publica.
        </p>
      )}
      <div className="hero-nums">
        <div className="hero-num"><div className="n">{fmt(cpi, 1)}<small>%</small></div><div className="l">inflación anual · {k.cpi ? fmtMonth(k.cpi.period) : ""}</div></div>
        <div className="hero-num"><div className="n">{fmt(rate, 2)}<small>%</small></div><div className="l">tasa de política del Banco de la República</div></div>
        <div className="hero-num"><div className="n">{fmt(gdp, 1)}<small>%</small></div><div className="l">crecimiento anual del PIB · {k.gdp_growth ? fmtQuarter(k.gdp_growth.period) : ""}</div></div>
      </div>
      {line && (
        <svg className="hero-line" viewBox={`0 0 ${line.W} ${line.H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="heroFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--brand)" stopOpacity=".14" /><stop offset="1" stopColor="var(--brand)" stopOpacity="0" /></linearGradient></defs>
          <path className="a" d={line.area} />
          <path className="l" d={line.d} vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <div className="scroll-cue"><i /> Desliza: la línea es el dólar en Colombia desde {line ? fmtMonth(line.first.period) : "2019"} (hoy {line ? cop(line.last.trm_avg) : ""})</div>
    </section>
  );
}

// ======================================================================= EL PRECIO DEL DINERO
function Money() {
  const q = useView("monetary", { start: "2005-01-01" });
  const { active, ref } = useActiveStep(5);
  const p = palette();
  const d = useMemo(() => {
    const rows = q.data?.rows ?? [];
    const col = rows.filter((r) => r.country_iso3 === "COL" && r.cpi_yoy != null);
    if (!col.length) return null;
    const recent = col.filter((r) => r.period >= "2019-01-01");
    const peak = col.reduce((a, b) => (b.cpi_yoy > a.cpi_yoy ? b : a));
    const before = recent.filter((r) => r.period <= peak.period && r.policy_rate != null);
    const low = before.reduce((a, b) => (b.policy_rate < a.policy_rate ? b : a));
    const after = recent.filter((r) => r.period >= low.period && r.policy_rate != null);
    const top = after.reduce((a, b) => (b.policy_rate > a.policy_rate ? b : a));
    const outside = recent.filter((r) => r.cpi_yoy > 4 || r.cpi_yoy < 2).length;
    const last = col.at(-1)!;
    const cut = rows.filter((r) => r.period === last.period && SA.includes(r.country_iso3) && r.cpi_yoy != null).sort((a, b) => b.cpi_yoy - a.cpi_yoy);
    const rank = cut.findIndex((r) => r.country_iso3 === "COL") + 1;
    const peers = Object.fromEntries(PEERS.map((c) => {
      const m = Object.fromEntries(rows.filter((r) => r.country_iso3 === c).map((r) => [r.period, r.cpi_yoy]));
      return [c, recent.map((r) => m[r.period] ?? null)];
    }));
    const names = Object.fromEntries(rows.map((r) => [r.country_iso3, r.country_name]));
    return { recent, peak, low, top, outside, last, rank, n: cut.length, peers, names };
  }, [q.data]);

  const option = useMemo(() => {
    if (!d) return null;
    const x = d.recent.map((r) => r.period);
    const show = (on: boolean, w = 2.5) => ({ width: on ? w : 0, opacity: on ? 1 : 0 });
    const peerOn = active === 4;
    return {
      animationDurationUpdate: 900,
      legend: { show: false },
      grid: { top: 30, right: 120 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "—" : pctf(v, 2)) },
      xAxis: { type: "category", data: x, boundaryGap: false, axisLabel: { formatter: (s: string) => s.slice(0, 4), interval: 11, color: p.muted } },
      yAxis: { type: "value", min: -6, max: 16, axisLabel: { formatter: (v: number) => `${v} %`, color: p.muted } },
      series: [
        { id: "cpi", name: "Inflación Colombia", type: "line", data: d.recent.map((r) => r.cpi_yoy), showSymbol: false, z: 5,
          lineStyle: { color: p.brand, ...show(true, 3.5) }, itemStyle: { color: p.brand },
          endLabel: { show: true, formatter: () => `Inflación ${pctf(d.last.cpi_yoy)}`, color: p.brand, fontWeight: "bold" },
          markArea: { silent: true, itemStyle: { color: p.brandSoft }, label: { show: true, position: "insideBottomLeft", color: p.muted, fontSize: 11 },
            data: [[{ yAxis: 2, name: "Rango meta 2-4 %" }, { yAxis: 4 }]] },
          markPoint: active >= 1 ? { symbol: "circle", symbolSize: 12, itemStyle: { color: p.brand, borderColor: "#fff", borderWidth: 2 },
            label: { show: true, position: "top", formatter: `Pico: ${pctf(d.peak.cpi_yoy)}`, color: p.ink, fontWeight: "bold" },
            data: [{ coord: [d.peak.period, d.peak.cpi_yoy] }] } : { data: [] } },
        { id: "rate", name: "Tasa BanRep", type: "line", step: "end", data: d.recent.map((r) => r.policy_rate), showSymbol: false,
          lineStyle: { color: p.ink, ...show(active >= 2 && !peerOn) }, itemStyle: { color: p.ink },
          endLabel: { show: active >= 2 && !peerOn, formatter: () => `Tasa ${pctf(d.last.policy_rate, 2)}`, color: p.ink } },
        { id: "real", name: "Tasa real", type: "line", data: d.recent.map((r) => r.real_rate_expost), showSymbol: false,
          lineStyle: { color: p.grey, type: "dashed", ...show(active === 3, 1.5) },
          areaStyle: { color: p.grey, opacity: active === 3 ? 0.12 : 0 } },
        ...PEERS.map((c) => ({ id: c, name: d.names[c], type: "line", data: d.peers[c], showSymbol: false,
          lineStyle: { color: countryColor(c), ...show(peerOn, 1.5) },
          endLabel: { show: peerOn, formatter: () => d.names[c], color: p.muted, fontSize: 11 } })),
      ],
    };
  }, [d, active, p.brand]);

  return (
    <section className="chapter" id="dinero">
      <div className="chapter-head">
        <div className="kicker">Capítulo 1 · Inflación y política monetaria</div>
        <h2>El precio del dinero</h2>
        <p>Cuando los precios suben demasiado rápido, el Banco de la República encarece el crédito para frenarlos. Así se ha jugado esa partida desde 2019.</p>
      </div>
      {d && option && (
        <div className="scrolly">
          <div className="steps-col">
            {[
              <>La meta es que la inflación ronde el <strong>3 %</strong>, con un punto de margen. Desde 2019, Colombia pasó <strong>{d.outside} de {d.recent.length} meses</strong> por fuera de esa franja naranja.</>,
              <>En <strong>{monthLong(d.peak.period)}</strong> la inflación tocó <strong>{pctf(d.peak.cpi_yoy)}</strong>, el punto más alto de toda la serie desde 2005.</>,
              <>El Banco respondió: llevó su tasa de <strong>{pctf(d.low.policy_rate, 2)}</strong> en {monthLong(d.low.period)} a <strong>{pctf(d.top.policy_rate, 2)}</strong> en {monthLong(d.top.period)}. Más intereses, menos gasto, menos presión sobre los precios.</>,
              <>Hoy la tasa está en <strong>{pctf(d.last.policy_rate, 2)}</strong> y la inflación en <strong>{pctf(d.last.cpi_yoy)}</strong>: la tasa real es de <strong>{pctf(d.last.real_rate_expost)}</strong>. {d.last.real_rate_expost > 2 ? "El dinero sigue caro a propósito." : "El freno monetario se ha aflojado."}</>,
              <>¿Y los vecinos? En {monthLong(d.last.period)}, Colombia tenía la <strong>{ord(d.rank)} inflación más alta</strong> entre {d.n} países de Suramérica con dato.</>,
            ].map((t, i) => <div key={i} data-i={i} ref={ref(i)} className={`step ${active === i ? "on" : ""}`}><div>{t}</div></div>)}
          </div>
          <div className="sticky">
            <EChart option={option} transition className="chart-x" onPoint={undefined} />
            <div className="sticky-cap"><span>% anual · mensual</span><SourceNote label="BIS (Banco de Pagos Internacionales)" provenance={q.data?.provenance} /></div>
          </div>
        </div>
      )}
    </section>
  );
}

// ======================================================================= TU BOLSILLO
function Pocket() {
  const q = useView("monetary", { countries: "COL", start: "2005-01-01" });
  const rows = (q.data?.rows ?? []).filter((r) => r.cpi_index != null);
  const years = [...new Set(rows.map((r) => +r.period.slice(0, 4)))];
  const [amount, setAmount] = useState(100000);
  const [year, setYear] = useState(2015);
  const last = rows.at(-1);
  const base = rows.filter((r) => +r.period.slice(0, 4) === year);
  const baseIdx = base.length ? base.reduce((s, r) => s + r.cpi_index, 0) / base.length : null;
  const factor = baseIdx && last ? last.cpi_index / baseIdx : null;
  const { ref, inView } = useInView<HTMLDivElement>(0.3);
  const shown = useCountUp(factor ? amount * factor : undefined, inView, 900);
  return (
    <section className="chapter" id="bolsillo" style={{ borderTop: 0 }}>
      <div className="pocket" ref={ref}>
        <div>
          <div className="kicker" style={{ color: "#fff" }}>Capítulo 2 · Tu bolsillo</div>
          <h2 style={{ marginTop: 10 }}>¿Cuánto vale hoy tu plata de antes?</h2>
          <p>La inflación no es un número abstracto: es lo que tu dinero deja de comprar. Elige un monto y un año.</p>
          <div className="controls">
            <label>Monto (COP)<input type="number" min={1000} step={1000} value={amount} onChange={(e) => setAmount(Math.max(0, +e.target.value))} /></label>
            <label>En el año<select value={year} onChange={(e) => setYear(+e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
          </div>
        </div>
        <div aria-live="polite">
          {factor && last ? (
            <>
              <div className="result">{cop(shown)}</div>
              <div className="result-l">
                es lo que necesitas en {monthLong(last.period)} para comprar lo mismo que {cop(amount)} en {year}.
                Los precios subieron <strong>{pctf((factor - 1) * 100, 0)}</strong>; ese dinero perdió el{" "}
                <strong>{pctf((1 - 1 / factor) * 100, 0)}</strong> de su poder de compra.
              </div>
              <div style={{ marginTop: 16 }}><SourceNote label="BIS, índice de precios al consumidor de Colombia (promedio del año elegido vs. último mes)" provenance={q.data?.provenance} /></div>
            </>
          ) : <div className="result-l">Cargando el índice de precios…</div>}
        </div>
      </div>
    </section>
  );
}

// ======================================================================= EL VECINDARIO (carrera)
function Race() {
  const q = useView("gdp_region");
  const p = palette();
  const data = useMemo(() => {
    const rows = (q.data?.rows ?? []).filter((r) => SA.includes(r.country_iso3) && r.gdp_usd != null);
    const years = [...new Set(rows.map((r) => r.year as number))].sort();
    const by: Record<number, Row[]> = {};
    rows.forEach((r) => (by[r.year] ??= []).push(r));
    return { years, by };
  }, [q.data]);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const { ref, inView } = useInView<HTMLDivElement>(0.4);
  useEffect(() => { if (inView && data.years.length && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true); }, [inView, data.years.length]);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setI((x) => { if (x >= data.years.length - 1) { setPlaying(false); return x; } return x + 1; }), 1100);
    return () => clearInterval(t);
  }, [playing, data.years.length]);
  const year = data.years[i];
  const rows = data.by[year] ?? [];
  const col = rows.find((r) => r.country_iso3 === "COL");
  const first = data.by[data.years[0]]?.find((r) => r.country_iso3 === "COL");
  const lastY = data.years.at(-1)!;
  const last = data.by[lastY]?.find((r) => r.country_iso3 === "COL");
  const names = [...new Set((q.data?.rows ?? []).filter((r) => SA.includes(r.country_iso3)).map((r) => r.country_name as string))];
  const iso = Object.fromEntries((q.data?.rows ?? []).map((r) => [r.country_name, r.country_iso3]));
  const option = useMemo(() => ({
    animationDuration: 0, animationDurationUpdate: 1000, animationEasing: "linear", animationEasingUpdate: "linear",
    grid: { top: 10, left: 8, right: 70, bottom: 10 }, legend: { show: false },
    tooltip: { show: false },
    xAxis: { type: "value", max: "dataMax", axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: "category", data: names, inverse: true, max: 9, animationDuration: 300, animationDurationUpdate: 300,
      axisLabel: { color: p.ink, fontSize: 13 }, axisLine: { show: false } },
    series: [{
      id: "gdp", type: "bar", realtimeSort: true, barCategoryGap: "28%",
      data: names.map((n) => {
        const r = rows.find((x) => x.country_name === n);
        return { value: r ? r.gdp_usd / 1e9 : 0, itemStyle: { color: iso[n] === "COL" ? p.brand : p.line, borderRadius: [0, 3, 3, 0] } };
      }),
      label: { show: true, position: "right", valueAnimation: true, color: p.muted, formatter: (x: any) => `${fmt(x.value, 0)} mil mm` },
    }],
  }), [rows, names.join(), p.brand]);

  return (
    <section className="chapter" id="vecindario">
      <div className="chapter-head">
        <div className="kicker">Capítulo 3 · Colombia en Suramérica</div>
        <h2>Una carrera de 25 años</h2>
        {first && last && (
          <p>En {data.years[0]} la economía colombiana medía {fmt(first.gdp_usd / 1e9, 0)} mil millones de dólares y era la {ord(first.rank_gdp)} de la región.
            En {lastY} mide <strong>{fmt(last.gdp_usd / 1e9, 0)}</strong> y es la <strong>{ord(last.rank_gdp)}</strong>, con el {pctf(last.share_sa_gdp)} del PIB suramericano.</p>
        )}
      </div>
      <div className="race-wrap" ref={ref}>
        <EChart option={option} transition height={440} className="chart" />
        <div>
          <div className="race-year">{year ?? ""}</div>
          {col && <div style={{ fontSize: 16 }}>Colombia: <strong>{ord(col.rank_gdp)}</strong> economía · {fmt(col.gdp_usd / 1e9, 0)} mil millones USD</div>}
          <div className="race-controls">
            <button className="play" onClick={() => { if (i >= data.years.length - 1) setI(0); setPlaying(!playing); }} aria-label={playing ? "Pausar" : "Reproducir"}>{playing ? "❚❚" : "▶"}</button>
            <input type="range" min={0} max={Math.max(0, data.years.length - 1)} value={i} onChange={(e) => { setPlaying(false); setI(+e.target.value); }} aria-label="Año" />
          </div>
          <div style={{ marginTop: 14 }}><SourceNote label="Banco Mundial, PIB en USD corrientes" provenance={q.data?.provenance} /></div>
        </div>
      </div>
    </section>
  );
}

// ======================================================================= QUÉ MUEVE LA ECONOMÍA
const DEM = [["P3HH", "Hogares"], ["P3GOV", "Gobierno"], ["P5", "Inversión"], ["P6", "Exportaciones"], ["P7", "Importaciones"]];

function Engine() {
  const dem = useView("demand_quarterly", { start: "2024-01-01" });
  const sec = useView("sector_quarterly", { start: "2025-01-01" });
  const p = palette();
  const d = useMemo(() => {
    const rows = dem.data?.rows ?? [];
    const last = [...new Set(rows.filter((r) => r.component === "B1GQ" && r.growth_yoy != null).map((r) => r.period))].sort().at(-1);
    if (!last) return null;
    const get = (c: string) => rows.find((r) => r.period === last && r.component === c);
    const gdp = get("B1GQ")!.growth_yoy as number;
    const parts = DEM.map(([c, n]) => ({ n, v: get(c)?.contrib_pp ?? 0 }));
    const other = gdp - parts.reduce((s, x) => s + x.v, 0);
    return { last, gdp, parts: [...parts, { n: "Existencias y otros", v: other }] };
  }, [dem.data]);
  const s = useMemo(() => {
    const rows = sec.data?.rows ?? [];
    const last = [...new Set(rows.filter((r) => r.contrib_pp != null).map((r) => r.period))].sort().at(-1);
    const cut = rows.filter((r) => r.period === last && !["TOTAL", "D21X31"].includes(r.sector_code)).sort((a, b) => b.contrib_pp - a.contrib_pp);
    return cut.length ? { best: cut[0], worst: cut.at(-1)!, growing: cut.filter((r) => r.growth_yoy > 0).length, n: cut.length, last } : null;
  }, [sec.data]);

  const option = useMemo(() => {
    if (!d) return null;
    let acc = 0;
    const base: number[] = [], pos: (number | string)[] = [], neg: (number | string)[] = [];
    d.parts.forEach((x) => {
      const start = acc, end = acc + x.v;
      base.push(Math.min(start, end)); acc = end;
      pos.push(x.v >= 0 ? x.v : "-"); neg.push(x.v < 0 ? -x.v : "-");
    });
    const cats = [...d.parts.map((x) => x.n), "PIB"];
    return {
      legend: { show: false }, grid: { top: 30, bottom: 10 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: (ps: any[]) => {
        const i = ps[0].dataIndex; const v = i < d.parts.length ? d.parts[i].v : d.gdp;
        return `${cats[i]}: ${fmt(v, 2)} ${i < d.parts.length ? "pp" : "%"}`; } },
      xAxis: { type: "category", data: cats, axisLabel: { interval: 0, color: p.ink, fontSize: 12 } },
      yAxis: { type: "value", axisLabel: { formatter: (v: number) => `${fmt(v, 1)}`, color: p.muted } },
      series: [
        { type: "bar", stack: "w", data: [...base, Math.min(0, d.gdp)], itemStyle: { color: "transparent" }, silent: true },
        { type: "bar", stack: "w", data: [...pos, d.gdp >= 0 ? d.gdp : "-"], barMaxWidth: 64,
          itemStyle: { color: (x: any) => (x.dataIndex === cats.length - 1 ? p.ink : p.brand) },
          label: { show: true, position: "top", color: p.ink, fontWeight: "bold", formatter: (x: any) => `+${fmt(x.value, 1)}` } },
        { type: "bar", stack: "w", data: [...neg, d.gdp < 0 ? -d.gdp : "-"], barMaxWidth: 64, itemStyle: { color: p.grey },
          label: { show: true, position: "bottom", color: p.muted, formatter: (x: any) => `−${fmt(x.value, 1)}` } },
      ],
    };
  }, [d, p.brand]);

  return (
    <section className="chapter" id="motor">
      <div className="chapter-head">
        <div className="kicker">Capítulo 4 · Demanda y sectores</div>
        <h2>¿Quién empujó y quién frenó?</h2>
        {d && <p>En el {fmtQuarter(d.last).replace("-", " de ")} el PIB creció <strong>{pctf(d.gdp, 2)}</strong>. Cada barra muestra cuántos puntos sumó o restó cada parte de la economía hasta llegar a ese número.</p>}
      </div>
      {option && (
        <Reveal>
          <EChart option={option} height={380} className="chart" />
          <div style={{ margin: "8px 0 40px" }}><SourceNote label="DANE vía OCDE, cuentas nacionales trimestrales (precios constantes)" provenance={dem.data?.provenance} /></div>
        </Reveal>
      )}
      {s && (
        <Reveal>
          <div className="findings">
            <div className="finding"><div className="n">+{fmt(s.best.contrib_pp, 2)} pp</div><div className="t"><strong>{s.best.sector_name}</strong> fue el sector que más aportó al crecimiento ({pctf(s.best.growth_yoy)} anual).</div></div>
            <div className="finding"><div className="n">{fmt(s.worst.contrib_pp, 2)} pp</div><div className="t"><strong>{s.worst.sector_name}</strong> fue el que más restó ({pctf(s.worst.growth_yoy)} anual).</div></div>
            <div className="finding"><div className="n">{s.growing} de {s.n}</div><div className="t">sectores crecieron frente al mismo trimestre del año anterior.</div></div>
          </div>
          <div style={{ marginTop: 10 }}><SourceNote label={`DANE vía OCDE, valor agregado por ramas, ${fmtQuarter(s.last!)}`} provenance={sec.data?.provenance} /></div>
        </Reveal>
      )}
    </section>
  );
}

// ======================================================================= EL PESO Y LA INVERSIÓN
function Peso() {
  const trm = useView("trm_monthly", { start: "2015-01-01" });
  const fdi = useView("fdi", { countries: "COL" });
  const p = palette();
  const t = useMemo(() => {
    const r = trm.data?.rows ?? [];
    if (!r.length) return null;
    const peak = r.reduce((a, b) => (b.trm_max > a.trm_max ? b : a));
    return { r, peak, last: r.at(-1)!, yago: r.at(-13) };
  }, [trm.data]);
  const f = (fdi.data?.rows ?? []).filter((x) => x.fdi_usd != null);
  const fl = f.at(-1), fp = f.at(-2);
  const option = t && {
    legend: { show: false }, grid: { top: 30, right: 20 },
    tooltip: { trigger: "axis", valueFormatter: (v: number) => cop(v) },
    xAxis: { type: "category", data: t.r.map((x) => x.period), boundaryGap: false, axisLabel: { formatter: (s: string) => s.slice(0, 4), interval: 23, color: p.muted } },
    yAxis: { type: "value", scale: true, axisLabel: { formatter: (v: number) => fmt(v, 0), color: p.muted } },
    series: [{ type: "line", data: t.r.map((x) => x.trm_avg), showSymbol: false, smooth: 0.2, lineStyle: { color: p.brand, width: 2.5 }, itemStyle: { color: p.brand },
      areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: p.brandSoft }, { offset: 1, color: "transparent" }] } },
      markPoint: { symbol: "circle", symbolSize: 10, itemStyle: { color: p.ink }, label: { position: "top", color: p.ink, formatter: `Récord mensual ${cop(t.peak.trm_max)}` },
        data: [{ coord: [t.peak.period, t.peak.trm_avg] }] } }],
  };
  return (
    <section className="chapter" id="peso">
      <div className="proj-grid">
        <div>
          <div className="kicker">Capítulo 5 · Sector externo</div>
          <h2 className="serif" style={{ fontSize: "clamp(32px,4.2vw,56px)", lineHeight: 1.06, marginTop: 10 }}>El dólar y el dinero que llega</h2>
          {t && <p className="big-quote" style={{ marginTop: 26 }}>
            El dólar tocó <span className="hl-strong">{cop(t.peak.trm_max)}</span> en {monthLong(t.peak.period)}. Hoy está en {cop(t.last.trm_close)}
            {t.yago ? `, ${t.last.trm_avg < t.yago.trm_avg ? "más barato" : "más caro"} que hace un año` : ""}.
          </p>}
          {fl && fp && <p style={{ fontSize: 18, color: "var(--ink-muted)", lineHeight: 1.55, marginTop: 24 }}>
            La inversión extranjera directa sumó <strong style={{ color: "var(--ink)" }}>{fmt(fl.fdi_usd / 1e9, 1)} mil millones de dólares</strong> en {fl.year},
            un {fl.fdi_usd < fp.fdi_usd ? "descenso" : "aumento"} de {pctf(Math.abs(100 * (fl.fdi_usd / fp.fdi_usd - 1)), 0)} frente a {fp.year}.{" "}
            <SourceNote label="Banco Mundial" provenance={fdi.data?.provenance} />
          </p>}
        </div>
        <Reveal>
          {option && <EChart option={option} height={420} className="chart" />}
          <SourceNote label="Superfinanciera vía datos.gov.co, TRM promedio mensual" provenance={trm.data?.provenance} />
        </Reveal>
      </div>
    </section>
  );
}

// ======================================================================= EL ÁNIMO
function Mood() {
  const q = useView("confidence", { countries: "COL", start: "2015-01-01" });
  const p = palette();
  const r = (q.data?.rows ?? []).filter((x) => x.cci != null);
  const last = r.at(-1);
  const option = r.length ? {
    legend: { show: false }, grid: { top: 20, right: 20 },
    tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt(v, 1) },
    xAxis: { type: "category", data: r.map((x) => x.period), boundaryGap: false, axisLabel: { formatter: (s: string) => s.slice(0, 4), interval: 23, color: p.muted } },
    yAxis: { type: "value", scale: true, axisLabel: { color: p.muted } },
    series: [{ type: "line", data: r.map((x) => x.cci), showSymbol: false, lineStyle: { width: 2.5, color: p.brand }, itemStyle: { color: p.brand },
      areaStyle: { color: p.brandSoft, origin: 100 },
      markLine: { silent: true, symbol: "none", data: [{ yAxis: 100 }], lineStyle: { color: p.ink, type: "dashed" }, label: { formatter: "Promedio histórico = 100", color: p.muted, position: "insideEndTop" } } }],
  } : null;
  return (
    <section className="chapter" id="animo">
      <div className="chapter-head">
        <div className="kicker">Capítulo 6 · Confianza del consumidor</div>
        <h2>{last ? (last.cci >= 100 ? "Los hogares miran el futuro con más ánimo que de costumbre" : "Los hogares todavía están más pesimistas que de costumbre") : "El ánimo de los hogares"}</h2>
        {last && <p>El índice de confianza del consumidor de la OCDE para Colombia marcó <strong>{fmt(last.cci, 1)}</strong> en {monthLong(last.period)}. Por encima de la línea de 100 los hogares están más optimistas que su promedio de largo plazo; por debajo, menos.</p>}
      </div>
      {option && <Reveal><EChart option={option} height={340} className="chart" /><SourceNote label="OCDE, indicador compuesto de confianza del consumidor" provenance={q.data?.provenance} /></Reveal>}
    </section>
  );
}

// ======================================================================= LO QUE VIENE (FMI)
const WEO_METRICS: [string, string, string][] = [
  ["gdp_growth", "Crecimiento", "Crecimiento del PIB real, %"], ["inflation", "Inflación", "Inflación promedio anual, %"],
  ["unemployment", "Desempleo", "Tasa de desempleo, %"], ["gov_debt_gdp", "Deuda pública", "Deuda bruta del gobierno, % del PIB"],
];
const NIGHT = { ink: "#f3ede8", muted: "#b9aea6", line: "#3a322d", brand: "#ff7a2f", peer: "#6d625b" };
const STATE_TEXT: Record<string, string> = {
  inactivo: "Toca para traer la última edición del FMI", en_cola: "Solicitud enviada; el orquestador la toma en segundos…",
  procesando: "Extrayendo, validando y publicando…", listo: "Listo: datos del FMI al día",
  sin_orquestador: "El orquestador no está activo (ejecuta make dagster)",
  fallo: "La extracción falló; revisa Dagster y vuelve a intentar",
};

function Future() {
  const q = useView("weo");
  const [m, setM] = useState("gdp_growth");
  const { status, busy, trigger, error } = useRefresh("IMF");
  const metric = WEO_METRICS.find((x) => x[0] === m)!;
  const d = useMemo(() => {
    const rows = q.data?.rows ?? [];
    const col = rows.filter((r) => r.country_iso3 === "COL" && r.year >= 2010);
    const la = col[0]?.last_actual_year as number | undefined;
    const target = la ? la + 2 : undefined;
    const cut = rows.filter((r) => r.year === target && r[m] != null && r.country_iso3 !== "GUY").sort((a, b) => b[m] - a[m]);
    return { col, la, target, cut, release: col.at(-1)?.release_id as string | undefined };
  }, [q.data, m]);
  const x = d.col.map((r) => String(r.year));
  const hist = d.col.map((r) => (r.is_projection ? null : r[m]));
  const proj = d.col.map((r, i) => (r.is_projection || (d.col[i + 1]?.is_projection && !r.is_projection) ? r[m] : null));
  const axis = { axisLabel: { color: NIGHT.muted }, axisLine: { lineStyle: { color: NIGHT.line } }, splitLine: { lineStyle: { color: NIGHT.line, type: "dashed" } } };
  const line = {
    textStyle: { color: NIGHT.ink }, legend: { show: false }, grid: { top: 30, right: 30 },
    tooltip: { trigger: "axis", backgroundColor: "#221d1a", borderColor: NIGHT.line, textStyle: { color: NIGHT.ink }, valueFormatter: (v: number) => (v == null ? "—" : pctf(v)) },
    xAxis: { type: "category", data: x, boundaryGap: false, ...axis, splitLine: { show: false } },
    yAxis: { type: "value", scale: true, ...axis },
    series: [
      { id: "h", name: "Observado", type: "line", data: hist, showSymbol: false, lineStyle: { color: NIGHT.ink, width: 2.5 }, itemStyle: { color: NIGHT.ink },
        markArea: d.la ? { silent: true, itemStyle: { color: "rgba(255,122,47,.10)" }, label: { color: NIGHT.brand, position: "insideTop", fontWeight: "bold" },
          data: [[{ xAxis: String(d.la), name: "Proyección FMI" }, { xAxis: x.at(-1) }]] } : undefined },
      { id: "p", name: "Proyección FMI", type: "line", data: proj, showSymbol: true, symbolSize: 7, lineStyle: { color: NIGHT.brand, width: 3, type: "dashed" }, itemStyle: { color: NIGHT.brand } },
    ],
  };
  const dots = {
    textStyle: { color: NIGHT.ink }, legend: { show: false }, grid: { top: 10, right: 50, left: 8 },
    tooltip: { trigger: "item", backgroundColor: "#221d1a", borderColor: NIGHT.line, textStyle: { color: NIGHT.ink }, formatter: (pp: any) => `${pp.name}: ${pctf(pp.value)}` },
    xAxis: { type: "value", scale: true, ...axis },
    yAxis: { type: "category", data: d.cut.map((r) => r.country_name), inverse: true, axisLabel: { color: NIGHT.ink }, axisLine: { show: false }, axisTick: { show: false } },
    series: [{ id: "d", type: "scatter", symbolSize: (_: any, pp: any) => (d.cut[pp.dataIndex]?.country_iso3 === "COL" ? 18 : 11),
      data: d.cut.map((r) => ({ value: r[m], name: r.country_name, itemStyle: { color: r.country_iso3 === "COL" ? NIGHT.brand : NIGHT.peer } })),
      label: { show: true, position: "right", color: NIGHT.muted, fontSize: 11, formatter: (pp: any) => fmt(pp.value, 1) } }],
  };
  const colT = d.cut.find((r) => r.country_iso3 === "COL");
  const rank = colT ? d.cut.indexOf(colT) + 1 : null;
  return (
    <div className="night">
      <section className="chapter" id="futuro">
        <div className="chapter-head">
          <div className="kicker">Capítulo 7 · Proyecciones del FMI</div>
          <h2>Lo que viene</h2>
          <p>El Fondo Monetario Internacional publica en abril y octubre sus proyecciones a cinco años. La línea punteada es lo que espera para Colombia; la clara, lo que ya pasó.</p>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", marginBottom: 26 }}>
          <div className="seg-dark" role="group">{WEO_METRICS.map(([k, l]) => <button key={k} className={k === m ? "on" : ""} aria-pressed={k === m} onClick={() => setM(k)}>{l}</button>)}</div>
          <div style={{ flex: 1 }} />
          <button className={`wheel ${busy ? "busy" : ""}`} onClick={trigger} disabled={busy} title="Pide al orquestador extraer ya la última edición del FMI">
            <span className="disc">↻</span>
            <span style={{ textAlign: "left" }}>Actualizar FMI<span className="st">{error ?? (STATIC ? "Ejecutar la actualización en GitHub ↗" : STATE_TEXT[status?.state ?? "inactivo"])}</span></span>
          </button>
        </div>
        <div className="proj-grid">
          <div>
            <EChart option={line} transition height={400} className="chart" />
            <div className="sticky-cap"><span>{metric[2]} · Colombia</span><span className="src-note">FMI, World Economic Outlook · release <span className="mono">{d.release}</span></span></div>
          </div>
          <div>
            <div style={{ fontFamily: "var(--serif)", fontSize: 22, marginBottom: 6 }}>{d.target}: Colombia frente a la región</div>
            {colT && rank && <div style={{ color: NIGHT.muted, fontSize: 14, marginBottom: 8 }}>
              Proyección para Colombia: <strong style={{ color: NIGHT.brand }}>{pctf(colT[m])}</strong>, puesto {rank} de {d.cut.length}{m === "gdp_growth" ? " (sin Guyana, cuyo auge petrolero distorsiona la escala)" : ""}.
            </div>}
            <EChart option={dots} transition height={360} className="chart" />
            {status?.last_release_at && <div className="src-note">Última extracción {ago(status.last_release_at)}.</div>}
          </div>
        </div>
      </section>
    </div>
  );
}

// ======================================================================= CÓMO LO SABEMOS
function How() {
  const meta = useMeta();
  const srcs = meta.data?.sources ?? [];
  const total = srcs.reduce((s, x) => s + (x.releases ?? 0), 0);
  return (
    <section className="chapter" id="como">
      <div className="chapter-head">
        <div className="kicker">Epílogo · Trazabilidad</div>
        <h2>Cada número tiene un recibo</h2>
        <p>Nada aquí está escrito a mano. Los textos de esta página se calculan a partir de los datos, y cada dato se puede seguir hasta el archivo original que publicó la fuente.</p>
      </div>
      <div className="flow">
        <div><b>Detectar</b><span>Sensores revisan las fuentes cada 15 minutos a 6 horas, o cuando pides actualizar.</span><div className="stat">{srcs.length} fuentes</div></div>
        <div><b>Guardar</b><span>El archivo original queda intacto, con su huella digital SHA-256.</span><div className="stat">{total} publicaciones</div></div>
        <div><b>Validar</b><span>Contratos de datos, reglas de calidad y la identidad PIB = C + G + I + X − M.</span></div>
        <div><b>Versionar</b><span>Si la fuente corrige un dato, la versión anterior no se borra.</span></div>
        <div><b>Publicar</b><span>Solo si todo pasa se publica, y esta página se entera al instante.</span><div className="stat">{ago(meta.data?.publication.published_at)}</div></div>
        <div><b>Preguntar</b><span>El asistente de IA responde con estas mismas cifras y cita su publicación.</span></div>
      </div>
      <div className="explore-cta">
        <Link to="/" className="btn">Abrir el panel de datos</Link>
        <Link to="/metodologia" className="btn ghost">Metodología y fuentes</Link>
      </div>
    </section>
  );
}

function Rail() {
  const active = useActiveChapter(CHAPTERS.map((c) => c[0]));
  return (
    <nav className={`rail ${active === "futuro" ? "dark" : ""}`} aria-label="Capítulos">
      {CHAPTERS.map(([id, label]) => <a key={id} href={`#${id}`} className={active === id ? "on" : ""}><span>{label}</span><i /></a>)}
    </nav>
  );
}

/** Si un capítulo falla, el resto de la historia sigue funcionando. */
class Safe extends Component<{ children: ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() { return { err: true }; }
  componentDidCatch(e: unknown) { console.error("Capítulo con error", e); }
  render() { return this.state.err ? <div className="state">Este capítulo no se pudo mostrar.</div> : this.props.children; }
}

export function Story() {
  return (
    <div className="story">
      <Rail />
      {[Hero, Money, Pocket, Race, Engine, Peso, Mood, Future, How].map((C, i) => <Safe key={i}><C /></Safe>)}
    </div>
  );
}
