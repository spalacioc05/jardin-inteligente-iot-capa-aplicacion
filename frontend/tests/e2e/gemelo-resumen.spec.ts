/** El gemelo 3D es la representación PRINCIPAL del Resumen (mismo componente y modelo que /gemelo): interacción real con el ratón,
 *  sincronía tarjeta ↔ modelo, pantalla completa, explosionado, alternativa SVG sin WebGL y actualización en vivo SIN reiniciar la cámara.
 *  Backend real (simulador); Chromium sin GPU: WebGL por software (SwiftShader). */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

test.use({ viewport: { width: 1280, height: 1000 }, launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } })
test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem('jardin.e2e', '1'); localStorage.removeItem('jardin.twin.view') }) })
test.afterAll(async ({ request }) => { await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'normal' } }) })

const scenario = async (request: APIRequestContext, name: string) => expect((await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: name } })).ok()).toBeTruthy()

type Twin = { project(id: string): { x: number; y: number } | null; snapshot(): { explode: number; ghost: number; camera: [number, number, number] } | null }
const snap = (page: Page) => page.evaluate(() => (globalThis as unknown as { __twin3d: Twin }).__twin3d.snapshot())
const project = (page: Page, id: string) => page.evaluate((i) => (globalThis as unknown as { __twin3d: Twin }).__twin3d.project(i), id)
const dist = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!))
const norm = (c: number[]) => Math.hypot(c[0]! + 0.3, c[1]! - 3.2, c[2]! - 0.4)

/** Espera a que la cámara deje de moverse (WebGL por software: pocos fotogramas). */
async function settle(page: Page) {
  let prev = ''
  await expect.poll(async () => { const now = JSON.stringify((await snap(page))!.camera.map((n) => Math.round(n * 100))); const quiet = now === prev; prev = now; return quiet }, { timeout: 25_000, intervals: [600] }).toBe(true)
}

async function openSummary(page: Page) {
  await page.goto('/')
  const viewer = page.getByTestId('dashboard-twin').getByTestId('twin3d')
  await expect(viewer).toHaveAttribute('data-ready', 'true', { timeout: 60_000 })
  await viewer.locator('canvas').evaluate((c) => (c as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: 'center' }))
  return viewer
}

test('el Resumen muestra el gemelo 3D (no el SVG) y se puede rotar, acercar y seleccionar con el ratón', async ({ page, request }) => {
  await scenario(request, 'normal')
  const viewer = await openSummary(page)
  await expect(page.getByTestId('twin-svg')).toHaveCount(0)
  await expect(page.getByTestId('twin-workspace')).toHaveAttribute('data-variant', 'dashboard')
  await expect(viewer).toHaveAttribute('data-plant-family', 'rastrera')
  await expect(viewer.getByTestId('twin3d-plant-note')).toContainText('dentificación tentativa')
  await expect(viewer.getByTestId('twin3d-plant-note')).toContainText('estilizada, no una reconstrucción botánica exacta')
  await expect(viewer).toHaveAttribute('data-live', 'true', { timeout: 20_000 })
  await expect(viewer.getByTestId('twin3d-live')).toBeVisible()
  await viewer.getByTestId('twin3d-labels').click() // sin etiquetas el arrastre llega al lienzo
  await settle(page)
  const box = (await viewer.locator('canvas').boundingBox())!
  const c0 = (await snap(page))!.camera
  // rotar 360° (arrastre con el ratón)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 180, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(viewer).toHaveAttribute('data-view', 'libre')
  await expect.poll(async () => dist((await snap(page))!.camera, c0), { timeout: 10_000 }).toBeGreaterThan(2)
  await settle(page)
  // acercar con la rueda
  const c1 = (await snap(page))!.camera
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -500)
  await expect.poll(async () => norm((await snap(page))!.camera), { timeout: 10_000 }).toBeLessThan(norm(c1) - 0.8)
  // seleccionar con un clic real sobre el lienzo
  await viewer.getByTestId('twin3d-reset').click()
  await settle(page)
  const p = (await project(page, 'ultrasonico'))!
  await page.mouse.click(p.x, p.y)
  await expect(viewer).toHaveAttribute('data-selected', 'ultrasonico', { timeout: 10_000 })
  await expect(page.getByTestId('twin-info')).toHaveAttribute('data-component', 'ultrasonico')
  await expect(page.getByTestId('metric-distancia_tanque_cm')).toHaveAttribute('aria-current', 'true')
})

test('tarjeta → foco e inspector, y modelo → tarjeta resaltada (selección compartida, mismo lienzo)', async ({ page, request }) => {
  await scenario(request, 'normal')
  const viewer = await openSummary(page)
  await viewer.locator('canvas').evaluate((c) => { (c as unknown as { __marca: string }).__marca = 'mismo-lienzo' })
  await expect(page.getByTestId('twin-info')).toContainText('Seleccione un componente')
  await page.getByTestId('metric-temperatura_ambiente-select').click()
  await expect(viewer).toHaveAttribute('data-selected', 'dht11')
  await expect(viewer).toHaveAttribute('data-view', 'enfoque')
  await expect(page.getByTestId('twin-info')).toHaveAttribute('data-component', 'dht11')
  await expect(page.getByTestId('metric-temperatura_ambiente')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('metric-humedad_ambiente')).toHaveAttribute('aria-current', 'true')
  const cam = (await snap(page))!.camera
  await page.getByTestId('card-pump-select').click()
  await expect(viewer).toHaveAttribute('data-selected', 'bomba')
  await expect(page.getByTestId('twin-info')).toContainText('Bomba sumergible')
  await expect(page.getByTestId('card-pump')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('metric-temperatura_ambiente')).not.toHaveAttribute('aria-current', 'true')
  await expect.poll(async () => dist((await snap(page))!.camera, cam), { timeout: 15_000 }).toBeGreaterThan(1)
  // modelo → tarjeta: el botón de etiqueta de la pieza (clic sobre la escena)
  await viewer.getByTestId('twin3d-label-ldr').click()
  await expect(page.getByTestId('metric-iluminacion_pct')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('card-pump')).not.toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('twin-info')).toContainText('Luz relativa')
  // la selección se comparte con la página del gemelo; el lienzo del Resumen nunca se re-montó
  expect(await viewer.locator('canvas').evaluate((c) => (c as unknown as { __marca?: string }).__marca)).toBe('mismo-lienzo')
  await page.getByRole('link', { name: 'Abrir gemelo' }).click()
  await expect(page.getByTestId('twin-workspace')).toHaveAttribute('data-variant', 'page')
  await expect(page.getByTestId('twin3d')).toHaveAttribute('data-selected', 'ldr', { timeout: 60_000 })
})

test('pantalla completa, vista explosionada, vistas, acciones rápidas y atajos de teclado en el Resumen', async ({ page }) => {
  const viewer = await openSummary(page)
  const fs = viewer.getByTestId('twin3d-fullscreen')
  await fs.click()
  await expect(fs).toHaveAttribute('aria-pressed', 'true', { timeout: 5_000 })
  expect(await viewer.evaluate((e) => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(page.viewportSize()!.height - 2)
  await fs.click()
  await expect(fs).toHaveAttribute('aria-pressed', 'false', { timeout: 5_000 })
  await viewer.getByTestId('twin3d-explode').click()
  await expect(viewer).toHaveAttribute('data-exploded', 'true')
  await expect.poll(async () => (await snap(page))!.explode, { timeout: 10_000 }).toBe(1)
  await viewer.getByTestId('twin3d-explode').click()
  await expect.poll(async () => (await snap(page))!.explode, { timeout: 10_000 }).toBe(0)
  await viewer.getByTestId('twin3d-view-top').click()
  await expect(viewer).toHaveAttribute('data-view', 'top')
  await expect.poll(async () => (await snap(page))!.camera[1], { timeout: 15_000 }).toBeGreaterThan(20)
  // acciones rápidas (botones con atajo en su nombre accesible)
  await viewer.getByTestId('twin3d-quick-luz').click()
  await expect(viewer).toHaveAttribute('data-selected', 'iluminacion')
  await expect(page.getByTestId('card-light')).toHaveAttribute('aria-current', 'true')
  await viewer.getByTestId('twin3d-quick-tanque').click()
  await expect(viewer).toHaveAttribute('data-selected', 'tanque')
  await viewer.getByTestId('twin3d-quick-sensores').click()
  await expect(viewer).toHaveAttribute('data-selected', 'sustrato')
  await viewer.getByTestId('twin3d-quick-sensores').click()
  await expect(viewer).toHaveAttribute('data-selected', 'ultrasonico')
  // atajos de teclado con el foco dentro del visor
  await viewer.getByTestId('twin3d-labels').focus()
  await page.keyboard.press('l')
  await expect(viewer).toHaveAttribute('data-selected', 'iluminacion')
  await page.keyboard.press('t')
  await expect(viewer).toHaveAttribute('data-selected', 'tanque')
  await page.keyboard.press('e')
  await expect(viewer).toHaveAttribute('data-exploded', 'true')
  await page.keyboard.press('r')
  await expect(viewer).toHaveAttribute('data-exploded', 'false')
  await expect(viewer).toHaveAttribute('data-view', 'iso')
  await page.keyboard.press('3')
  await expect(viewer).toHaveAttribute('data-view', 'top')
})

test('sin WebGL el Resumen cae al esquema SVG con aviso claro y sigue siendo interactivo', async ({ page }) => {
  await page.addInitScript(() => {
    type Proto = { getContext: (this: unknown, k: string, ...a: unknown[]) => unknown }
    const proto = (globalThis as unknown as { HTMLCanvasElement: { prototype: Proto } }).HTMLCanvasElement.prototype
    const orig = proto.getContext
    proto.getContext = function (this: unknown, k: string, ...a: unknown[]) { return /webgl/i.test(k) ? null : orig.call(this, k, ...a) }
  })
  await page.goto('/')
  const twin = page.getByTestId('dashboard-twin')
  await expect(twin.getByTestId('twin3d-fallback')).toContainText('no ofrece WebGL')
  await expect(twin.getByTestId('twin-svg')).toBeVisible()
  await expect(twin.getByTestId('twin3d')).toHaveCount(0)
  await page.getByTestId('metric-humedad_suelo-select').click()
  await expect(twin.getByTestId('twin-info')).toHaveAttribute('data-component', 'sustrato')
  await twin.getByTestId('twin-bomba').click()
  await expect(page.getByTestId('card-pump')).toHaveAttribute('aria-current', 'true')
})

test('la telemetría en vivo cambia el gemelo del Resumen sin recargar la página y SIN reiniciar la cámara ni el lienzo', async ({ page, request }) => {
  await scenario(request, 'normal')
  const viewer = await openSummary(page)
  await expect(viewer).toHaveAttribute('data-led', 'VERDE', { timeout: 30_000 })
  await viewer.getByTestId('twin3d-labels').click()
  // marcas de identidad: el nodo del lienzo, el objeto de la ventana (no hubo recarga) y la cámara
  await viewer.locator('canvas').evaluate((c) => { (c as unknown as { __marca: string }).__marca = 'lienzo-original'; (globalThis as unknown as { __sinRecarga: number }).__sinRecarga = 1 })
  // el usuario coloca la cámara a su gusto (rotación libre)
  const box = (await viewer.locator('canvas').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 140, box.y + box.height / 2 + 40, { steps: 6 })
  await page.mouse.up()
  await expect(viewer).toHaveAttribute('data-view', 'libre')
  await settle(page)
  const camera = (await snap(page))!.camera
  const checkStable = async () => {
    expect(await viewer.locator('canvas').evaluate((c) => (c as unknown as { __marca?: string }).__marca)).toBe('lienzo-original')
    expect(await page.evaluate(() => (globalThis as unknown as { __sinRecarga?: number }).__sinRecarga)).toBe(1)
    expect(dist((await snap(page))!.camera, camera)).toBeLessThan(0.05) // residuo del amortiguamiento; un reinicio movería la cámara varias unidades
    await expect(viewer).toHaveAttribute('data-view', 'libre')
  }
  // cada escenario del simulador cambia la telemetría; el gemelo la sigue en vivo
  await scenario(request, 'emergencia_tanque')
  await expect(viewer).toHaveAttribute('data-led', 'ROJO', { timeout: 30_000 })
  await expect(viewer).toHaveAttribute('data-buzzer', 'true')
  await expect(viewer.getByTestId('twin3d-emergency')).toBeVisible()
  await expect(page.getByTestId('card-alarm')).toContainText('Sonando')
  await checkStable()
  await scenario(request, 'suelo_seco')
  await expect(viewer).toHaveAttribute('data-pump-on', 'true', { timeout: 40_000 })
  await expect(viewer).toHaveAttribute('data-led', 'VERDE')
  await checkStable()
  await scenario(request, 'normal')
  await expect(viewer).toHaveAttribute('data-pump-on', 'false', { timeout: 40_000 })
  await checkStable()
  await scenario(request, 'desconectado')
  await expect(viewer).toHaveAttribute('data-live', 'false', { timeout: 45_000 })
  await expect(viewer).toHaveAttribute('data-pump', 'unknown')
  await expect(viewer.getByTestId('twin3d-unknown')).toContainText('Estados desconocidos')
  await checkStable()
  await scenario(request, 'normal')
  await expect(viewer).toHaveAttribute('data-live', 'true', { timeout: 45_000 })
  await checkStable()
})

test('la procedencia de cada pieza se rotula con texto: SIMULADO con datos vigentes y DESCONECTADO sin conexión', async ({ page, request }) => {
  await scenario(request, 'normal')
  const viewer = await openSummary(page)
  await expect(viewer).toHaveAttribute('data-live', 'true', { timeout: 20_000 })
  await expect(viewer.getByTestId('twin3d-origin-bomba')).toHaveCount(0) // la bomba va dentro de la caja: sin etiqueta hasta las carcasas transparentes
  await expect(viewer.getByTestId('twin3d-origin-sustrato')).toHaveText('SIM')
  await expect(viewer.getByTestId('twin3d-origin-tanque')).toHaveText('INF')
  await expect(page.getByTestId('twin-origin-legend')).toContainText('Inferido')
  await scenario(request, 'desconectado')
  await expect(viewer).toHaveAttribute('data-live', 'false', { timeout: 45_000 })
  await expect(viewer.getByTestId('twin3d-origin-sustrato')).toHaveText('OFF')
  await expect(viewer.getByTestId('twin3d-label-sustrato')).toHaveAttribute('data-origin', 'DESCONECTADO')
  await expect(viewer.getByTestId('twin3d-label-sustrato')).toHaveAttribute('aria-label', /Dato desconectado/)
  await scenario(request, 'normal')
})

test.describe('móvil: el scroll de la página no queda atrapado por el lienzo', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('el lienzo empieza sin capturar el gesto vertical y se activa con un botón claro', async ({ page }) => {
    const viewer = await openSummary(page)
    const touch = () => viewer.locator('canvas').evaluate((c) => (globalThis as unknown as { getComputedStyle(e: unknown): { touchAction: string } }).getComputedStyle(c).touchAction)
    await expect(viewer).toHaveAttribute('data-interactive', 'false')
    expect(await touch()).toBe('pan-y')
    const activate = viewer.getByTestId('twin3d-activate')
    await expect(activate).toBeVisible()
    expect((await activate.boundingBox())!.height).toBeGreaterThanOrEqual(43)
    // el desplazamiento de la página funciona estando sobre el visor
    const box = (await viewer.locator('canvas').boundingBox())!
    const y0 = await page.evaluate(() => (globalThis as unknown as { scrollY: number }).scrollY)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, 300)
    await expect.poll(() => page.evaluate(() => (globalThis as unknown as { scrollY: number }).scrollY)).toBeGreaterThan(y0)
    await viewer.getByTestId('twin3d-activate').scrollIntoViewIfNeeded()
    await activate.tap()
    await expect(viewer).toHaveAttribute('data-interactive', 'true')
    expect(await touch()).toBe('none')
    await expect(activate).toHaveCount(0)
    // y se puede soltar de nuevo para seguir desplazando la página
    await viewer.getByTestId('twin3d-interaction').tap()
    await expect(viewer).toHaveAttribute('data-interactive', 'false')
    expect(await touch()).toBe('pan-y')
    // las tarjetas siguen enfocando el modelo en pantallas táctiles
    await page.getByTestId('metric-humedad_suelo-select').tap()
    await expect(viewer).toHaveAttribute('data-selected', 'sustrato')
  })
})
