"""API pública: contrato de endpoints, lista blanca de vistas y degradación del asistente sin credenciales."""
import pytest
from fastapi.testclient import TestClient

from api.app import assistant
from api.app.db import SERVING_PATH
from api.app.main import app

pytestmark = pytest.mark.skipif(not SERVING_PATH.exists(), reason="sin snapshot publicado")
client = TestClient(app)


def test_health_and_meta():
    assert client.get("/api/health").json()["ok"] is True
    meta = client.get("/api/meta").json()
    assert meta["publication"]["releases"]
    assert {s["status"] for s in meta["sources"]} <= {"al_dia", "atrasado", "sin_datos"}


def test_kpis_carry_release():
    items = client.get("/api/kpis").json()["items"]
    assert {"gdp_growth", "cpi", "policy_rate", "trm"} <= {k["key"] for k in items}
    assert all("@" in k["release_id"] for k in items)


def test_view_whitelist_and_provenance():
    assert client.get("/api/views/drop_table").status_code == 404
    v = client.get("/api/views/monetary", params={"countries": "COL", "start": "2025-01-01"}).json()
    assert v["rows"] and {r["country_iso3"] for r in v["rows"]} == {"COL"}
    assert v["provenance"] and all(p["sha256"] and p["url"] for p in v["provenance"])


def test_lineage_has_versions_and_no_local_paths():
    period = client.get("/api/kpis").json()["items"][1]["period"]
    lin = client.get("/api/lineage", params={"indicator": "CPI_YOY", "country": "COL", "period": period}).json()
    assert lin["versions"] and lin["versions"][-1]["is_current"]
    assert not lin["versions"][-1]["raw_path"].startswith("/")
    assert client.get("/api/lineage", params={"indicator": "CPI_YOY", "country": "COL", "period": "1900-01-01"}).status_code == 404


def test_chat_without_key_returns_503(monkeypatch):
    for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(assistant, "_client", None)
    assert client.get("/api/chat/status").json()["available"] is False
    assert client.post("/api/chat", json={"messages": [{"role": "user", "content": "hola"}]}).status_code == 503


def test_assistant_tools_are_read_only_and_validated():
    assert {t["name"] for t in assistant.TOOLS} == {"list_indicators", "get_kpis", "get_series", "get_view",
                                                    "get_lineage", "list_releases"}
    assert assistant._validate("get_view", {"name": "v_monetary; DROP TABLE x"}) is not None
    assert assistant._validate("get_series", {"indicator": "CPI_YOY", "sql": "select 1"}) is not None
    out = assistant._run_tool("get_series", {"indicator": "CPI_YOY", "countries": ["col"]})
    ids: set[str] = set()
    assistant._release_ids(out, ids)
    assert len(out["rows"]) <= assistant.MAX_ROWS and ids


def test_refresh_wheel_lifecycle(tmp_path, monkeypatch):
    """La rueda: solicitud → en_cola; sensor la toma → procesando; fallo marcado → fallo; token exigido si existe."""
    import json
    from api.app import refresh
    monkeypatch.setattr(refresh, "REQ_DIR", tmp_path)
    assert client.get("/api/refresh/IMF").json()["state"] == "inactivo"
    assert client.post("/api/refresh/NOPE").status_code == 404
    r = client.post("/api/refresh/IMF").json()
    assert r["state"] == "en_cola" and (tmp_path / "IMF.json").exists()
    # una segunda solicitud dentro del cooldown no duplica
    assert client.post("/api/refresh/IMF").json()["request"]["requested_at"] == r["request"]["requested_at"]
    req = json.loads((tmp_path / "IMF.json").read_text())
    req.update(picked_at="2999-01-01T00:00:00+00:00", run_key="IMF:manual:x")
    (tmp_path / "IMF.json").write_text(json.dumps(req))
    assert client.get("/api/refresh/IMF").json()["state"] == "procesando"
    req["failed_at"] = "2999-01-01T00:01:00+00:00"
    (tmp_path / "IMF.json").write_text(json.dumps(req))
    assert client.get("/api/refresh/IMF").json()["state"] == "fallo"
    monkeypatch.setenv("REFRESH_TOKEN", "secreto-de-prueba")
    assert client.post("/api/refresh/IMF").status_code == 403
    assert client.post("/api/refresh/IMF", headers={"X-Refresh-Token": "secreto-de-prueba"}).json()["state"] == "en_cola"
