#!/bin/bash
# Panorama Macro Colombia: doble clic para abrir el panel en http://localhost:8000 (Mac/Linux)
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  echo "Primera vez: instalando dependencias, toma de 5 a 10 minutos..."
  python3 -m venv .venv || { echo "No encontre Python 3.11-3.13. Instalalo y vuelve a abrir este archivo."; read -r; exit 1; }
  .venv/bin/python -m pip install --upgrade pip
  .venv/bin/python -m pip install -r requirements.txt || { echo "Fallo la instalacion (¿proxy corporativo? pide a TI acceso a pypi.org)."; read -r; exit 1; }
  .venv/bin/python -m pip install -e pipeline
fi
[ -f .env ] || cp .env.example .env
export PYTHONPATH="$PWD/pipeline:$PWD" DAGSTER_HOME="$PWD/.dagster_home"
echo "Abriendo http://localhost:8000  (Ctrl+C o cierra la ventana para apagarlo)"
(sleep 3; open http://localhost:8000 2>/dev/null || xdg-open http://localhost:8000) &
exec .venv/bin/python -m uvicorn api.app.main:app --port 8000
