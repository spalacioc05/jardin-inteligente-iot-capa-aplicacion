/** Informes en navegador real: origen rotulado, exportaciones y vista de impresión sin la interfaz. */
import { expect, test } from '@playwright/test'

test('el informe rotula el origen, exporta archivos y al imprimir oculta la interfaz (también desde el tema oscuro)', async ({ page }) => {
  await page.addInitScript("localStorage.setItem('jardin.theme', 'dark')")
  await page.goto('/informes')
  const doc = page.getByTestId('report-document')
  await expect(doc).toBeVisible()
  await expect(page.getByTestId('report-origin')).toContainText('DATOS SIMULADOS')
  await expect(page.getByTestId('report-notes')).toContainText('caudalímetro')
  await expect(page.getByTestId('report-water')).toContainText('240 L/h')

  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-csv').click()])
  expect(csv.suggestedFilename()).toMatch(/^informe_SIMULADO_SIM_Jardin_Nodo1_\d{4}-\d{2}-\d{2}_ciclos\.csv$/)
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-json').click()])
  expect(json.suggestedFilename()).toMatch(/\.json$/)

  // el documento conserva su paleta clara aunque la aplicación esté en tema oscuro
  await expect(doc).toHaveCSS('background-color', 'rgb(255, 255, 255)')

  // vista de impresión: sin menú lateral ni cabecera; el documento y la etiqueta de simulación permanecen
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('aside')).toBeHidden()
  await expect(page.locator('header.sticky')).toBeHidden()
  await expect(page.getByTestId('report-print')).toBeHidden()
  await expect(doc).toBeVisible()
  await expect(page.getByTestId('report-origin')).toBeVisible()

  const pdf = await page.pdf({ format: 'A4', printBackground: true, path: '/private/tmp/claude-501/-Users-santiagopalacio-Desktop-UDEA-IOT-jardin-inteligente-iot-capa-aplicacion/2d2406e6-7010-406f-a94f-fdb5db41be3a/scratchpad/informe.pdf' })
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF')
  expect(pdf.length).toBeGreaterThan(5_000)
})
