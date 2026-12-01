"""Definiciones de Dagster: el grafo completo de linaje del dato.

  fuente ──sensor──► bronze_silver/<dataset>  (un asset por dataset: crudo + release + parquet)
                          │
                          ▼
                 warehouse/observation_vintage (SCD2 + DQ por release)
                          │
                          ▼
                 dbt: staging → marts → analytics   (+ tests dbt)
                          │        └─ check bloqueante: reconciliación contable
                          ▼
                 serving/snapshot  (lo que ve la web; solo se publica si todo pasó)
                          │
                          ▼
                 exports/excel_powerbi
"""

import json
import os
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import dagster as dg
import requests
from dagster_dbt import DagsterDbtTranslator, DbtCliResource, DbtProject, dbt_assets

from . import exports, warehouse
from .datasets import SPECS, probe_source, specs_for
from .releases import data_path, ingest
from .settings import DBT_DIR, EXPORTS_DIR, SERVING_PATH, WAREHOUSE_PATH, catalog

os.environ.setdefault("MACRO_WAREHOUSE", str(WAREHOUSE_PATH))
VINTAGE_KEY = dg.AssetKey(["warehouse", "observation_vintage"])


# ------------------------------------------------------------ 1. ingesta por dataset
def _ingest_asset(spec):
    @dg.asset(
        key=["bronze_silver", spec.dataset_id],
        group_name=f"fuente_{spec.source_id.lower()}",
        description=f"{spec.title}. Descarga el crudo, lo versiona (SHA-256) y lo normaliza al contrato silver.",
        kinds={"python", "parquet"},
        tags={"source": spec.source_id},
        retry_policy=dg.RetryPolicy(max_retries=2, delay=30),
    )
    def _asset(context: dg.AssetExecutionContext) -> dg.MaterializeResult:
        marker = context.run.tags.get(f"marker/{spec.dataset_id}")
        rel = ingest(spec, marker=marker)
        return dg.MaterializeResult(metadata={
            "release_id": rel.release_id, "status": rel.status, "rows": rel.rows, "sha256": rel.sha256,
            "source_url": dg.MetadataValue.url(rel.url), "source_marker": rel.marker or "",
            "raw_path": dg.MetadataValue.path(str(data_path(rel.raw_path))), "bytes": rel.bytes,
        })
    return _asset


INGEST_ASSETS = [_ingest_asset(s) for s in SPECS]
INGEST_KEYS = {s.dataset_id: dg.AssetKey(["bronze_silver", s.dataset_id]) for s in SPECS}


# ------------------------------------------------------------ 2. warehouse con vintages
META_TABLES = ["source", "dataset", "indicator", "country", "sector", "source_release", "dq_result", "probe_log"]


@dg.multi_asset(
    specs=[dg.AssetSpec(VINTAGE_KEY, deps=list(INGEST_KEYS.values()), group_name="warehouse", kinds={"duckdb"},
                        description="Observaciones versionadas (SCD2): llaves nuevas y revisiones, nunca se borra.")]
    + [dg.AssetSpec(["warehouse", f"meta_{t}"], group_name="warehouse", kinds={"duckdb"},
                    description=f"meta.{t}: metadatos y trazabilidad, escritos en el mismo paso de carga.")
       for t in META_TABLES],
    name="carga_warehouse",
)
def observation_vintage(context: dg.AssetExecutionContext):
    con = warehouse.connect()
    try:
        summary = warehouse.load_pending(con)
        total = con.execute("SELECT count(*), sum(is_current::int) FROM core.observation_vintage").fetchone()
    finally:
        con.close()
    yield dg.MaterializeResult(asset_key=VINTAGE_KEY, metadata={
        "releases_cargadas": len(summary),
        "filas_nuevas": sum(s["new"] for s in summary),
        "filas_revisadas": sum(s["revised"] for s in summary),
        "vintages_totales": int(total[0]), "observaciones_vigentes": int(total[1] or 0),
        "detalle": dg.MetadataValue.json(summary[-50:]),
    })
    for t in META_TABLES:
        yield dg.MaterializeResult(asset_key=["warehouse", f"meta_{t}"])


# ------------------------------------------------------------ 3. dbt
dbt_project = DbtProject(project_dir=DBT_DIR, profiles_dir=DBT_DIR)
dbt_project.prepare_if_dev()


class Translator(DagsterDbtTranslator):
    def get_asset_key(self, dbt_resource_props):
        if dbt_resource_props["resource_type"] == "source":
            name = dbt_resource_props["name"]
            return VINTAGE_KEY if name == "observation_vintage" else dg.AssetKey(["warehouse", f"meta_{name}"])
        return dg.AssetKey(["dbt", dbt_resource_props["name"]])

    def get_group_name(self, dbt_resource_props):
        return "transformacion_dbt"


@dbt_assets(manifest=dbt_project.manifest_path, dagster_dbt_translator=Translator())
def dbt_models(context: dg.AssetExecutionContext, dbt: DbtCliResource):
    yield from dbt.cli(["build"], context=context).stream()


NAC_KEY = dg.AssetKey(["dbt", "v_national_accounts_check"])


@dg.asset_check(asset=NAC_KEY, blocking=True,
                description="Identidades contables: consumo = hogares + gobierno; PIB = VA + impuestos (tolerancia 1%).")
def reconciliacion_contable() -> dg.AssetCheckResult:
    con = warehouse.connect(read_only=True)
    try:
        r = con.execute("""SELECT count(*) FILTER (WHERE consumo_gap > 0.01), count(*) FILTER (WHERE pib_gap > 0.01),
                                  count(*) FROM analytics.v_national_accounts_check""").fetchone()
    finally:
        con.close()
    return dg.AssetCheckResult(passed=(r[0] == 0 and r[1] == 0),
                               metadata={"consumo_no_cuadra": r[0], "pib_no_cuadra": r[1], "trimestres": r[2]})


@dg.asset_check(asset=dg.AssetKey(["dbt", "source_freshness"]), blocking=False,
                description="Cada fuente se verificó dentro de su SLA de frescura (catalog.yml › monitoring).")
def frescura_fuentes() -> dg.AssetCheckResult:
    con = warehouse.connect(read_only=True)
    try:
        rows = con.execute("SELECT source_id, status FROM marts.source_freshness").fetchall()
    finally:
        con.close()
    late = [s for s, st in rows if st != "al_dia"]
    return dg.AssetCheckResult(passed=not late, severity=dg.AssetCheckSeverity.WARN,
                               metadata={"fuentes_atrasadas": ", ".join(late) or "ninguna"})


# ------------------------------------------------------------ 4. publicación
@dg.asset(key=["serving", "snapshot"], deps=[NAC_KEY, dg.AssetKey(["dbt", "v_kpi_latest"]),
                                            dg.AssetKey(["dbt", "source_freshness"])],
          group_name="publicacion", kinds={"duckdb"},
          description="Copia atómica del warehouse validado que sirve la API. Solo corre si los checks bloqueantes pasan.")
def serving_snapshot(context: dg.AssetExecutionContext) -> dg.MaterializeResult:
    SERVING_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = SERVING_PATH.with_suffix(".tmp")
    shutil.copy2(WAREHOUSE_PATH, tmp)
    os.replace(tmp, SERVING_PATH)          # atómico: la API nunca ve un archivo a medias
    con = warehouse.connect(read_only=True)
    try:
        latest = con.execute("""SELECT dataset_id, arg_max(release_id, extracted_at) AS release_id,
                                       max(extracted_at) AS extracted_at
                                FROM meta.source_release WHERE status='parsed' GROUP BY 1 ORDER BY 1""").fetchall()
    finally:
        con.close()
    manifest = {"published_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "dagster_run_id": context.run.run_id,
                "releases": {d: {"release_id": r, "extracted_at": str(t)} for d, r, t in latest}}
    (SERVING_PATH.parent / "published.json").write_text(json.dumps(manifest, indent=1))
    return dg.MaterializeResult(metadata={"published_at": manifest["published_at"], "datasets": len(latest)})


@dg.asset(key=["exports", "excel_powerbi"], deps=[["serving", "snapshot"]], group_name="publicacion",
          kinds={"excel", "powerbi"}, description="Excel ejecutivo y paquete Power BI regenerados en cada publicación.")
def excel_powerbi() -> dg.MaterializeResult:
    import duckdb
    con = duckdb.connect(str(SERVING_PATH), read_only=True)
    try:
        out = exports.run_all(con, EXPORTS_DIR)
    finally:
        con.close()
    return dg.MaterializeResult(metadata={k: dg.MetadataValue.path(v) for k, v in out.items()})


# ------------------------------------------------------------ 5. sensores de publicación
DOWNSTREAM = [VINTAGE_KEY, *[dg.AssetKey(["warehouse", f"meta_{t}"]) for t in META_TABLES], *dbt_models.keys, ["serving", "snapshot"], ["exports", "excel_powerbi"]]
DOWNSTREAM = [k if isinstance(k, dg.AssetKey) else dg.AssetKey(k) for k in DOWNSTREAM]

publication_job = dg.define_asset_job("publicacion_fuente", selection=dg.AssetSelection.all())


def _source_sensor(source_id: str, cfg: dict):
    """Un sensor por fuente. Se evalúa cada 30 s para atender rápido las solicitudes manuales
    (botón «Actualizar» de la web); el sondeo automático respeta poll_minutes y no existe en modo manual."""
    minutes, manual = cfg["poll_minutes"], cfg.get("mode") == "manual"
    desc = (f"{source_id}: extracción solo bajo solicitud manual." if manual else
            f"Consulta {source_id} cada {minutes} min y dispara la ingesta solo si hay publicación nueva.")

    @dg.sensor(name=f"sensor_{source_id.lower()}", job=publication_job, minimum_interval_seconds=30,
               default_status=dg.DefaultSensorStatus.RUNNING, description=desc)
    def _sensor(context: dg.SensorEvaluationContext):
        cursor = json.loads(context.cursor) if context.cursor else {}
        specs = specs_for(source_id)

        req = warehouse.read_request(source_id)
        if req and req["requested_at"] != cursor.get("_request"):
            changed = {s.dataset_id: f"manual:{req['requested_at']}" for s in specs}
            run_key = f"{source_id}:manual:{req['requested_at']}"
            cursor["_request"] = req["requested_at"]
            context.update_cursor(json.dumps(cursor))
            warehouse.ack_request(source_id, run_key)
            warehouse.log_probe(source_id, ok=True, changed=changed)
            return dg.RunRequest(run_key=run_key, asset_selection=[INGEST_KEYS[d] for d in changed] + DOWNSTREAM,
                                 tags={"trigger": "manual", "source": source_id,
                                       **{f"marker/{d}": m for d, m in changed.items()}})

        if manual:
            return dg.SkipReason(f"{source_id}: modo manual, sin solicitudes pendientes")
        if time.time() - cursor.get("_probed", 0) < minutes * 60:
            return dg.SkipReason(f"{source_id}: próximo sondeo programado")
        cursor["_probed"] = time.time()
        context.update_cursor(json.dumps(cursor))
        try:
            changed = probe_source(source_id, specs, cursor)
        except Exception as e:
            warehouse.log_probe(source_id, ok=False, error=str(e)[:300])
            return dg.SkipReason(f"Error consultando {source_id}: {e}")
        warehouse.log_probe(source_id, ok=True, changed=changed)
        if not changed:
            return dg.SkipReason(f"{source_id}: sin publicaciones nuevas")
        cursor.update(changed)
        context.update_cursor(json.dumps(cursor))
        return dg.RunRequest(
            run_key=f"{source_id}:{json.dumps(changed, sort_keys=True)}",
            asset_selection=[INGEST_KEYS[d] for d in changed] + DOWNSTREAM,
            tags={"trigger": "publicacion", "source": source_id, **{f"marker/{d}": m for d, m in changed.items()}},
        )
    return _sensor


MONITORING = catalog()["monitoring"]
SENSORS = [_source_sensor(s, cfg) for s, cfg in MONITORING.items()]

# Respaldo: barrido completo diario 6:00 a. m. hora Colombia (excluye las fuentes en modo manual)
MANUAL_KEYS = [INGEST_KEYS[s.dataset_id] for s in SPECS if MONITORING.get(s.source_id, {}).get("mode") == "manual"]
sweep_job = dg.define_asset_job("barrido_diario_job",
                                selection=dg.AssetSelection.all() - dg.AssetSelection.assets(*MANUAL_KEYS))
daily_sweep = dg.ScheduleDefinition(name="barrido_diario", job=sweep_job, cron_schedule="0 6 * * *",
                                    execution_timezone="America/Bogota",
                                    default_status=dg.DefaultScheduleStatus.RUNNING)


@dg.run_failure_sensor(name="alerta_fallos", default_status=dg.DefaultSensorStatus.RUNNING)
def alerta_fallos(context: dg.RunFailureSensorContext):
    """Registra el fallo y, si existe ALERT_WEBHOOK_URL (Teams/Slack), lo notifica."""
    msg = f"Pipeline Macro Colombia: falló la corrida {context.dagster_run.run_id[:8]} " \
          f"({context.dagster_run.tags.get('source', 'manual')}): {context.failure_event.message}"
    log = Path(os.getenv("MACRO_DATA_DIR", WAREHOUSE_PATH.parents[1])) / "releases" / "_alerts.jsonl"
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open("a") as fh:
        fh.write(json.dumps({"at": datetime.now(timezone.utc).isoformat(), "message": msg}) + "\n")
    tags = context.dagster_run.tags
    if tags.get("trigger") == "manual" and tags.get("dagster/run_key"):
        warehouse.fail_request(tags["source"], tags["dagster/run_key"], context.failure_event.message or "fallo")
    url = os.getenv("ALERT_WEBHOOK_URL")
    if url:
        requests.post(url, json={"text": msg}, timeout=15)


defs = dg.Definitions(
    assets=[*INGEST_ASSETS, observation_vintage, dbt_models, serving_snapshot, excel_powerbi],
    asset_checks=[reconciliacion_contable, frescura_fuentes],
    jobs=[publication_job, sweep_job],
    sensors=[*SENSORS, alerta_fallos],
    schedules=[daily_sweep],
    resources={"dbt": DbtCliResource(project_dir=dbt_project,
                                      dbt_executable=str(Path(sys.executable).parent / "dbt"))},
)
