#!/usr/bin/env bash
# Ejecuta todas las verificaciones: backend (ruff + pytest) y frontend (tsc + eslint + vitest + build).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/backend"
.venv/bin/ruff check .
.venv/bin/ruff format --check .
.venv/bin/python -m pytest -q
cd "$ROOT/frontend"
npm run typecheck
npm run lint
npm test
npm run build
[ "${E2E:-0}" = "1" ] && npm run e2e
echo "Todo en verde."
