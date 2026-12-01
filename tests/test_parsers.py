"""Regresión de parsers: cada parser vuelve a procesar la última respuesta grabada (bronze) de su fuente
y debe cumplir el contrato silver. Así un cambio de formato en una fuente se detecta en CI."""
import pandas as pd
import pytest

from macro_pipeline.datasets import SPECS
from macro_pipeline.releases import SILVER_CONTRACT, last_good


@pytest.mark.parametrize("spec", SPECS, ids=lambda s: s.dataset_id)
def test_parser_on_recorded_response(spec):
    rec = last_good(spec.dataset_id)
    if not rec:
        pytest.skip("sin respuesta grabada; ejecute el pipeline una vez")
    from pathlib import Path
    raw = Path(rec["raw_path"])
    if not raw.is_absolute():
        from macro_pipeline.settings import DATA_DIR
        raw = DATA_DIR / raw
    df = spec.parse(raw)
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    out = SILVER_CONTRACT.validate(df)
    assert len(out) == rec["rows"]
    assert set(out["indicator_id"]) <= {i["id"] for i in spec.indicators}
    assert not out.duplicated(["indicator_id", "country_iso3", "freq", "period"]).any()
