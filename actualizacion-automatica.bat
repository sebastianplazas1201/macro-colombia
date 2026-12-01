@echo off
REM Opcional: orquestador (Dagster) que detecta publicaciones nuevas y actualiza el panel solo. UI en http://localhost:3000
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe ( echo Primero abre iniciar.bat una vez. & pause & exit /b 1 )
set PYTHONPATH=%CD%\pipeline;%CD%
set DAGSTER_HOME=%CD%\.dagster_home
set PATH=%CD%\.venv\Scripts;%PATH%
.venv\Scripts\dagster dev -m macro_pipeline.definitions
pause
