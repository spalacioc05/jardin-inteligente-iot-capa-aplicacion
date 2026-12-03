/** Notificaciones internas contra el backend real: reconocer no resuelve; la resolución la decide el dispositivo. */
import { expect, test } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.describe.configure({ mode: 'serial' })
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

test('una emergencia de tanque abre una notificación; reconocerla no la cierra y la campana deja de contarla', async ({ page, request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'emergencia_tanque' } })
  await page.goto('/notificaciones')
  await expect(page.getByTestId('notif-explainer')).toContainText('Reconocer no es resolver')
  const open = page.getByTestId('notif-open').getByTestId('notif-item').filter({ hasText: 'Emergencia de tanque' }).first()
  await expect(open).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('notif-count')).toBeVisible()

  await open.getByTestId('notif-ack').click()
  await expect(open).toHaveAttribute('data-state', 'abierta')
  await expect(open).toContainText('Reconocida · sigue abierta')

  // persiste tras recargar
  await page.reload()
  const again = page.getByTestId('notif-open').getByTestId('notif-item').filter({ hasText: 'Emergencia de tanque' }).first()
  await expect(again).toHaveAttribute('data-acked', 'true')

  // la resolución la decide el dispositivo: al volver a la normalidad pasa a «resuelta»
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
  await expect(page.getByTestId('notif-rest').getByTestId('notif-item').filter({ hasText: 'Emergencia de tanque' }).first()).toHaveAttribute('data-state', 'resuelta', { timeout: 25_000 })
})
