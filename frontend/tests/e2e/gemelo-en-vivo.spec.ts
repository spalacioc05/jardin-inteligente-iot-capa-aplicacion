/** El gemelo NO es una imagen: cada elemento sigue el estado que el dispositivo REPORTA, en vivo y sin recargar la página.
 *  Se comprueba con el backend real (simulador): luz, bomba/manguera y LED cambian en el gemelo al cambiar el dispositivo. */
import { expect, test } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.describe.configure({ mode: 'serial' })
// estas pruebas cubren el esquema SVG (2D): el gemelo 3D tiene su propia suite en gemelo3d.spec.ts
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('jardin.twin.view', '2d')) })
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/commands`, { data: { comando: 'MODO_ILUMINACION', estado: 'AUTO' } })
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

async function confirmed(request: import('@playwright/test').APIRequestContext, comando: string, estado: string) {
  const id = crypto.randomUUID()
  const r = await request.post(`${API}/devices/${SIM}/commands`, { data: { command_id: id, comando, estado } })
  expect(r.ok()).toBeTruthy()
  await expect.poll(async () => (await (await request.get(`${API}/commands/${id}`)).json()).state, { timeout: 20_000 }).toBe('CONFIRMADO')
}

test('la luz se enciende y se apaga en el gemelo cuando el dispositivo la enciende y la apaga (sin recargar)', async ({ page, request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin-svg')).toHaveAttribute('data-live', 'true', { timeout: 15_000 })
  await expect(page.getByTestId('twin-lightcone')).toHaveCount(0)

  await confirmed(request, 'MODO_ILUMINACION', 'MANUAL')
  await confirmed(request, 'ILUMINACION_MANUAL', 'ON')
  await expect(page.getByTestId('twin-lightcone')).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('twin-iluminacion').click()
  await expect(page.getByTestId('twin-info')).toContainText('Encendida (reportada)')

  await confirmed(request, 'ILUMINACION_MANUAL', 'OFF')
  await expect(page.getByTestId('twin-lightcone')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByTestId('twin-info')).toContainText('Apagada (reportada)')
})

test('el riego automático resalta el trayecto de la manguera (sin inventar flujo) y lo quita al parar la bomba', async ({ page, request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'suelo_seco' } })
  await page.goto('/gemelo')
  // el centro del recuadro de una manguera curva no cae sobre el trazo: se activa el propio grupo
  await page.getByTestId('twin-manguera').dispatchEvent('click')
  await expect(page.getByTestId('twin-info')).toContainText('Trayecto resaltado', { timeout: 25_000 })
  await expect(page.getByTestId('twin-manguera').getByTestId('twin-hose-active')).toHaveCount(1)
  // al volver a un suelo húmedo la bomba reporta apagado y el flujo desaparece
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
  await expect(page.getByTestId('twin-info')).toContainText('Sin resaltar', { timeout: 25_000 })
  await expect(page.getByTestId('twin-manguera').getByTestId('twin-hose-active')).toHaveCount(0)
})

test('los LED siguen la distancia del tanque: verde → rojo → verde, y al perder la conexión pasan a «desconocido»', async ({ page, request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'true', { timeout: 15_000 })
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'emergencia_tanque' } })
  await expect(page.getByTestId('twin-led-ROJO')).toHaveAttribute('data-lit', 'true', { timeout: 15_000 })
  await expect(page.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'false')
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
  await expect(page.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'true', { timeout: 15_000 })
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'desconectado' } })
  await expect(page.getByTestId('twin-svg')).toHaveAttribute('data-live', 'false', { timeout: 30_000 })
  await expect(page.getByTestId('twin-unknown')).toBeVisible()
})
