#!/usr/bin/env bash
# Desarrollo: API en :8000 (simulador activo) + Vite en :5173 con proxy a la API.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/backend"
.venv/bin/uvicorn --factory app.main:app_factory --host 127.0.0.1 --port 8000 --reload &
API=$!
trap 'kill $API 2>/dev/null || true' EXIT INT TERM
cd "$ROOT/frontend" && npm run dev
