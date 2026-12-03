import { defineConfig, devices } from '@playwright/test'

const PORT = 8123
const DB = process.env.E2E_DB ?? '/tmp/jardin-e2e.db'

/** Levanta el backend real (simulador, SQLite temporal) sirviendo el frontend compilado. */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `rm -f ${DB}* && npm run build && cd ../backend && .venv/bin/uvicorn --factory app.main:app_factory --host 127.0.0.1 --port ${PORT}`,
    env: { DATABASE_URL: `sqlite+aiosqlite:///${DB}`, SIMULATOR_LATENCY_S: '0.1' },
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
