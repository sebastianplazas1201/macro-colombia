@echo off
REM Panorama Macro Colombia: doble clic para abrir el panel en http://localhost:8000 (Windows)
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Primera vez: instalando dependencias, toma de 5 a 10 minutos...
  py -3 -m venv .venv 2>nul || python -m venv .venv
  if not exist .venv\Scripts\python.exe ( echo No encontre Python 3.11-3.13. Instalalo desde el Portal de Empresa o python.org y vuelve a abrir este archivo. & pause & exit /b 1 )
  .venv\Scripts\python -m pip install --upgrade pip
  .venv\Scripts\python -m pip install -r requirements.txt || ( echo Fallo la instalacion. Si hay proxy corporativo, pide a TI acceso a pypi.org. & pause & exit /b 1 )
  .venv\Scripts\python -m pip install -e pipeline
)
if not exist .env copy .env.example .env >nul
set PYTHONPATH=%CD%\pipeline;%CD%
set DAGSTER_HOME=%CD%\.dagster_home
echo Abriendo http://localhost:8000  (cierra esta ventana para apagarlo)
start "" http://localhost:8000
.venv\Scripts\python -m uvicorn api.app.main:app --port 8000
pause
