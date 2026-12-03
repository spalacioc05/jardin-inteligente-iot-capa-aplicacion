/** Gemelo digital y centro de inteligencia contra el backend real (simulador). Sólo estados REPORTADOS. */
import { expect, test } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.describe.configure({ mode: 'serial' })
// estas pruebas cubren el esquema SVG (2D): el gemelo 3D tiene su propia suite en gemelo3d.spec.ts
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('jardin.twin.view', '2d')) })
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

async function scenario(request: import('@playwright/test').APIRequestContext, name: string) {
  expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: name } })).ok()).toBeTruthy()
}

test('emergencia del tanque: el gemelo enciende el LED rojo y el buzzer, y el centro de inteligencia lo explica', async ({ page, request }) => {
  await scenario(request, 'emergencia_tanque')
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin-led-ROJO')).toHaveAttribute('data-lit', 'true', { timeout: 15_000 })
  await expect(page.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'false')
  await expect(page.getByTestId('twin-marker')).toHaveAttribute('data-zone', 'EMERGENCIA')
  await page.getByTestId('twin-buzzer').click()
  await expect(page.getByTestId('twin-info')).toContainText('Sonando (reportado)')
  await expect(page.getByTestId('twin-svg')).toHaveAttribute('data-live', 'true')
  // el tanque no muestra un porcentaje de llenado inventado
  // el centro del grupo del tanque lo cubre el ultrasónico (apilado encima): se activa el propio grupo
  await page.getByTestId('twin-tanque').dispatchEvent('click')
  await expect(page.getByTestId('twin-info')).toContainText('No hay calibración geométrica')

  await page.goto('/inteligencia')
  const rec = page.getByTestId('rec-R-TANQUE-02')
  await expect(rec).toBeVisible()
  await expect(rec).toContainText('Crítica')
  await expect(rec).toContainText('R-TANQUE-02')
  await rec.locator('summary').click()
  await expect(rec).toContainText('Acción sugerida')
  await expect(page.getByTestId('coverage')).toContainText('mediciones')
})

test('dispositivo desconectado: el gemelo muestra «desconocido», no «apagado»', async ({ page, request }) => {
  await scenario(request, 'desconectado')
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin-unknown')).toBeVisible({ timeout: 40_000 })
  await expect(page.getByTestId('twin-svg')).toHaveAttribute('data-live', 'false')
  await expect(page.getByTestId('twin-bomba')).toHaveAttribute('data-state', 'desconocido')
  await expect(page.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'false')
  await page.getByTestId('twin-bomba').click()
  await expect(page.getByTestId('twin-info')).toContainText('Desconocido')
  await expect(page.getByTestId('twin-info')).not.toContainText('Apagada')
})

test('operación normal: nivel seguro y etiqueta SIMULADO permanente; predicción sin datos suficientes se declara', async ({ page, request }) => {
  await scenario(request, 'normal')
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'true', { timeout: 40_000 })
  await expect(page.getByTestId('twin-svg')).toHaveAttribute('data-live', 'true')
  await expect(page.getByText(/dispositivo SIMULADO: no representa el hardware real/)).toBeVisible()
  await page.goto('/inteligencia')
  const pred = page.getByTestId('prediction')
  await expect(pred).toBeVisible()
  expect(['ok', 'muestras_insuficientes', 'ventana_corta', 'sin_tendencia_descendente', 'fuera_de_horizonte', 'ya_bajo_umbral', 'datos_antiguos']).toContain(await pred.getAttribute('data-status'))
  await expect(page.getByTestId('water-kpis')).toContainText('no es una medición')
})

test('el Resumen integra el gemelo (aquí en su esquema 2D) y la inteligencia en vivo; elegir una pieza abre su ficha sin salir del Resumen', async ({ page, request }) => {
  await scenario(request, 'emergencia_tanque')
  await page.goto('/')
  const twin = page.getByTestId('dashboard-twin')
  await expect(twin).toBeVisible()
  await expect(twin.getByTestId('twin-svg')).toHaveAttribute('data-live', 'true', { timeout: 15_000 })
  await expect(twin.getByTestId('twin-led-ROJO')).toHaveAttribute('data-lit', 'true')
  await expect(page.getByTestId('operations-panel').getByTestId('ops-rec-R-TANQUE-02')).toContainText('Crítica')
  await twin.getByTestId('twin-buzzer').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(twin.getByTestId('twin-info')).toHaveAttribute('data-component', 'buzzer')
  await expect(page.getByTestId('card-alarm')).toHaveAttribute('aria-current', 'true')
})
