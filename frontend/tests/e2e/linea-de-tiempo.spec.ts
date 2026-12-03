/** Línea de tiempo y «¿Por qué ocurrió esto?» contra el backend real (simulador): causa por emergencia de tanque y mantenimiento unificado. */
import { expect, test } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.describe.configure({ mode: 'serial' })
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

test('una emergencia de tanque aparece en la cronología con su explicación (reportado + regla) junto al mantenimiento registrado', async ({ page, request }) => {
  const detail = `Calibración E2E ${Date.now()}`
  expect((await request.post(`${API}/devices/${SIM}/maintenance`, { data: { type: 'CALIBRACION', component: 'distancia', detail } })).status()).toBe(201)
  expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'emergencia_tanque' } })).ok()).toBeTruthy()

  await page.goto('/linea-de-tiempo')
  await expect(page.getByTestId('tl-sim-note')).toContainText('SIMULADOS')
  const emergency = page.getByTestId('tl-item').filter({ hasText: 'Emergencia de tanque' }).first()
  await expect(emergency).toBeVisible({ timeout: 20_000 })
  await emergency.getByRole('button').click()
  const why = emergency.getByTestId('tl-why')
  await expect(why).toContainText('¿Por qué ocurrió esto?')
  await expect(why.locator('[data-basis="regla"]')).toContainText('LED rojo')
  // la distancia reportada sólo se cita si hay telemetría cercana; si no, lo declara
  await expect(why.locator('[data-basis="reportado"], [data-basis="inferido"]').first()).toBeVisible()

  const m = page.getByTestId('tl-item').filter({ hasText: detail })
  await expect(m).toBeVisible()
  await m.getByRole('button').click()
  await expect(m.getByTestId('tl-why').locator('[data-basis="registrado"]').first()).toContainText('ultrasónico')

  // filtro por fuente
  await page.getByTestId('tl-src-evento').click()
  await expect(page.getByTestId('tl-item').filter({ hasText: 'Emergencia de tanque' })).toHaveCount(0)
  await expect(m).toBeVisible()
})
