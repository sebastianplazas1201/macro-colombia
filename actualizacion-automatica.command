#!/bin/bash
# Opcional: orquestador (Dagster) que detecta publicaciones nuevas y actualiza el panel solo. UI en http://localhost:3000
cd "$(dirname "$0")"
[ -x .venv/bin/python ] || { echo "Primero abre iniciar.command una vez."; read -r; exit 1; }
export PYTHONPATH="$PWD/pipeline:$PWD" DAGSTER_HOME="$PWD/.dagster_home" PATH="$PWD/.venv/bin:$PATH"
exec .venv/bin/dagster dev -m macro_pipeline.definitions
