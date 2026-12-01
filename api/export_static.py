"""Exporta el snapshot publicado a archivos JSON para la versión web estática (GitHub Pages).

Mismo contenido que la API, sin servidor: la web en modo estático (VITE_STATIC=1) lee estos archivos y filtra
en el navegador. Se ejecuta después de cada publicación (workflow de GitHub Actions).

Uso:  python -m api.export_static web/dist/data
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

from api.app import queries as Q
from api.app.db import manifest, rows


def _dump(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str))


def _rel(p: str | None) -> str | None:
    return p.split("/data/", 1)[1] if p and "/data/" in p else p


def export(out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    _dump(out / "meta.json", {"publication": manifest(), "sources": Q.source_freshness()})
    _dump(out / "kpis.json", Q.get_kpis())
    inds = Q.list_indicators()
    _dump(out / "indicators.json", inds)
    _dump(out / "countries.json", Q.list_countries())
    _dump(out / "releases.json", Q.list_releases(500))
    for name, (_, _, desc) in Q.VIEWS.items():
        _dump(out / "views" / f"{name}.json", {"name": name, "description": desc, "rows": Q.get_view(name),
                                               "provenance": Q.view_provenance(name)})

    # una sola pasada por el historial de vintages: versiones por dato + catálogo de releases y checks
    hist = rows("""SELECT h.indicator_id, h.country_iso3, h.period, h.value, h.release_id, h.valid_from, h.valid_to,
                          h.is_current, h.source_marker
                   FROM observation_history h ORDER BY h.indicator_id, h.country_iso3, h.period, h.valid_from""")
    rels = {r["release_id"]: {**r, "raw_path": _rel(r["raw_path"])} for r in rows(
        """SELECT DISTINCT h.release_id, h.source_url, h.extracted_at, h.sha256, h.raw_path, r.source_name, r.dataset_title
           FROM observation_history h LEFT JOIN source_release r USING (release_id)""")}
    dq = defaultdict(list)
    for d in rows("SELECT release_id, check_name, severity, status, detail FROM meta.dq_result ORDER BY check_name"):
        dq[d.pop("release_id")].append(d)
    by_ind: dict[str, dict] = defaultdict(lambda: defaultdict(list))
    for h in hist:
        by_ind[h["indicator_id"]][f'{h["country_iso3"]}|{h["period"][:10]}'].append(
            [h["value"], h["release_id"], h["valid_from"], h["valid_to"], h["is_current"], h["source_marker"]])

    n_series = 0
    for ind in inds:
        iid = ind["indicator_id"]
        _dump(out / "series" / f"{iid}.json", Q.get_series(iid, limit=100000))
        used = {v[1] for vs in by_ind[iid].values() for v in vs}
        _dump(out / "lineage" / f"{iid}.json", {
            "indicator": ind, "points": by_ind[iid],
            "releases": {r: rels.get(r, {}) for r in used}, "checks": {r: dq.get(r, []) for r in used},
        })
        n_series += 1
    return {"series": n_series, "views": len(Q.VIEWS), "published_at": manifest().get("published_at")}


if __name__ == "__main__":
    print(export(Path(sys.argv[1] if len(sys.argv) > 1 else "web/dist/data")))
