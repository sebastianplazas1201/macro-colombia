# Imagen única para pipeline (Dagster) y API. La web se compila en una etapa Node y la API la sirve.
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.13-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 DAGSTER_HOME=/app/.dagster_home PYTHONPATH=/app/pipeline:/app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY config/ config/
COPY pipeline/ pipeline/
COPY warehouse/ warehouse/
COPY api/ api/
COPY .dagster_home/dagster.yaml .dagster_home/dagster.yaml
COPY --from=web /web/dist web/dist
RUN pip install --no-cache-dir -e pipeline && (cd warehouse && dbt parse --profiles-dir . --quiet) && useradd -m app && mkdir -p data logs && chown -R app /app
USER app
EXPOSE 8000 3000
CMD ["uvicorn", "api.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
