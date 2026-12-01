"""Corrida para GitHub Actions (sin daemon de Dagster).

1. Extrae cada dataset en su propia corrida: si una fuente falla (caída, bloqueo), las demás siguen.
2. Registra la verificación de cada fuente (probe_log) para que la frescura «Al día / Atrasado» sea real.
3. Publica: warehouse con vintages → dbt → checks bloqueantes → snapshot → Excel/Power BI.

Uso:  python -m macro_pipeline.ci          Sale con código ≠ 0 solo si la publicación falla.
Escribe en $GITHUB_OUTPUT `nuevas=<n>` (releases nuevas) para decidir si se guardan los datos en el repo.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from collections import defaultdict

from . import warehouse
from .datasets import SPECS
from .definitions import DOWNSTREAM, INGEST_KEYS
from .releases import all_records

DAGSTER = shutil.which("dagster") or "dagster"


def materialize(selection: str) -> bool:
    cmd = [DAGSTER, "asset", "materialize", "-m", "macro_pipeline.definitions", "--select", selection]
    return subprocess.run(cmd).returncode == 0


def main() -> int:
    before = len(all_records())
    ok_by_source: dict[str, list[bool]] = defaultdict(list)
    for spec in SPECS:
        ok = materialize(INGEST_KEYS[spec.dataset_id].to_user_string())
        ok_by_source[spec.source_id].append(ok)
        print(f"::{'notice' if ok else 'warning'}::{spec.dataset_id}: {'ok' if ok else 'falló (se publica con la última versión buena)'}")
    for source_id, oks in ok_by_source.items():
        warehouse.log_probe(source_id, ok=all(oks), error=None if all(oks) else "una o más extracciones fallaron")
    new = len(all_records()) - before
    print(f"Releases nuevas: {new}")
    if out := os.getenv("GITHUB_OUTPUT"):
        with open(out, "a") as fh:
            fh.write(f"nuevas={new}\n")
    published = materialize(",".join(k.to_user_string() for k in DOWNSTREAM))
    if not published:
        print("::error::La publicación falló (o un check bloqueante la detuvo): la web sigue con el último snapshot válido")
    return 0 if published else 1


if __name__ == "__main__":
    sys.exit(main())
