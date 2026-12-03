/** Laboratorio virtual en navegador real: determinista, rotulado y sin efectos sobre el sistema. */
import { expect, test } from '@playwright/test'

test('ejecuta escenarios sin emitir ninguna escritura al backend y es reproducible', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (r) => { if (r.method() !== 'GET' && !r.url().startsWith('data:')) writes.push(`${r.method()} ${r.url()}`) })

  await page.goto('/laboratorio')
  await expect(page.getByTestId('lab-banner')).toContainText('no envía órdenes')
  await expect(page.getByTestId('lab-origin')).toHaveText('SIMULACIÓN DE LABORATORIO')

  // emergencia: LED rojo + buzzer y la bomba jamás arranca
  await page.getByLabel('Escenario').selectOption('emergencia-tanque')
  await expect(page.getByTestId('lab-kpis')).toContainText('Activaciones de la bomba')
  await expect(page.getByTestId('lab-events')).toContainText('Indicador del tanque: ROJO + buzzer')
  await expect(page.getByTestId('lab-events')).not.toContainText('Riego automático iniciado')
  await expect(page.locator('[data-testid^="inv-"][data-ok="false"]')).toHaveCount(0)

  // riego automático: reproducible (misma huella al repetir) y distinta al cambiar un parámetro
  await page.getByLabel('Escenario').selectOption('riego-automatico')
  const fp = await page.getByTestId('lab-fingerprint').textContent()
  await page.getByLabel('Escenario').selectOption('operacion-normal')
  await page.getByLabel('Escenario').selectOption('riego-automatico')
  expect(await page.getByTestId('lab-fingerprint').textContent()).toBe(fp)
  await page.getByLabel(/Umbral de humedad/).fill('60')
  expect(await page.getByTestId('lab-fingerprint').textContent()).not.toBe(fp)

  // exportación CSV: rotulada como laboratorio
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lab-export-csv').click()])
  expect(dl.suggestedFilename()).toMatch(/^laboratorio_riego-automatico_[0-9a-f]{8}\.csv$/)

  // todos los escenarios cumplen las invariantes en el navegador
  const options = await page.getByLabel('Escenario').locator('option').evaluateAll((os) => os.map((o) => o.getAttribute('value') ?? ''))
  expect(options).toHaveLength(12)
  for (const o of options) {
    await page.getByLabel('Escenario').selectOption(o)
    await expect(page.locator('[data-testid^="inv-"][data-ok="false"]'), o).toHaveCount(0)
    await expect(page.locator('[data-testid^="inv-"][data-ok="true"]'), o).toHaveCount(6)
  }

  expect(writes, 'el laboratorio no debe escribir en el backend').toEqual([])
})
