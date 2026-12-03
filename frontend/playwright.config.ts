import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 8123)
const DB = process.env.E2E_DB ?? `/tmp/jardin-e2e-${process.pid}.db`
// carpeta de compilación propia por ejecución: permite lanzar dos suites a la vez sin pisarse
const DIST = process.env.E2E_DIST ?? 'dist'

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
    command: `npm run build -- --outDir ${DIST} --emptyOutDir && cd ../backend && .venv/bin/uvicorn --factory app.main:app_factory --host 127.0.0.1 --port ${PORT}`,
    // Aislamiento total: el .env del repositorio puede traer credenciales de Supabase y un adaptador real.
    // Las variables de entorno tienen prioridad sobre .env, de modo que las pruebas nunca sincronizan
    // con la nube ni hablan con hardware.
    env: {
      FRONTEND_DIST: DIST.startsWith('/') ? DIST : `${process.cwd()}/${DIST}`,
      AUTH_MODE: 'local_demo',
      LOCAL_API_TOKENS: '',
      VITE_DATA_SOURCE: 'local',
      VITE_E2E: 'true',
      VITE_API_BASE: '',
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_PUBLISHABLE_KEY: '',
      DATABASE_URL: `sqlite+aiosqlite:///${DB}`,
      SIMULATOR_LATENCY_S: '0.1',
      SIMULATOR_ENABLED: 'true',
      REAL_ADAPTER: 'none',
      CLOUD_SYNC_ENABLED: 'false',
      CLOUD_SYNC_SIMULATED: 'false',
      SUPABASE_URL: '',
      SUPABASE_SECRET_KEY: '',
      MQTT_HOST: '',
      RAINMAKER_REFRESH_TOKEN: '',
    },
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
