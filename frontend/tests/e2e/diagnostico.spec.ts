/** Diagnóstico de datos contra el backend real (simulador): atribuye el fallo al sensor correcto. */
import { expect, test } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

test('un fallo del ultrasónico se atribuye al sensor de distancia y no a los demás', async ({ page, request }) => {
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
  await page.goto('/diagnostico')
  await expect(page.getByTestId('diag-coverage')).toContainText('mensajes')

  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'fallo_sensor' } })
  // el simulador emite al cambiar el estado y luego cada 5 s: se espera a tener lecturas inválidas
  await expect(async () => {
    await page.reload()
    await expect(page.getByTestId('sensor-distancia')).toHaveAttribute('data-verdict', /^(fallo|atencion)$/, { timeout: 1_500 })
  }).toPass({ timeout: 30_000, intervals: [2_000] })

  // con pocos mensajes los sensores sanos quedan en «sin datos suficientes»; lo esencial es que no se acusa a los demás
  await expect(page.getByTestId('sensor-suelo')).not.toHaveAttribute('data-verdict', 'fallo')
  await expect(page.getByTestId('sensor-luz')).not.toHaveAttribute('data-verdict', 'fallo')
  await expect(page.getByTestId('finding-D-SENS-distancia')).toBeVisible()
  await expect(page.getByTestId('diag-verdict')).not.toHaveAttribute('data-verdict', 'ok')
  // con la ventana completa (ya no recortada a 500 filas) el fallo puede ser parcial: «89 % de lecturas válidas» o «Ninguna lectura válida»
  await expect(page.getByTestId('sensor-distancia')).toContainText(/lecturas? válidas?/)
})
