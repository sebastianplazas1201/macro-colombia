# Panorama Macro Colombia

Plataforma que compara a Colombia con Suramérica en PIB, inflación y política monetaria, IED, tasas de cambio,
sectores, componentes de la demanda, confianza del consumidor y las proyecciones del FMI. Se actualiza **sola cuando la fuente publica** y
cada cifra se puede rastrear hasta el archivo original del que salió.

```
Fuentes oficiales ──► Sensores (Dagster) ──► Bronze (crudo + SHA-256) ──► Silver (parquet + contrato pandera)
                                                                               │
                         Snapshot publicado ◄── checks bloqueantes ◄── dbt (marts / analytics) ◄── Warehouse con vintages (SCD2)
                               │
              ┌────────────────┼──────────────────────┐
         API FastAPI      Excel / Power BI      Asistente IA (Claude, herramientas de solo lectura)
              │
      Web React (SSE: se refresca sola)
```

## Versión en línea (sin instalar nada)

**https://sebastianplazas1201.github.io/macro-colombia/**: el mismo panel, abierto desde cualquier navegador.

- GitHub Actions (`.github/workflows/publicar.yml`) revisa todas las fuentes **cada hora**, guarda en el repo las
  publicaciones nuevas (con su trazabilidad) y republica la página. Una fuente caída no detiene a las demás.
- Es una versión estática: los datos se exportan a JSON (`api/export_static.py`) y la web los lee directamente
  (`VITE_STATIC=1`). El botón ↻ abre el workflow para forzar una actualización («Run workflow»).
- **Ingreso con usuario y contraseña** (`VITE_AUTH=1`): al publicar, `web/scripts/encrypt-data.mjs` cifra cada JSON
  con AES-256-GCM y una clave derivada de `usuario:contraseña` (PBKDF2-SHA256, 600.000 iteraciones). Sin las
  credenciales los archivos son ilegibles, aunque se descarguen directo. El usuario es la variable de Actions
  `SITE_USER`; la contraseña es el secreto `SITE_PASSWORD` (nunca en el repo). Si falta el secreto, el workflow no publica.
  Para cambiar la contraseña: `gh secret set SITE_PASSWORD` y «Run workflow»; las sesiones guardadas dejan de servir.
- Límite: el repositorio es público, así que los datos crudos de `data/` siguen visibles en GitHub. El ingreso
  protege la página, no el repositorio.
- El asistente de IA solo existe en la versión local: una página pública no puede guardar la clave de forma segura.

## En otro computador (lo más rápido)

1. Instalar **Python 3.11, 3.12 o 3.13** (python.org o el portal de software de la empresa; en Windows marcar «Add python.exe to PATH»).
2. Descomprimir `macro-colombia.zip` (trae los datos y la web compilada; no hace falta Node ni Docker).
3. Doble clic en **`iniciar.bat`** (Windows) o **`iniciar.command`** (Mac). La primera vez instala todo (5-10 min);
   luego abre http://localhost:8000. Opcional, para que se actualice solo: `actualizacion-automatica.bat` / `.command`.

## Arranque en local (de 0 a la demo)

Requisitos: Python 3.11+ y Node 20+.

```bash
make setup      # entorno Python, dependencias web y .env a partir de .env.example
make pipeline   # primera carga completa: descarga, valida, carga, dbt, publica, Excel y Power BI
make api        # API en http://localhost:8000/docs
make web        # web en http://localhost:5173
```

Para mostrarlo a otros en la red local en un solo proceso: `make serve` (web compilada + API en :8000).

Para la actualización automática: `make dagster` (UI en http://localhost:3000) y activar los sensores
`sensor_*`. Cada sensor sondea los metadatos de su fuente y lanza una corrida solo con lo que cambió.

### Con Docker

En este Mac Docker corre con **Colima** (gratuito; Docker Desktop requiere licencia paga en empresas grandes):

```bash
brew install colima docker docker-compose   # una sola vez
colima start --cpu 4 --memory 6             # cada vez que se reinicie el equipo
docker compose -f infra/docker-compose.yml up --build
```

Levanta Dagster (http://localhost:3000) y la API con la web compilada (http://localhost:8000). Con
`--profile prod` agrega PostgreSQL y MinIO.

## La web: un panel de trabajo

Una herramienta, no una página: riel de módulos a la izquierda, países y horizonte arriba (quedan en la URL, así que
cualquier vista se comparte copiando el enlace), barra de estado de las fuentes abajo y búsqueda con **⌘K / Ctrl+K**
o `/`. Las teclas **1–6** cambian de módulo.

| Módulo | Para qué sirve |
|---|---|
| **Monitor** (`/`) | Lista de vigilancia de Colombia: último dato, cambio, tendencia, dónde está frente a su historia (percentil) y fecha. ↑/↓ recorre la lista; el detalle permite sumar los países seleccionados. **Señales**: reglas fijas y explicables (inflación fuera de meta, último movimiento de tasa, tasa real, peso, mínimo de crecimiento, confianza cruzando 100). |
| **Series** | Mesa de trabajo con cualquier indicador del catálogo: hasta 4 paneles apilados con cursor y zoom comunes, Nivel / Var. anual / Base 100, vista de tabla, CSV con `release_id` y enlace copiable. Un panel por indicador: nunca dos escalas en un gráfico. |
| **Comparar** | Matriz país × indicador con el último dato de cada país y las proyecciones del FMI; sombreado por posición en la región, orden por columna y distribución al lado. |
| **Proyecciones** | FMI WEO: observado vs. proyección, tabla año por año de Colombia y el botón ↻ para pedir la extracción. |
| **Fuentes** | Estado y SLA de cada fuente, botón ↻ por fuente y bitácora de publicaciones (filas, revisiones, SHA-256). |
| **Historia** | El relato guiado con scroll, para presentar a quien no usa el panel. |

Clic en cualquier punto de un gráfico (o en el `release_id` del dato) abre su linaje completo.

## Qué significa "tiempo real"

Las cifras macro se publican por calendario (IPC mensual, PIB trimestral, TRM diaria). El sistema detecta cada
publicación en minutos y la propaga sin intervención:

| Fuente | Datos | Detección | Sondeo | SLA |
|---|---|---|---|---|
| datos.gov.co | TRM diaria | `rowsUpdatedAt` de los metadatos | 15 min | 26 h |
| BIS | IPC, tasa de política, tasas de cambio | huella SHA-256 del contenido | 60 min | 48 h |
| OCDE | Cuentas nacionales trimestrales (DANE), confianza | SDMX `updatedAfter` | 60 min | 48 h |
| Banco Mundial | PIB, IED, sectores, empleo (anual) | `lastupdated` de la fuente | 6 h | 7 días |
| FMI (WEO) | Proyecciones a 5 años: PIB, inflación, desempleo, cuenta corriente, deuda | **manual: botón «Actualizar FMI»** | — | 2 ediciones al año |

Si una fuente incumple su SLA, la web la marca como "Atrasado". Si una corrida falla, el sensor `alerta_fallos`
escribe en `data/releases/_alerts.jsonl` y, si se define `ALERT_WEBHOOK_URL`, avisa por Teams o Slack.

### FMI: actualización con la rueda

El FMI publica el World Economic Outlook en abril y octubre, así que no se sondea: en la sección *Lo que viene*
el botón **Actualizar FMI** pide la extracción. La API deja una solicitud en `data/releases/_requests/IMF.json`, el
sensor `sensor_imf` la toma en ≤ 30 s y corre la misma cadena (release, SHA-256, vintages, checks, publicación). La
rueda muestra el estado: en cola → procesando → listo (o *fallo* si la corrida falla). Solo se acepta desde la red
local; para exponerlo fuera, define `REFRESH_TOKEN` y envía el encabezado `X-Refresh-Token`. Usa la API SDMX oficial
`api.imf.org` (la serie trae el último año observado, así la web separa dato real de proyección).

## Trazabilidad

- **Release**: cada publicación detectada queda registrada (`meta.source_release`) con URL, marca de la fuente,
  fechas de detección y extracción, SHA-256 y ruta del archivo crudo inmutable.
- **Vintages**: `core.observation_vintage` guarda cada valor con su release y su vigencia (`valid_from`/`valid_to`).
  Cuando la fuente revisa un dato, la versión anterior se cierra pero no se borra.
- **Calidad**: contrato de datos en silver, reglas por release (`meta.dq_result`), 19 tests de dbt y la
  reconciliación contable PIB = C + G + I + X − M como check **bloqueante**: si falla, no se publica.
- **En la web**: cada gráfico tiene un botón *Fuente*; un clic en un punto (o en *Fuente* de un KPI) abre la historia
  completa del dato: versiones, release, archivo crudo, checks y recorrido. API: `GET /api/lineage`.

## Asistente de IA

`POST /api/chat` (streaming SSE) usa Claude (`claude-opus-5-5` por defecto, configurable con `ASSISTANT_MODEL`)
con seis herramientas de **solo lectura** que envuelven las mismas consultas de la web: no existe SQL libre. Las
respuestas citan el `release_id` de cada cifra. Tiene límite de preguntas por IP, registro de preguntas sin IP en
`logs/assistant.jsonl` y aviso de contenido generado por IA. El prompt de sistema y las herramientas usan caché de
prompt. Sin `ANTHROPIC_API_KEY` el chat aparece como no disponible y el resto del sitio funciona igual.

## Estructura

| Carpeta | Contenido |
|---|---|
| `config/catalog.yml` | Catálogo de fuentes, indicadores, países y frecuencias de sondeo (modelo dirigido por metadatos) |
| `pipeline/macro_pipeline/` | Dagster: datasets, releases (bronze/silver), warehouse, sensores, checks, exportes |
| `warehouse/` | Proyecto dbt (staging → marts → analytics) con tests; `DBT_TARGET=dev` DuckDB, `prod` PostgreSQL |
| `api/app/` | FastAPI: consultas, SSE de publicaciones, linaje y asistente IA |
| `web/` | React + Vite + TypeScript + ECharts. Marca en `web/src/theme/tokens.css` |
| `tests/` | pytest: vintages y revisiones, contratos, parsers sobre respuestas grabadas, API |
| `infra/` | Dockerfile y docker-compose (perfil `prod` con PostgreSQL y MinIO) |
| `data/` | Generado: bronze, silver, releases, warehouse, snapshot publicado, Excel y Power BI (no va a git) |

## Pruebas

```bash
make test   # pytest (36) + dbt test (19)
```

## Camino a producción

1. Piloto interno con `make serve` o Docker en un servidor de la empresa.
2. Producción: `DBT_TARGET=prod` (PostgreSQL), bronze en MinIO/S3, Dagster con daemon separado, API detrás de
   HTTPS/CDN, `ANTHROPIC_API_KEY` en un gestor de secretos, alertas a Teams.
3. Power BI se conecta a PostgreSQL (esquemas `marts` y `analytics`) en lugar de a los CSV de `data/exports/powerbi`.

## Pendientes antes de abrirlo al público

- **Marca**: los colores son los valores públicos de PwC y el logo es un espacio reservado. Confirmar paleta, fuente
  y logo con el portal de marca y obtener la aprobación de Marketing/Marca.
- **Licencias**: Banco Mundial y OCDE son CC BY 4.0 (atribución incluida). Confirmar los términos de uso de BIS y de
  datos.gov.co para publicación.
- **FMI**: confirmar los términos de uso del WEO para publicación externa (uso con atribución).
