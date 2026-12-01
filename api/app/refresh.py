"""Actualización manual de una fuente (la «rueda» de la web).

La API no extrae ni escribe en el warehouse: deja una solicitud en data/releases/_requests/{FUENTE}.json.
El sensor de Dagster de esa fuente la atiende en ≤ 30 s, corre la extracción con la misma trazabilidad
(release, SHA-256, vintages, checks) y publica un snapshot nuevo, que la web recibe por SSE.

Protección: si REFRESH_TOKEN está definido se exige el encabezado X-Refresh-Token; si no, solo se aceptan
solicitudes desde la red local (localhost o red privada), suficiente para la demo interna.
"""
from __future__ import annotations

import ipaddress
import json
import os
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import yaml
from fastapi import APIRouter, Header, HTTPException, Request

from .db import ROOT, manifest, rows

router = APIRouter(prefix="/api/refresh", tags=["actualización manual"])
REQ_DIR = Path(os.getenv("MACRO_DATA_DIR", ROOT / "data")) / "releases" / "_requests"
COOLDOWN = timedelta(minutes=int(os.getenv("REFRESH_COOLDOWN_MIN", "3")))
STALL = timedelta(minutes=2)


@lru_cache
def _monitoring() -> dict:
    return yaml.safe_load((ROOT / "config" / "catalog.yml").read_text())["monitoring"]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _read(source: str) -> dict | None:
    f = REQ_DIR / f"{source}.json"
    return json.loads(f.read_text()) if f.exists() else None


def _status(source: str) -> dict:
    req = _read(source)
    pub = manifest().get("published_at")
    last = rows("SELECT max(extracted_at) AS t FROM source_release WHERE source_id = ? AND status = 'parsed'", [source])
    out = {"source_id": source, "mode": _monitoring()[source].get("mode", "auto"), "published_at": pub,
           "last_release_at": last[0]["t"] if last else None, "request": req, "state": "inactivo"}
    if req:
        asked = datetime.fromisoformat(req["requested_at"])
        if req.get("failed_at"):
            out["state"] = "fallo"
        elif not req.get("picked_at"):
            out["state"] = "sin_orquestador" if _now() - asked > STALL else "en_cola"
        elif pub and datetime.fromisoformat(pub) >= datetime.fromisoformat(req["picked_at"]):
            out["state"] = "listo"
        else:
            out["state"] = "procesando"
    return out


def _authorized(request: Request, token: str | None) -> bool:
    expected = os.getenv("REFRESH_TOKEN")
    if expected:
        return token == expected
    host = request.client.host if request.client else ""
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_loopback or ip.is_private
    except ValueError:
        return host in ("localhost", "testclient")


@router.get("", summary="Fuentes que se pueden actualizar y su estado")
def list_sources():
    return [_status(s) for s in _monitoring()]


@router.get("/{source}", summary="Estado de la última solicitud de actualización")
def status(source: str):
    source = source.upper()
    if source not in _monitoring():
        raise HTTPException(404, "Fuente desconocida")
    return _status(source)


@router.post("/{source}", summary="Pide extraer ya una fuente (lo atiende el orquestador)")
def request_refresh(source: str, request: Request, x_refresh_token: str | None = Header(default=None)):
    source = source.upper()
    if source not in _monitoring():
        raise HTTPException(404, "Fuente desconocida")
    if not _authorized(request, x_refresh_token):
        raise HTTPException(403, "Actualización manual no autorizada desde esta red")
    cur = _read(source)
    if cur and _now() - datetime.fromisoformat(cur["requested_at"]) < COOLDOWN and _status(source)["state"] not in ("listo", "fallo"):
        return _status(source)          # ya hay una en curso: no se duplica
    REQ_DIR.mkdir(parents=True, exist_ok=True)
    tmp = REQ_DIR / f"{source}.tmp"
    tmp.write_text(json.dumps({"requested_at": _now().isoformat(timespec="seconds"), "via": "web"}))
    tmp.replace(REQ_DIR / f"{source}.json")
    return _status(source)
