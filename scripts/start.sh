#!/usr/bin/env bash
# Modo local "producción": compila el frontend y lo sirve desde FastAPI (http://127.0.0.1:8000).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
(cd "$ROOT/frontend" && npm run build)
cd "$ROOT/backend"
exec .venv/bin/uvicorn --factory app.main:app_factory --host "${HOST:-127.0.0.1}" --port "${PORT:-8000}"
