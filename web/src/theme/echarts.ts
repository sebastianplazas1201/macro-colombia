// Colores de los gráficos leídos de tokens.css, así la marca vive en un solo lugar.
const v = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function palette() {
  return {
    brand: v("--brand"), ink: v("--ink"), muted: v("--ink-muted"), grey: v("--grey"), line: v("--line"),
    surface: v("--surface"), brandSoft: v("--brand-soft"), good: v("--good"), bad: v("--bad"),
    peers: ["--peer-1", "--peer-2", "--peer-3", "--peer-4", "--peer-5", "--peer-6"].map(v),
    accents: ["--accent-tangerine", "--accent-yellow", "--accent-rose", "--accent-red"].map(v),
  };
}

/** Colombia siempre en naranja de marca; el resto en neutros/acentos estables por país. */
const PEER_ORDER = ["BRA", "CHL", "PER", "MEX", "ARG", "ECU", "URY", "PRY", "BOL", "VEN", "GUY", "SUR", "LCN"];
export function countryColor(iso3: string) {
  const p = palette();
  if (iso3 === "COL") return p.brand;
  const i = PEER_ORDER.indexOf(iso3);
  return p.peers[(i < 0 ? 0 : i) % p.peers.length];
}

export function baseOption() {
  const p = palette();
  return {
    textStyle: { fontFamily: "Arial, Helvetica, sans-serif", color: p.ink },
    grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
    tooltip: { trigger: "axis", backgroundColor: p.surface, borderColor: p.line, textStyle: { color: p.ink, fontSize: 12 } },
    legend: { type: "scroll", top: 0, left: 0, pageIconSize: 10, textStyle: { color: p.muted, fontSize: 12 }, icon: "roundRect", itemWidth: 12, itemHeight: 4 },
    xAxis: { axisLine: { lineStyle: { color: p.line } }, axisLabel: { color: p.muted }, axisTick: { show: false } },
    yAxis: { splitLine: { lineStyle: { color: p.line, type: "dashed" } }, axisLabel: { color: p.muted } },
  };
}
