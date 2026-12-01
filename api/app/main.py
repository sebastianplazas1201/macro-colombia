"""API pública del Panorama Macro Colombia.

Ejecutar en local:  make api   (http://localhost:8000/docs)
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sse_starlette.sse import EventSourceResponse

from . import queries as Q
from .db import MANIFEST_PATH, ROOT, manifest

load_dotenv(ROOT / ".env")

app = FastAPI(
    title="Panorama Macro Colombia API",
    version="1.0.0",
    description="Cifras macroeconómicas de Colombia y Suramérica con trazabilidad completa a la fuente oficial.",
)
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
                   allow_methods=["GET", "POST"], allow_headers=["*"])


def _countries(countries: str | None) -> list[str] | None:
    return [c.strip().upper() for c in countries.split(",") if c.strip()] if countries else None


@app.exception_handler(FileNotFoundError)
async def _no_snapshot(_: Request, exc: FileNotFoundError):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.get("/api/health", tags=["sistema"])
def health():
    return {"ok": True, "published_at": manifest().get("published_at")}


@app.get("/api/meta", tags=["sistema"], summary="Publicación vigente y estado de cada fuente")
def meta():
    return {"publication": manifest(), "sources": Q.source_freshness()}


@app.get("/api/indicators", tags=["catálogo"])
def indicators(topic: str | None = None):
    return Q.list_indicators(topic)


@app.get("/api/countries", tags=["catálogo"])
def countries():
    return Q.list_countries()


@app.get("/api/series", tags=["datos"], summary="Serie de un indicador, con la release de origen de cada valor")
def series(indicator: str, countries: str | None = None, start: str | None = None, end: str | None = None,
           limit: int = Query(5000, le=20000)):
    data = Q.get_series(indicator, _countries(countries), start, end, limit)
    if not data:
        raise HTTPException(404, f"Sin datos para {indicator}")
    return data


@app.get("/api/views/{name}", tags=["datos"], summary="Tabla analítica (una por pregunta de negocio)")
def view(name: str, countries: str | None = None, start: str | None = None, end: str | None = None):
    if name not in Q.VIEWS:
        raise HTTPException(404, f"Vista desconocida. Opciones: {', '.join(Q.VIEWS)}")
    return {"name": name, "description": Q.VIEWS[name][2], "rows": Q.get_view(name, _countries(countries), start, end),
            "provenance": Q.view_provenance(name)}


@app.get("/api/kpis", tags=["datos"])
def kpis():
    return Q.get_kpis()


@app.get("/api/lineage", tags=["trazabilidad"], summary="Historia completa de un dato: versiones, releases y pasos")
def lineage(indicator: str, country: str, period: str):
    out = Q.get_lineage(indicator, country.upper(), period)
    if not out["versions"]:
        raise HTTPException(404, "No existe ese dato")
    return out


@app.get("/api/releases", tags=["trazabilidad"], summary="Feed de publicaciones detectadas")
def releases(limit: int = Query(50, le=500), dataset: str | None = None):
    return Q.list_releases(limit, dataset)


@app.get("/api/events", tags=["sistema"], summary="SSE: avisa cuando se publica un snapshot nuevo")
async def events(request: Request):
    async def gen():
        last = MANIFEST_PATH.stat().st_mtime if MANIFEST_PATH.exists() else 0
        yield {"event": "hello", "data": json.dumps({"published_at": manifest().get("published_at")})}
        while not await request.is_disconnected():
            await asyncio.sleep(5)
            m = MANIFEST_PATH.stat().st_mtime if MANIFEST_PATH.exists() else 0
            if m != last:
                last = m
                yield {"event": "publication", "data": json.dumps(manifest())}
    return EventSourceResponse(gen(), ping=20)


# El asistente de IA se registra aparte (requiere ANTHROPIC_API_KEY)
from .assistant import router as assistant_router  # noqa: E402

app.include_router(assistant_router)
from .refresh import router as refresh_router  # noqa: E402

app.include_router(refresh_router)

# En modo "todo en uno" la API sirve también la web compilada (web/dist)
DIST = ROOT / "web" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = DIST / path
        return FileResponse(f if path and f.is_file() else DIST / "index.html")
