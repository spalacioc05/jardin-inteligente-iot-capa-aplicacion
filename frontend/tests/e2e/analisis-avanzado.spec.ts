/** Análisis avanzado, riego, sostenibilidad y control manual contra el backend real (simulador, SQLite temporal). */
import { expect, test, type APIRequestContext } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.describe.configure({ mode: 'serial' })
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

async function ensureCycle(request: APIRequestContext) {
  const total = async () => (await (await request.get(`${API}/events?device_id=${SIM}&type=PUMP_STOP&page_size=1`)).json()).total as number
  if ((await total()) > 0) return
  expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'suelo_seco' } })).ok()).toBeTruthy()
  await expect.poll(total, { timeout: 40_000, intervals: [1000] }).toBeGreaterThan(0)
}

test('Análisis avanzado: mapa de calor, correlación, dispersión, comparación y cobertura con series agregadas', async ({ page, request }) => {
  await expect.poll(async () => (await (await request.get(`${API}/devices/${SIM}/telemetry?limit=1`)).json()).total, { timeout: 25_000 }).toBeGreaterThan(0)
  const seriesCalls: string[] = []
  page.on('request', (r) => r.url().includes('/telemetry/series') && seriesCalls.push(r.url()))
  const rawCalls: string[] = []
  page.on('request', (r) => /\/telemetry\?/.test(r.url()) && rawCalls.push(r.url()))

  await page.goto('/analisis')
  await expect(page.getByRole('heading', { name: /Análisis histórico avanzado/ })).toBeVisible()
  await expect(page.getByTestId('analysis-origin')).toContainText('SIMULADOS')
  await expect(page.getByTestId('heatmap')).toBeVisible()
  await expect(page.getByTestId('heat-cell').first()).toBeVisible()
  // sólo consultas agregadas con intervalo explícito: nunca filas crudas
  expect(seriesCalls.length).toBeGreaterThanOrEqual(5)
  expect(seriesCalls.every((u) => /bucket_s=\d+/.test(u))).toBe(true)
  expect(rawCalls).toEqual([])

  await page.getByRole('radio', { name: 'Fecha' }).click()
  await expect(page.getByTestId('heatmap').getByRole('rowheader').first()).toContainText(/^\d{4}-\d{2}-\d{2}$/)

  await page.getByRole('radio', { name: 'Correlación' }).click()
  await expect(page.getByTestId('corr-matrix')).toBeVisible()
  await expect(page.getByTestId('corr-humedad_suelo-humedad_suelo')).toHaveAttribute('data-r', '1.000')
  await page.getByTestId('corr-temperatura_ambiente-humedad_suelo').click()
  // con poco historial la dispersión se declara en lugar de inventarse
  await expect(page.getByRole('radio', { name: 'Dispersión' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('scatter').or(page.getByText('Pocos pares de datos'))).toBeVisible()

  await page.getByRole('radio', { name: 'Comparar períodos' }).click()
  await expect(page.getByTestId('compare-table').or(page.getByText('No hay datos en uno de los períodos'))).toBeVisible()

  await page.getByRole('radio', { name: 'Cobertura' }).click()
  await expect(page.getByTestId('coverage-table')).toBeVisible()
  await expect(page.getByTestId('cov-humedad_suelo')).toContainText('%')

  // las ventanas largas se piden agregadas y siguen sin tocar filas crudas
  await page.getByRole('radio', { name: '90 días' }).click()
  await expect(page.getByTestId('coverage-table')).toBeVisible()
  expect(rawCalls).toEqual([])
})

test('el backend rechaza un intervalo que produciría más de 5000 puntos y acepta uno válido', async ({ request }) => {
  const base = `${API}/devices/${SIM}/telemetry/series?variable=humedad_suelo`
  const ok = await request.get(`${base}&from=2026-01-01T00:00:00Z&to=2026-01-08T00:00:00Z&bucket_s=3600`)
  expect(ok.status()).toBe(200)
  expect((await ok.json()).bucket_s).toBe(3600)
  const bad = await request.get(`${base}&from=2020-01-01T00:00:00Z&to=2026-01-08T00:00:00Z&bucket_s=60`)
  expect(bad.status()).toBe(422)
  expect((await bad.json()).error.code).toBe('TOO_MANY_POINTS')
  expect((await request.get(`${base}&bucket_s=5`)).status()).toBe(422)
})

test('Análisis de riego y Sostenibilidad: ciclos reales del simulador con agua NOMINAL y limitaciones', async ({ page, request }) => {
  await ensureCycle(request)
  await page.goto('/riego')
  await expect(page.getByRole('heading', { name: 'Análisis de riego' })).toBeVisible()
  await expect(page.getByTestId('irrigation-origin')).toContainText('SIMULADOS')
  const kpis = page.getByTestId('irrigation-kpis')
  await expect(kpis).toContainText('Ciclos con duración', { timeout: 15_000 })
  await expect(kpis).toContainText('≈')
  await expect(page.getByTestId('duration-stats')).toContainText('Mediana')
  await expect(page.getByTestId('cycle-compare')).toBeVisible()
  await expect(page.getByTestId('cycle-table')).toBeVisible()
  await expect(page.getByText(/Resolución:/)).toBeVisible()
  await expect(page.getByText(/nominal \(240 L\/h\)/)).toBeVisible()
  await page.screenshot({ path: `${process.env.E2E_CAPTURAS_DIR ?? '../docs/capturas'}/riego-con-ciclos-escritorio-light.png`, fullPage: true })

  await page.goto('/sostenibilidad')
  await expect(page.getByRole('heading', { name: /Sostenibilidad/ }).first()).toBeVisible()
  await expect(page.getByTestId('sustain-total')).toContainText('≈', { timeout: 15_000 })
  await expect(page.getByTestId('sustain-kpis')).toContainText('estimación, no medición')
  await expect(page.getByTestId('sustain-coverage')).toHaveAttribute('data-level', /alta|media|baja|sin_datos/)
  const limits = page.getByTestId('sustain-limits')
  await expect(limits).toContainText('NOMINAL de 240 L/h')
  await expect(limits).toContainText('SIMULADOS')
  await expect(limits).toContainText('No se afirma ahorro')
  await expect(page.getByTestId('weekly-table')).toBeVisible()
  await page.screenshot({ path: `${process.env.E2E_CAPTURAS_DIR ?? '../docs/capturas'}/sostenibilidad-con-ciclos-escritorio-light.png`, fullPage: true })
})

test('Control manual: solicitado frente a reportado, motivos de bloqueo, confirmación y capacidad del adaptador', async ({ page, request }) => {
  expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })).ok()).toBeTruthy()
  await page.goto('/control')
  await expect(page.getByTestId('adapter-capability')).toHaveAttribute('data-adapter', 'simulator')
  await expect(page.getByTestId('capability-warning')).toContainText('SIMULADO')
  const reported = page.getByTestId('pump-state-confirmed')
  await expect(reported).toHaveText(/Apagada|Encendida/, { timeout: 15_000 })
  // el suelo está húmedo en operación normal: el motivo del bloqueo se lee junto al botón
  await expect(page.getByTestId('pump-block-reasons')).toBeVisible()
  await expect(page.getByTestId('pump-start')).toBeDisabled()
  await expect(page.getByTestId('pump-start')).toHaveAttribute('aria-describedby', 'pump-block-reasons')
  await expect(page.getByTestId('light-block-reasons')).toContainText(/modo automático|Sin bloqueos/)

  // con suelo seco y modo manual el riego se habilita, pero antes de enviar exige confirmación
  expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'suelo_seco' } })).ok()).toBeTruthy()
  const modeId = crypto.randomUUID()
  await request.post(`${API}/devices/${SIM}/commands`, { data: { command_id: modeId, comando: 'MODO_BOMBA', estado: 'MANUAL' } })
  await expect.poll(async () => (await (await request.get(`${API}/commands/${modeId}`)).json()).state, { timeout: 20_000 }).toBe('CONFIRMADO')
  await page.reload()
  const start = page.getByTestId('pump-start')
  await expect(start).toBeEnabled({ timeout: 20_000 })
  await start.click()
  const dialog = page.getByTestId('pump-confirm-dialog')
  await expect(dialog).toContainText('SIMULADO')
  await expect(dialog).toContainText('estimación')
  await page.getByTestId('pump-cancel').click()
  await expect(dialog).toBeHidden()
  // enviar la orden: queda «solicitada» hasta que el dispositivo la confirme y luego se refleja como reportada
  await start.click()
  await page.getByTestId('pump-confirm').click()
  await expect(page.getByTestId('pump-state-requested')).toContainText(/Regar/, { timeout: 15_000 })
  await expect(page.getByTestId('pump-state')).toHaveAttribute('data-phase', /esperando_confirmacion|confirmada|diferencia/, { timeout: 15_000 })
})

test('Laboratorio: guarda dos experimentos, los compara y exporta la comparación rotulada', async ({ page }) => {
  await page.goto('/laboratorio')
  await page.getByLabel('Escenario').selectOption('riego-automatico')
  // el gemelo del laboratorio responde al instante simulado (3D con WebGL o esquema 2D si no hay)
  await expect(page.getByTestId('lab-twin-view')).toBeVisible()
  await page.getByTestId('lab-frame').fill('5')
  await expect(page.getByTestId('lab-frame-label')).toContainText('5 s de')
  await page.getByTestId('lab-exp-save').click()
  await page.getByLabel(/Umbral de humedad \(%\)$/).fill('70')
  await page.getByTestId('lab-exp-save').click()
  await expect(page.getByTestId('lab-exp-item')).toHaveCount(2)
  await expect(page.getByTestId('lab-exp-diffs')).toContainText('50 → 70')
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lab-exp-csv').click()])
  expect(csv.suggestedFilename()).toMatch(/^laboratorio_comparacion_.*\.csv$/)
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lab-exp-json').click()])
  expect(json.suggestedFilename()).toMatch(/\.json$/)
})
