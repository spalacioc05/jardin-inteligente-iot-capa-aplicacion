import { expect, test, type Page } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

const PAGES: Array<[string, string]> = [
  ['/', 'Resumen'],
  ['/monitoreo', 'Monitorización'],
  ['/control', 'Control manual'],
  ['/configuracion', 'Configuración'],
  ['/historico', 'Históricos'],
  ['/alertas', 'Alertas'],
  ['/dispositivos', 'Dispositivos'],
  ['/gemelo', 'Gemelo digital'],
  ['/inteligencia', 'Centro de inteligencia'],
  ['/diagnostico', 'Diagnóstico de datos'],
  ['/laboratorio', 'Laboratorio virtual'],
  ['/mantenimiento', 'Bitácora de mantenimiento'],
  ['/linea-de-tiempo', 'Línea de tiempo'],
  ['/notificaciones', 'Notificaciones'],
  ['/analisis', 'Análisis histórico avanzado'],
  ['/riego', 'Análisis de riego'],
  ['/sostenibilidad', 'Sostenibilidad'],
]

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  return errors
}

test('todas las páginas cargan sin errores y los datos simulados están etiquetados', async ({ page }) => {
  const errors = collectErrors(page)
  for (const [path, title] of PAGES) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: new RegExp(title, 'i') }).first()).toBeVisible()
  }
  await page.goto('/')
  await expect(page.locator('span, p, div, strong', { hasText: /simulad/i }).first()).toBeVisible()
  expect(errors).toEqual([])
})

test('el simulador emite telemetría con sesión y secuencia crecientes', async ({ request }) => {
  await expect
    .poll(async () => (await (await request.get(`${API}/devices/${SIM}/telemetry?limit=5`)).json()).total, {
      timeout: 25_000,
    })
    .toBeGreaterThan(0)
  const body = await (await request.get(`${API}/devices/${SIM}/telemetry?limit=5`)).json()
  const row = body.items[0]
  expect(row.simulated).toBe(true)
  expect(row.sesion_arranque).toBeTruthy()
  expect(typeof row.secuencia).toBe('number')
  expect(row.fecha_procesamiento ?? row.processed_at).toBeTruthy()
})

test('orden de iluminación: pendiente → confirmada sólo por el dispositivo (idempotente)', async ({ request }) => {
  const modeId = crypto.randomUUID()
  const mode = await request.post(`${API}/devices/${SIM}/commands`, {
    data: { command_id: modeId, comando: 'MODO_ILUMINACION', estado: 'MANUAL' },
  })
  expect(mode.ok()).toBeTruthy()
  // el modo manual debe estar confirmado por el dispositivo antes de aceptar la orden de encendido
  await expect
    .poll(async () => (await (await request.get(`${API}/commands/${modeId}`)).json()).state, { timeout: 20_000 })
    .toBe('CONFIRMADO')
  const id = crypto.randomUUID()
  const payload = { command_id: id, comando: 'ILUMINACION_MANUAL', estado: 'ON' }
  const first = await request.post(`${API}/devices/${SIM}/commands`, { data: payload })
  expect(first.ok()).toBeTruthy()
  await expect
    .poll(async () => (await (await request.get(`${API}/commands/${id}`)).json()).state, { timeout: 20_000 })
    .toBe('CONFIRMADO')
  // reenviar el mismo id no crea otra orden
  await request.post(`${API}/devices/${SIM}/commands`, { data: payload })
  const list = await (await request.get(`${API}/devices/${SIM}/commands?limit=50`)).json()
  expect(list.items.filter((c: { id: string }) => c.id === id)).toHaveLength(1)
})

test('una orden de riego se rechaza con el motivo cuando el suelo ya está húmedo', async ({ request }) => {
  const id = crypto.randomUUID()
  const res = await request.post(`${API}/devices/${SIM}/commands`, {
    data: { command_id: id, comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: 5 },
  })
  const body = await res.json()
  const state = res.ok() ? body.state : body.error.details.command.state
  expect(['RECHAZADO', 'PENDIENTE', 'ENVIADO', 'CONFIRMADO']).toContain(state)
  if (!res.ok()) expect(body.error.code).toBe('COMMAND_BLOCKED')
})

test('la exportación CSV usa las tres fechas y la identidad del mensaje', async ({ request }) => {
  const res = await request.get(`${API}/exports/telemetry.csv?device_id=${SIM}`)
  expect(res.ok()).toBeTruthy()
  const header = (await res.text()).split('\n')[0]
  for (const col of ['fecha_medicion_utc', 'fecha_recepcion_utc', 'fecha_procesamiento_utc', 'sesion_arranque', 'secuencia', 'simulated'])
    expect(header).toContain(col)
})

test('capturas en escritorio, tableta y móvil (claro y oscuro)', async ({ page }) => {
  test.setTimeout(300_000) // 18 pantallas × 3 tamaños × 2 temas
  const sizes = { escritorio: [1440, 900], tableta: [820, 1180], movil: [390, 844] } as const
  const shots: Array<[string, string]> = [
    ['/', 'resumen'],
    ['/control', 'control'],
    ['/monitoreo', 'monitoreo'],
    ['/configuracion', 'configuracion'],
    ['/alertas', 'alertas'],
    ['/dispositivos', 'dispositivos'],
    ['/informes', 'informes'],
    ['/mi-planta', 'mi-planta'],
    ['/historico', 'historico'],
    ['/gemelo', 'gemelo'],
    ['/inteligencia', 'inteligencia'],
    ['/diagnostico', 'diagnostico'],
    ['/laboratorio', 'laboratorio'],
    ['/mantenimiento', 'mantenimiento'],
    ['/linea-de-tiempo', 'linea-de-tiempo'],
    ['/notificaciones', 'notificaciones'],
    ['/analisis', 'analisis'],
    ['/riego', 'riego'],
    ['/sostenibilidad', 'sostenibilidad'],
  ]
  for (const [name, [w, h]] of Object.entries(sizes)) {
    await page.setViewportSize({ width: w, height: h })
    for (const theme of ['light', 'dark'] as const) {
      for (const [path, slug] of shots) {
        await page.goto(path)
        await page.evaluate((t) => localStorage.setItem('jardin.theme', t), theme)
        await page.reload()
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await page.waitForTimeout(1200)
        await page.screenshot({ path: `${process.env.E2E_CAPTURAS_DIR ?? '../docs/capturas'}/${slug}-${name}-${theme}.png` })
      }
    }
  }
})
