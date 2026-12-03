/** Bitácora de mantenimiento con el backend real (SQLite temporal): alta, persistencia, anulación con motivo, inmutabilidad. */
import { expect, test } from '@playwright/test'

test('registra, persiste tras recargar, anula con motivo y conserva el registro; no hay edición ni borrado', async ({ page }) => {
  await page.goto('/mantenimiento')
  await expect(page.getByRole('heading', { name: 'Bitácora de mantenimiento' })).toBeVisible()
  await expect(page.getByTestId('maint-sim-note')).toContainText('SIMULADO')

  // validación en cliente
  await page.getByTestId('maint-submit').click()
  await expect(page.getByText('Elija el tipo de mantenimiento.')).toBeVisible()
  await expect(page.getByText('Describa qué se hizo.')).toBeVisible()

  const detail = `Limpieza E2E ${Date.now()}`
  await page.getByLabel('Tipo', { exact: true }).selectOption('LIMPIEZA')
  await page.getByLabel('Componente (opcional)').selectOption('suelo')
  await page.getByLabel('Qué se hizo').fill(detail)
  await page.getByTestId('maint-submit').click()
  await expect(page.getByText('Mantenimiento registrado')).toBeVisible()

  const item = page.getByTestId('maint-item').filter({ hasText: detail })
  await expect(item).toBeVisible()
  await expect(item).toContainText('Sensor de humedad del suelo')

  // persiste en la base de datos (no es estado de pantalla)
  await page.reload()
  const again = page.getByTestId('maint-item').filter({ hasText: detail })
  await expect(again).toBeVisible()

  // no existe ninguna acción de editar o borrar
  await expect(again.getByRole('button', { name: /editar|borrar|eliminar/i })).toHaveCount(0)

  // anular exige motivo y no elimina el registro
  await again.getByTestId('maint-void').click()
  await expect(page.getByTestId('maint-void-confirm')).toBeDisabled()
  await page.getByLabel('Motivo de la anulación').fill('Registro de prueba E2E')
  await page.getByTestId('maint-void-confirm').click()
  await expect(page.getByText('Registro anulado')).toBeVisible()
  const voided = page.getByTestId('maint-item').filter({ hasText: detail })
  await expect(voided).toHaveAttribute('data-voided', 'true')
  await expect(voided.getByTestId('maint-void-reason')).toContainText('Registro de prueba E2E')
  await expect(voided.getByTestId('maint-void')).toHaveCount(0)

  // el API rechaza reescribir un registro: sólo existen alta, lectura y anulación
  const res = await page.request.put('/api/v1/maintenance/1', { data: { detail: 'x' } })
  expect([404, 405]).toContain(res.status())
  const del = await page.request.delete('/api/v1/maintenance/1')
  expect([404, 405]).toContain(del.status())

  // el filtro de anulados oculta el registro sin borrarlo
  await page.getByLabel('Mostrar anulados').uncheck()
  await expect(page.getByTestId('maint-item').filter({ hasText: detail })).toHaveCount(0)
  await page.getByLabel('Mostrar anulados').check()
  await expect(page.getByTestId('maint-item').filter({ hasText: detail })).toHaveCount(1)
})

test('el servidor rechaza una fecha futura aunque el cliente la dejara pasar', async ({ page }) => {
  const dev = await (await page.request.get('/api/v1/devices')).json()
  const id = dev[0].id as string
  const future = new Date(Date.now() + 3600_000).toISOString()
  const r = await page.request.post(`/api/v1/devices/${id}/maintenance`, { data: { type: 'LIMPIEZA', detail: 'futuro', performed_at: future } })
  expect(r.status()).toBe(422)
})
