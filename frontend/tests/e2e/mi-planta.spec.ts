import { expect, test } from '@playwright/test'

const DEVICE = '/api/v1/devices/SIM_Jardin_Nodo1/plant'
test.use({ launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } })

test('busca, guarda especies y perfiles manuales, conserva el historial y cambia el gemelo', async ({ page, request }) => {
  test.setTimeout(100_000)
  await page.goto('/mi-planta')
  await expect(page.getByRole('heading', { name: 'Mi planta' })).toBeVisible()
  const search = page.getByRole('searchbox', { name: /nombre común o científico/ })
  await search.fill('arbol de jade')
  const jade = page.getByTestId('species-crassula_ovata')
  await expect(jade).toBeVisible()
  await expect(jade.getByRole('img')).toBeVisible()
  await expect(jade.getByRole('link', { name: /Wikimedia Commons/ })).toBeVisible()

  await search.fill('echeveria elegans')
  await page.getByTestId('species-echeveria_elegans').getByRole('button', { name: 'Seleccionar especie' }).click()
  await page.getByRole('button', { name: 'Guardar planta' }).click()
  await expect(page.getByTestId('current-plant')).toContainText('Echeveria elegans')
  await expect(page.getByTestId('current-plant')).toContainText('Tentativa')
  await page.getByTestId('current-plant').getByRole('img').evaluate((img) =>
    (img as unknown as { decode(): Promise<void> }).decode(),
  )
  if (process.env.E2E_CAPTURAS) {
    const path = process.env.E2E_CAPTURAS_DIR ?? '../docs/capturas'
    await page.evaluate(() => (globalThis as unknown as { scrollTo(x: number, y: number): void }).scrollTo(0, 0))
    await page.screenshot({ path: `${path}/mi-planta-vigente-escritorio.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: `${path}/mi-planta-vigente-movil.png` })
    await page.setViewportSize({ width: 1280, height: 720 })
  }
  await page.getByRole('link', { name: 'Ver gemelo' }).click()
  const viewer = page.getByTestId('twin3d')
  await expect(viewer).toHaveAttribute('data-ready', 'true', { timeout: 45_000 })
  await expect(viewer).toHaveAttribute('data-plant-family', 'suculenta_roseta')

  // Otra sesión cambia la planta mientras el visor sigue montado.
  await viewer.evaluate((el) => el.setAttribute('data-e2e-same-viewer', 'yes'))
  const change = await request.post(DEVICE, { data: { species_id: 'peperomia_obtusifolia', identification_state: 'CONFIRMADA' } })
  expect(change.status()).toBe(201)
  await expect(viewer).toHaveAttribute('data-plant-family', 'interior', { timeout: 40_000 })
  await expect(viewer).toHaveAttribute('data-e2e-same-viewer', 'yes')
  await expect(page.getByTestId('twin-current-plant')).toContainText('Peperomia obtusifolia')
  await page.getByTestId('twin-current-plant').getByRole('link').click()

  await page.getByRole('button', { name: 'Configurar manualmente' }).click()
  await page.getByRole('textbox', { name: 'Nombre de la planta' }).fill('Planta de prueba')
  await page.getByRole('button', { name: 'Guardar planta' }).click()
  await expect(page.getByTestId('current-plant')).toContainText('Planta de prueba')
  await expect(page.getByRole('list', { name: 'Asignaciones de planta' })).toContainText('Echeveria elegans')
  await expect(page.getByRole('list', { name: 'Asignaciones de planta' })).toContainText('Peperomia obtusifolia')
})
