$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location "$root\backend"
& .\.venv\Scripts\ruff.exe check .
& .\.venv\Scripts\python.exe -m pytest -q
Set-Location "$root\frontend"
npm run typecheck; npm run lint; npm test; npm run build
