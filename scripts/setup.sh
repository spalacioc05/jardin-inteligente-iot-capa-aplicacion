#!/usr/bin/env bash
# Instala dependencias (backend en .venv, frontend con npm ci).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON:-python3}"
"$PY" -c 'import sys; assert sys.version_info >= (3, 11), "Se requiere Python 3.11+"'
cd "$ROOT/backend"
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/pip install --quiet --upgrade pip
.venv/bin/pip install --quiet -e ".[dev]"
cd "$ROOT/frontend" && npm ci
echo "Listo. Copie .env.example a .env si necesita cambiar la configuración."
