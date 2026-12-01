# Panorama Macro Colombia: comandos del día a día (macOS/Linux)
PY      := .venv/bin/python
export DAGSTER_HOME := $(CURDIR)/.dagster_home
export PYTHONPATH   := $(CURDIR)/pipeline:$(CURDIR)
export PATH         := $(CURDIR)/.venv/bin:$(PATH)

.PHONY: setup pipeline dagster api web build serve test

setup:            ## Crea el entorno Python y las dependencias de la web
	python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt && .venv/bin/pip install -q -e pipeline
	cd web && npm install --no-audit --no-fund
	@test -f .env || cp .env.example .env

pipeline:         ## Materializa todo una vez: fuentes → bronze/silver → warehouse → dbt → snapshot → Excel/Power BI
	.venv/bin/dagster asset materialize -m macro_pipeline.definitions --select '*'

dagster:          ## UI de Dagster con sensores y horarios activos (http://localhost:3000)
	.venv/bin/dagster dev -m macro_pipeline.definitions

api:              ## API FastAPI (http://localhost:8000/docs)
	.venv/bin/uvicorn api.app.main:app --reload --port 8000

web:              ## Web en modo desarrollo (http://localhost:5173), usa la API en :8000
	cd web && npm run dev

build:            ## Compila la web a web/dist
	cd web && npm run build

serve: build      ## Todo en uno: la API sirve también la web compilada (http://localhost:8000)
	.venv/bin/uvicorn api.app.main:app --host 0.0.0.0 --port 8000

test:             ## Tests de Python (pipeline, parsers, API) y tests de datos de dbt
	.venv/bin/pytest
	cd warehouse && ../.venv/bin/dbt test --profiles-dir . --quiet
