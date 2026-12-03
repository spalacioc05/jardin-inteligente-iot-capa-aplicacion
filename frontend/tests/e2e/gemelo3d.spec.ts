/** Gemelo digital 3D contra el backend real (simulador). Chromium sin GPU: WebGL por software (SwiftShader).
 *  Se observa el visor con atributos `data-*` del contenedor y con el gancho `window.__twin3d` (solo con la marca de pruebas). */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.use({ launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } })
test.describe.configure({ mode: 'serial' })
test.setTimeout(90_000)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('jardin.e2e', '1') })
})
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/commands`, { data: { comando: 'MODO_ILUMINACION', estado: 'AUTO' } })
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
})

const scenario = async (request: APIRequestContext, name: string) => expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: name } })).ok()).toBeTruthy()
async function confirmed(request: APIRequestContext, comando: string, estado: string) {
  const id = crypto.randomUUID()
  expect((await request.post(`${API}/devices/${SIM}/commands`, { data: { command_id: id, comando, estado } })).ok()).toBeTruthy()
  await expect.poll(async () => (await (await request.get(`${API}/commands/${id}`)).json()).state, { timeout: 20_000 }).toBe('CONFIRMADO')
}

type Twin = { project(id: string): { x: number; y: number } | null; snapshot(): { explode: number; ghost: number; camera: [number, number, number] } | null }
// los specs se tipan sin la librería DOM: se accede al navegador a través de globalThis
const snap = (page: Page) => page.evaluate(() => (globalThis as unknown as { __twin3d: Twin }).__twin3d.snapshot())
const project = (page: Page, id: string) => page.evaluate((i) => (globalThis as unknown as { __twin3d: Twin }).__twin3d.project(i), id)

async function open3d(page: Page) {
  await page.goto('/gemelo')
  const viewer = page.getByTestId('twin3d')
  await expect(viewer).toHaveAttribute('data-ready', 'true', { timeout: 60_000 })
  return viewer
}

test('carga el modelo 3D: lienzo, escena lista, rótulo SIMULADO dentro del visor y sin errores de consola', async ({ page, request }) => {
  await scenario(request, 'normal')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  const viewer = await open3d(page)
  await expect(viewer.locator('canvas')).toBeVisible()
  await expect(viewer).toHaveAttribute('data-live', 'true', { timeout: 20_000 })
  await expect(viewer).toHaveAttribute('data-view', 'iso')
  await expect(viewer).toHaveAttribute('data-exploded', 'false')
  await expect(viewer.getByTestId('twin3d-sim-badge')).toHaveText(/SIMULADO/)
  // el lienzo no es un rectángulo vacío: tiene tamaño y atributos accesibles
  const box = await viewer.locator('canvas').boundingBox()
  expect(box!.width).toBeGreaterThan(300)
  expect(box!.height).toBeGreaterThan(300)
  expect(await viewer.locator('canvas').evaluate((c) => (globalThis as unknown as { getComputedStyle(e: unknown): { touchAction: string } }).getComputedStyle(c).touchAction)).toBe('none')
  expect(errors).toEqual([])
})

test('three solo se descarga cuando se muestra un gemelo 3D: las demás páginas y el esquema 2D no lo cargan', async ({ page }) => {
  const heavy: string[] = []
  page.on('request', (r) => { if (/assets\/three-[^/]*\.js/.test(r.url())) heavy.push(r.url()) })
  await page.goto('/dispositivos')
  await expect(page.locator('main#contenido')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('heading', { name: /Dispositivos/ }).first()).toBeVisible({ timeout: 20_000 })
  expect(heavy).toEqual([])
  await page.evaluate(() => localStorage.setItem('jardin.twin.view', '2d'))
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin-svg')).toBeVisible()
  await page.goto('/') // con la preferencia 2D, el Resumen tampoco lo descarga
  await expect(page.getByTestId('dashboard-twin').getByTestId('twin-svg')).toBeVisible()
  expect(heavy).toEqual([])
  await page.evaluate(() => localStorage.removeItem('jardin.twin.view'))
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin3d')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 })
  expect(heavy.length).toBe(1)
})

test('selección: etiqueta, lista accesible y clic real sobre el lienzo cambian el panel de inspección', async ({ page }) => {
  const viewer = await open3d(page)
  const info = page.getByTestId('twin-info')
  await expect(viewer).toHaveAttribute('data-selected', 'sustrato')
  await expect(info).toContainText('Sensor de humedad del suelo')

  await viewer.getByTestId('twin3d-label-dht11').click()
  await expect(viewer).toHaveAttribute('data-selected', 'dht11')
  await expect(info).toHaveAttribute('data-component', 'dht11')
  await expect(info).toContainText('Sensor DHT11')
  await expect(viewer).toHaveAttribute('data-view', 'enfoque') // la cámara se enfoca sola

  await page.getByTestId('twin-list').getByRole('button', { name: 'Fotorresistencia' }).click()
  await expect(viewer).toHaveAttribute('data-selected', 'ldr')
  await expect(info).toContainText('Luz relativa')
  await expect(info).toContainText('Ubicación aproximada')

  // clic real sobre el lienzo (raycasting): se restablece la vista, se ocultan las etiquetas y se pulsa el HC-SR04
  await viewer.getByTestId('twin3d-reset').click()
  await viewer.getByTestId('twin3d-labels').click()
  await expect(viewer).toHaveAttribute('data-labels', 'false')
  await expect(viewer).toHaveAttribute('data-view', 'iso')
  await expect.poll(async () => (await snap(page))!.camera[2], { timeout: 15_000 }).toBeGreaterThan(14)
  await page.waitForTimeout(700)
  const p = (await project(page, 'ultrasonico'))!
  await page.mouse.click(p.x, p.y)
  await expect(viewer).toHaveAttribute('data-selected', 'ultrasonico', { timeout: 10_000 })
  await expect(info).toContainText('Sensor ultrasónico HC-SR04')
  await expect(info).toContainText('2 a menos de 4 cm')
})

test('vistas de cámara con transiciones suaves y restablecer', async ({ page }) => {
  const viewer = await open3d(page)
  const cam = async () => (await snap(page))!.camera
  for (const [id, check] of [
    ['front', (c: number[]) => c[2]! > 20 && Math.abs(c[0]!) < 3],
    ['top', (c: number[]) => c[1]! > 20],
    ['side', (c: number[]) => c[0]! > 20 && Math.abs(c[2]!) < 3],
    ['iso', (c: number[]) => c[0]! > 8 && c[1]! > 8 && c[2]! > 8],
  ] as const) {
    await viewer.getByTestId(`twin3d-view-${id}`).click()
    await expect(viewer).toHaveAttribute('data-view', id)
    await expect(viewer.getByTestId(`twin3d-view-${id}`)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => check(await cam()), { timeout: 15_000 }).toBe(true)
  }
  // arrastrar el ratón gira la escena (rotación libre) y «Restablecer» vuelve a la isométrica
  await viewer.getByTestId('twin3d-labels').click() // las etiquetas son botones: sin ellas el arrastre va al lienzo
  await viewer.getByTestId('twin3d-view-iso').click()
  await expect.poll(async () => (await cam())[2]!, { timeout: 15_000 }).toBeGreaterThan(14)
  await viewer.locator('canvas').evaluate((canvas) => (canvas as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: 'center' }))
  const box = (await viewer.locator('canvas').boundingBox())!
  const before = await cam()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(viewer).toHaveAttribute('data-view', 'libre')
  await expect.poll(async () => Math.hypot(...(await cam()).map((v, i) => v - before[i]!)), { timeout: 10_000 }).toBeGreaterThan(2)
  await viewer.getByTestId('twin3d-reset').click()
  await expect(viewer).toHaveAttribute('data-view', 'iso')
  await expect.poll(async () => { const c = await cam(); return Math.hypot(c[0]! - before[0]!, c[1]! - before[1]!, c[2]! - before[2]!) }, { timeout: 15_000 }).toBeLessThan(6)
})

test('vista explosionada animada y retorno; restablecer la deshace', async ({ page }) => {
  const viewer = await open3d(page)
  await expect.poll(async () => (await snap(page))!.explode).toBe(0)
  await viewer.getByTestId('twin3d-explode').click()
  await expect(viewer).toHaveAttribute('data-exploded', 'true')
  await expect.poll(async () => (await snap(page))!.explode, { timeout: 10_000 }).toBe(1)
  await viewer.getByTestId('twin3d-explode').click()
  await expect(viewer).toHaveAttribute('data-exploded', 'false')
  await expect.poll(async () => (await snap(page))!.explode, { timeout: 10_000 }).toBe(0)
  await viewer.getByTestId('twin3d-explode').click()
  await expect.poll(async () => (await snap(page))!.explode, { timeout: 10_000 }).toBe(1)
  await viewer.getByTestId('twin3d-reset').click()
  await expect(viewer).toHaveAttribute('data-exploded', 'false')
  await expect.poll(async () => (await snap(page))!.explode, { timeout: 10_000 }).toBe(0)
})

test('carcasas transparentes: se ven y se pueden elegir la ESP32 y la bomba que van dentro', async ({ page }) => {
  const viewer = await open3d(page)
  // con las carcasas opacas no hay etiquetas de lo que va dentro
  await expect(viewer.getByTestId('twin3d-label-bomba')).toHaveCount(0)
  await viewer.getByTestId('twin3d-ghost').click()
  await expect(viewer).toHaveAttribute('data-ghost', 'true')
  await expect.poll(async () => (await snap(page))!.ghost, { timeout: 10_000 }).toBe(1)
  await expect(viewer.getByTestId('twin3d-label-esp32')).toBeVisible()
  await expect(viewer.getByTestId('twin3d-label-bomba')).toBeVisible()
  // sin etiquetas el clic llega al lienzo y la carcasa deja pasar el rayo hasta la pieza interior
  await viewer.getByTestId('twin3d-labels').click()
  await viewer.locator('canvas').evaluate((canvas) =>
    (canvas as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: 'center' }))
  const p = (await project(page, 'esp32'))!
  expect(p.y).toBeGreaterThan(0)
  expect(p.y).toBeLessThan(page.viewportSize()!.height)
  await page.mouse.click(p.x, p.y)
  await expect(viewer).toHaveAttribute('data-selected', 'esp32', { timeout: 10_000 })
  await expect(page.getByTestId('twin-info')).toContainText('ESP32 DevKit')
  // «Restablecer» también devuelve las carcasas a opacas
  await viewer.getByTestId('twin3d-reset').click()
  await viewer.getByTestId('twin3d-labels').click()
  await expect(viewer).toHaveAttribute('data-ghost', 'false')
  await expect.poll(async () => (await snap(page))!.ghost, { timeout: 10_000 }).toBe(0)
  await expect(viewer.getByTestId('twin3d-label-bomba')).toHaveCount(0)
})

test('etiquetas: se pueden ocultar y mostrar, son botones accesibles con el estado en su nombre', async ({ page }) => {
  const viewer = await open3d(page)
  const layer = viewer.getByTestId('twin3d-labels-layer')
  await expect(layer).toBeVisible()
  const label = viewer.getByTestId('twin3d-label-sustrato')
  await expect(label).toHaveAttribute('aria-label', /Sensor de humedad del suelo/)
  await expect(label).toHaveAttribute('aria-pressed', 'true')
  await viewer.getByTestId('twin3d-labels').click()
  await expect(viewer).toHaveAttribute('data-labels', 'false')
  await expect(layer).toHaveCount(0)
  await viewer.getByTestId('twin3d-labels').click()
  await expect(layer).toBeVisible()
})

test('alternar 2D ↔ 3D conserva la selección y recuerda la elección', async ({ page }) => {
  const viewer = await open3d(page)
  await viewer.getByTestId('twin3d-label-buzzer').click()
  await page.getByRole('radio', { name: 'Esquema 2D' }).click()
  await expect(page.getByTestId('twin-svg')).toBeVisible()
  await expect(page.getByTestId('twin3d')).toHaveCount(0)
  await expect(page.getByTestId('twin-info')).toHaveAttribute('data-component', 'buzzer')
  expect(await page.evaluate(() => localStorage.getItem('jardin.twin.view'))).toBe('2d')
  await page.getByRole('radio', { name: '3D interactivo' }).click()
  await expect(page.getByTestId('twin3d')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 })
  await expect(page.getByTestId('twin3d')).toHaveAttribute('data-selected', 'buzzer')
})

test('pantalla completa: entra y sale (API nativa o alternativa CSS)', async ({ page }) => {
  const viewer = await open3d(page)
  const btn = viewer.getByTestId('twin3d-fullscreen')
  await btn.click()
  await expect(btn).toHaveAttribute('aria-pressed', 'true', { timeout: 5_000 })
  const h = await viewer.evaluate((e) => e.getBoundingClientRect().height)
  expect(h).toBeGreaterThanOrEqual(page.viewportSize()!.height - 2)
  await btn.click()
  await expect(btn).toHaveAttribute('aria-pressed', 'false', { timeout: 5_000 })
})

test('la iluminación reportada ilumina la escena en vivo: encendida → apagada, sin recargar', async ({ page, request }) => {
  await scenario(request, 'normal')
  await confirmed(request, 'MODO_ILUMINACION', 'MANUAL')
  await confirmed(request, 'ILUMINACION_MANUAL', 'OFF')
  const viewer = await open3d(page)
  await expect(viewer).toHaveAttribute('data-light-on', 'false', { timeout: 20_000 })
  await expect(viewer).toHaveAttribute('data-light', 'off')
  await confirmed(request, 'ILUMINACION_MANUAL', 'ON')
  await expect(viewer).toHaveAttribute('data-light-on', 'true', { timeout: 20_000 })
  await page.getByTestId('twin-list').getByRole('button', { name: 'Iluminación de apoyo' }).click()
  await expect(page.getByTestId('twin-info')).toContainText('Encendida (reportada)')
  await confirmed(request, 'ILUMINACION_MANUAL', 'OFF')
  await expect(viewer).toHaveAttribute('data-light-on', 'false', { timeout: 20_000 })
  await expect(page.getByTestId('twin-info')).toContainText('Apagada (reportada)')
})

test('LED, buzzer y emergencia siguen la distancia del tanque; la bomba solo se anima si se reporta encendida', async ({ page, request }) => {
  await scenario(request, 'normal')
  const viewer = await open3d(page)
  await expect(viewer).toHaveAttribute('data-led', 'VERDE', { timeout: 20_000 })
  await expect(viewer).toHaveAttribute('data-buzzer', 'false')
  await expect(viewer.getByTestId('twin3d-emergency')).toHaveCount(0)
  await scenario(request, 'emergencia_tanque')
  await expect(viewer).toHaveAttribute('data-led', 'ROJO', { timeout: 20_000 })
  await expect(viewer).toHaveAttribute('data-buzzer', 'true')
  await expect(viewer).toHaveAttribute('data-emergency', 'true')
  await expect(viewer).toHaveAttribute('data-zone', 'EMERGENCIA')
  await expect(viewer.getByTestId('twin3d-emergency')).toBeVisible()
  // en emergencia la bomba está apagada: sin flujo
  await expect(viewer).toHaveAttribute('data-pump-on', 'false')
  await scenario(request, 'suelo_seco')
  await expect(viewer).toHaveAttribute('data-pump-on', 'true', { timeout: 40_000 })
  await expect(viewer).toHaveAttribute('data-led', 'VERDE')
  await page.getByTestId('twin-list').getByRole('button', { name: 'Manguera de riego' }).click()
  await expect(page.getByTestId('twin-info')).toContainText('Trayecto resaltado')
  await expect(page.getByTestId('twin-info')).toContainText('no es una medición de caudal ni muestra agua en movimiento')
  await scenario(request, 'normal')
  await expect(viewer).toHaveAttribute('data-pump-on', 'false', { timeout: 40_000 })
  await expect(viewer).toHaveAttribute('data-buzzer', 'false')
})

test('dispositivo desconectado: nada se muestra apagado, todo «desconocido», y el rótulo SIMULADO permanece', async ({ page, request }) => {
  await scenario(request, 'normal')
  const viewer = await open3d(page)
  await expect(viewer).toHaveAttribute('data-live', 'true', { timeout: 20_000 })
  await scenario(request, 'desconectado')
  await expect(viewer).toHaveAttribute('data-live', 'false', { timeout: 45_000 })
  for (const [attr, v] of [['data-pump', 'unknown'], ['data-light', 'unknown'], ['data-led', 'DESCONOCIDO'], ['data-wifi', 'false'], ['data-emergency', 'false']] as const)
    await expect(viewer, attr).toHaveAttribute(attr, v)
  await expect(viewer).toHaveAttribute('data-unknown', /bomba.*|.*bomba/)
  await expect(viewer.getByTestId('twin3d-unknown')).toContainText('Estados desconocidos')
  await expect(viewer.getByTestId('twin3d-sim-badge')).toBeVisible()
  // las etiquetas de lo que va dentro de las cajas aparecen con las carcasas transparentes
  await viewer.getByTestId('twin3d-ghost').click()
  await expect(viewer.getByTestId('twin3d-label-bomba')).toContainText('Desconocido')
  await page.getByTestId('twin-list').getByRole('button', { name: 'Bomba sumergible' }).click()
  await expect(page.getByTestId('twin-info')).toContainText('Desconocido')
  await expect(page.getByTestId('twin-info')).not.toContainText('Apagada')
  await scenario(request, 'normal')
  await expect(viewer).toHaveAttribute('data-live', 'true', { timeout: 45_000 })
})

test('sin WebGL: aviso claro, esquema 2D funcional y no se descarga three', async ({ page }) => {
  await page.addInitScript(() => {
    type Proto = { getContext: (this: unknown, k: string, ...a: unknown[]) => unknown }
    const proto = (globalThis as unknown as { HTMLCanvasElement: { prototype: Proto } }).HTMLCanvasElement.prototype
    const orig = proto.getContext
    proto.getContext = function (this: unknown, k: string, ...a: unknown[]) { return /webgl/i.test(k) ? null : orig.call(this, k, ...a) }
  })
  const heavy: string[] = []
  page.on('request', (r) => { if (/assets\/three-[^/]*\.js/.test(r.url())) heavy.push(r.url()) })
  await page.goto('/gemelo')
  await expect(page.getByTestId('twin3d-fallback')).toContainText('no ofrece WebGL')
  await expect(page.getByTestId('twin-svg')).toBeVisible()
  await expect(page.getByTestId('twin3d')).toHaveCount(0)
  await page.getByTestId('twin-bomba').click()
  await expect(page.getByTestId('twin-info')).toHaveAttribute('data-component', 'bomba')
  expect(heavy).toEqual([])
})

test('si se pierde el contexto WebGL pasa al esquema 2D con aviso y permite reintentar', async ({ page }) => {
  await open3d(page)
  await page.evaluate(() => (globalThis as unknown as { __twin3d: { loseContext(): void } }).__twin3d.loseContext())
  await expect(page.getByTestId('twin3d-fallback')).toContainText('contexto gráfico', { timeout: 15_000 })
  await expect(page.getByTestId('twin-svg')).toBeVisible()
  await page.getByRole('button', { name: /Reintentar 3D/ }).click()
  await expect(page.getByTestId('twin3d')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 })
})

test.describe('móvil y táctil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('el visor cabe en la pantalla, los botones tienen tamaño táctil y un toque selecciona la pieza', async ({ page }) => {
    const viewer = await open3d(page)
    const box = (await viewer.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390 + 1)
    expect(await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { scrollWidth: number } } }).document.documentElement.scrollWidth)).toBeLessThanOrEqual(391)
    for (const id of ['twin3d-view-iso', 'twin3d-view-front', 'twin3d-explode', 'twin3d-ghost', 'twin3d-labels', 'twin3d-fullscreen']) {
      const b = (await viewer.getByTestId(id).boundingBox())!
      expect(b.height, id).toBeGreaterThanOrEqual(43)
    }
    await viewer.getByTestId('twin3d-labels').tap()
    await expect(viewer).toHaveAttribute('data-labels', 'false')
    await viewer.getByTestId('twin3d-view-front').tap()
    await expect(viewer).toHaveAttribute('data-view', 'front')
    await viewer.getByTestId('twin3d-reset').tap()
    await expect.poll(async () => (await snap(page))!.camera[1], { timeout: 15_000 }).toBeGreaterThan(8)
    // espera a que la cámara se asiente (WebGL por software: los fotogramas son lentos)
    let prev = ''
    await expect.poll(async () => {
      const now = JSON.stringify((await snap(page))!.camera.map((n: number) => Math.round(n * 100)))
      const quiet = now === prev
      prev = now
      return quiet
    }, { timeout: 20_000, intervals: [600] }).toBe(true)
    await viewer.getByTestId('twin3d-sim-badge').scrollIntoViewIfNeeded()
    await page.evaluate(() => (globalThis as unknown as { scrollBy: (x: number, y: number) => void }).scrollBy(0, 220))
    await page.waitForTimeout(300)
    const p = (await project(page, 'ultrasonico'))!
    expect(p.y).toBeGreaterThan(0)
    expect(p.y).toBeLessThan(844)
    await page.touchscreen.tap(p.x, p.y)
    await expect(viewer).toHaveAttribute('data-selected', 'ultrasonico', { timeout: 10_000 })
    await expect(viewer.getByTestId('twin3d-sim-badge')).toBeVisible()
  })
})

test('capturas del gemelo 3D (claro/oscuro × escritorio/móvil y explosionada)', async ({ browser }) => {
  test.skip(!process.env.E2E_CAPTURAS, 'solo al regenerar las capturas de docs (E2E_CAPTURAS=1)')
  test.setTimeout(240_000)
  const shot = async (name: string, theme: 'light' | 'dark', size: { width: number; height: number }, mobile: boolean, act?: (page: Page) => Promise<void>) => {
    const ctx = await browser.newContext({ viewport: size, hasTouch: mobile, isMobile: mobile })
    await ctx.addInitScript((t) => { localStorage.setItem('jardin.theme', t); localStorage.setItem('jardin.e2e', '1') }, theme)
    const page = await ctx.newPage()
    await page.request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } })
    await page.goto('/gemelo')
    await expect(page.getByTestId('twin3d')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 })
    await expect(page.getByTestId('twin3d')).toHaveAttribute('data-live', 'true', { timeout: 20_000 })
    if (act) await act(page)
    if (mobile) await page.getByTestId('twin3d').evaluate((el) => { const e = el as unknown as { scrollIntoView: (o: object) => void }; e.scrollIntoView({ block: 'start' }); (globalThis as unknown as { scrollBy: (x: number, y: number) => void }).scrollBy(0, -78) })
    await page.waitForTimeout(2200)
    await page.screenshot({ path: `${process.env.E2E_CAPTURAS_DIR ?? '../docs/capturas'}/gemelo3d-${name}.png` })
    await ctx.close()
  }
  await shot('escritorio-light', 'light', { width: 1440, height: 1100 }, false)
  await shot('escritorio-dark', 'dark', { width: 1440, height: 1100 }, false)
  await shot('movil-light', 'light', { width: 390, height: 844 }, true)
  await shot('movil-dark', 'dark', { width: 390, height: 844 }, true)
  await shot('explosionada', 'light', { width: 1440, height: 1100 }, false, async (p) => { await p.getByTestId('twin3d-explode').click(); await p.waitForTimeout(1800) })
})
