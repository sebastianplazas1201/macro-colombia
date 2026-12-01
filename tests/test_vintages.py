"""Trazabilidad: cada publicación crea una release; las revisiones generan vintages (SCD2) sin borrar historia."""
import importlib
import json
from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest


@pytest.fixture()
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("MACRO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MACRO_WAREHOUSE", str(tmp_path / "data" / "warehouse" / "t.duckdb"))
    import macro_pipeline.settings as S
    import macro_pipeline.releases as R
    import macro_pipeline.warehouse as W
    for m in (S, R, W):
        importlib.reload(m)
    # Reloj controlado: cada extracción ocurre 1 hora después de la anterior
    clock = iter(datetime(2026, 11, 1, tzinfo=timezone.utc) + timedelta(hours=h) for h in range(100))
    monkeypatch.setattr(R, "_now", lambda: next(clock))
    return S, R, W


def spec_returning(payload: dict):
    from macro_pipeline.datasets import DatasetSpec, Fetched

    def fetch():
        return Fetched(json.dumps(payload).encode(), "https://example.test/cpi")

    def parse(path):
        d = json.loads(path.read_text())
        return pd.DataFrame([{"indicator_id": "CPI_YOY", "country_iso3": "COL", "freq": "M",
                              "period": pd.Timestamp(p), "value": v, "source_id": "BIS"} for p, v in d.items()])

    return DatasetSpec(dataset_id="bis_cpi_yoy", source_id="BIS", title="test", ext="json",
                       fetch=fetch, parse=parse, probe_kind="content_sha256", indicators=["CPI_YOY"])


def test_revision_creates_second_vintage(env):
    _, R, W = env
    con = W.connect()
    r1 = R.ingest(spec_returning({"2026-09-01": 5.1, "2026-10-01": 6.0}), marker="m1")
    W.load_pending(con)
    # Misma publicación otra vez: no hay release nueva (idempotencia por contenido)
    assert R.ingest(spec_returning({"2026-09-01": 5.1, "2026-10-01": 6.0})).status == "unchanged"
    # La fuente revisa octubre y publica noviembre
    r2 = R.ingest(spec_returning({"2026-09-01": 5.1, "2026-10-01": 6.3, "2026-11-01": 6.5}), marker="m2")
    summary = W.load_pending(con)
    assert summary == [{"release_id": r2.release_id, "new": 1, "revised": 1, "unchanged": 1}]

    oct_rows = con.execute("""SELECT value, release_id, is_current, valid_to IS NULL FROM core.observation_vintage
                              WHERE period = DATE '2026-10-01' ORDER BY valid_from""").fetchall()
    assert oct_rows == [(6.0, r1.release_id, False, False), (6.3, r2.release_id, True, True)]
    # Exactamente una versión vigente por llave
    assert con.execute("""SELECT max(n) FROM (SELECT count(*) n FROM core.observation_vintage
                          WHERE is_current GROUP BY indicator_id, country_iso3, freq, period)""").fetchone()[0] in (1, None)
    rel = con.execute("SELECT rows_new, rows_revised, rows_unchanged, raw_path FROM meta.source_release "
                      "WHERE release_id = ?", [r2.release_id]).fetchone()
    assert rel[:3] == (1, 1, 1)
    assert not rel[3].startswith("/"), "las rutas guardadas deben ser relativas (no exponen el equipo)"


def test_contract_violation_is_recorded_and_raises(env):
    _, R, _ = env
    bad = spec_returning({"2026-10-01": 6.0})
    bad.parse = lambda p: pd.DataFrame([{"indicator_id": "CPI_YOY", "country_iso3": "COLOMBIA", "freq": "M",
                                         "period": pd.Timestamp("2026-10-01"), "value": 1.0, "source_id": "BIS"}])
    with pytest.raises(RuntimeError):
        R.ingest(bad)
    assert R.history("bis_cpi_yoy")[-1]["status"] == "failed"


def test_all_records_ignores_logs(tmp_path, monkeypatch):
    """_probes.jsonl y _alerts.jsonl son bitácoras: no deben leerse como releases (rompían carga_warehouse)."""
    from macro_pipeline import releases
    monkeypatch.setattr(releases, "RELEASES_DIR", tmp_path)
    (tmp_path / "_alerts.jsonl").write_text('{"at": "x", "message": "m"}\n')
    (tmp_path / "x.jsonl").write_text('{"release_id": "a", "status": "parsed"}\n')
    assert [r["release_id"] for r in releases.all_records()] == ["a"]


def test_fingerprint_ignores_csv_row_order():
    """Mismas filas en otro orden no es una publicación nueva; un valor distinto sí."""
    from macro_pipeline.releases import fingerprint
    a = b"H1,H2\nCOL,1\nBRA,2\n"
    assert fingerprint(a, "csv") == fingerprint(b"H1,H2\nBRA,2\nCOL,1\n", "csv")
    assert fingerprint(a, "csv") != fingerprint(b"H1,H2\nBRA,2\nCOL,9\n", "csv")
    assert fingerprint(b'{"a":1}', "json") != fingerprint(b'{"a": 1}', "json")
