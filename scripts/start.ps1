# Modo local: compila el frontend y sirve todo desde FastAPI en http://127.0.0.1:8000
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location "$root\frontend"; npm run build
Set-Location "$root\backend"
& .\.venv\Scripts\uvicorn.exe --factory app.main:app_factory --host 127.0.0.1 --port 8000
