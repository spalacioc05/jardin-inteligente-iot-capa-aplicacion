/**
 * Reglas del firmware verificadas de extremo a extremo contra el backend real y el simulador.
 *
 * Se observan EFECTOS (telemetría emitida, órdenes persistidas, calidad registrada), no colores de la UI.
 * Todo ocurre sobre el dispositivo SIMULADO: no se toca hardware físico.
 */
import { expect, test, type APIRequestContext } from '@playwright/test'

const API = '/api/v1'
const SIM = 'SIM_Jardin_Nodo1'

type Tel = {
  humedad_suelo: number | null
  distancia_tanque_cm: number | null
  bomba: boolean
  iluminacion: boolean
  buzzer: boolean
  indicador: string
  emergencia: boolean
  modo_bomba: string
  modo_iluminacion: string
  secuencia: number
  sesion_arranque: string
  received_at: string
  calidad: Record<string, string>
}

const status = async (r: APIRequestContext) => (await (await r.get(`${API}/devices/${SIM}/status`)).json()) as { telemetry: Tel; scenario: string }

async function waitTel(r: APIRequestContext, pred: (t: Tel) => boolean, timeout = 20_000) {
  await expect.poll(async () => pred((await status(r)).telemetry), { timeout, intervals: [250] }).toBe(true)
  return (await status(r)).telemetry
}

async function scenario(r: APIRequestContext, name: string) {
  const res = await r.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: name } })
  expect(res.ok(), await res.text()).toBeTruthy()
  await expect.poll(async () => (await status(r)).scenario, { timeout: 10_000 }).toBe(name)
}

async function send(r: APIRequestContext, data: Record<string, unknown>) {
  const id = crypto.randomUUID()
  const res = await r.post(`${API}/devices/${SIM}/commands`, { data: { command_id: id, ...data } })
  return { id, res, body: await res.json() }
}

async function confirmed(r: APIRequestContext, id: string) {
  await expect.poll(async () => (await (await r.get(`${API}/commands/${id}`)).json()).state, { timeout: 25_000 }).toBe('CONFIRMADO')
}

async function setMode(r: APIRequestContext, comando: 'MODO_BOMBA' | 'MODO_ILUMINACION', estado: 'AUTO' | 'MANUAL') {
  const { id, res } = await send(r, { comando, estado })
  expect(res.ok()).toBeTruthy()
  await confirmed(r, id)
}

async function blockedReasons(r: APIRequestContext, data: Record<string, unknown>): Promise<string[]> {
  const { res, body } = await send(r, data)
  expect(res.status(), JSON.stringify(body)).toBe(409)
  expect(body.error.code).toBe('COMMAND_BLOCKED')
  expect(body.error.details.command.state).toBe('RECHAZADO')
  return body.error.details.reasons
}

async function cfg(r: APIRequestContext) {
  return (await (await r.get(`${API}/devices/${SIM}/configuration`)).json()) as {
    desired: Record<string, number>; desired_version: number; applied_version: number | null; status: string
  }
}

test.describe.configure({ mode: 'serial' })
test.afterAll(async ({ request }) => {
  await request.post(`${API}/devices/${SIM}/configuration/restore`)
  await request.post(`${API}/devices/${SIM}/simulator/faults`, { data: { sensor: 'distancia', active: false } })
  await scenario(request, 'normal')
})

test('distancia 4–5 cm: LED amarillo, sin buzzer, la bomba no arranca ni por orden manual', async ({ request }) => {
  await scenario(request, 'tanque_bajo')
  await setMode(request, 'MODO_BOMBA', 'MANUAL')
  const t = await waitTel(request, (x) => x.distancia_tanque_cm !== null && x.distancia_tanque_cm >= 4 && x.distancia_tanque_cm <= 5)
  expect(t.indicador).toBe('AMARILLO')
  expect(t.buzzer).toBe(false)
  expect(t.emergencia).toBe(false)
  expect(t.bomba).toBe(false)
  expect(await blockedReasons(request, { comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: 5 })).toContain('NIVEL_TANQUE_INSUFICIENTE')
})

test('distancia > 5 cm: LED rojo + buzzer, bomba apagada aunque el suelo esté seco y el modo sea automático', async ({ request }) => {
  await scenario(request, 'emergencia_tanque')
  await setMode(request, 'MODO_BOMBA', 'AUTO')
  const t = await waitTel(request, (x) => (x.distancia_tanque_cm ?? 0) > 5 && x.emergencia)
  expect(t.indicador).toBe('ROJO')
  expect(t.buzzer).toBe(true)
  expect(t.bomba).toBe(false)
  expect(t.humedad_suelo).toBeLessThan(50) // suelo seco: sin la emergencia la bomba regaría
  await new Promise((r) => setTimeout(r, 6_000))
  expect((await status(request)).telemetry.bomba).toBe(false)
  await setMode(request, 'MODO_BOMBA', 'MANUAL')
  expect(await blockedReasons(request, { comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: 5 })).toContain('EMERGENCIA_TANQUE')
})

test('ultrasónico inválido: se guarda NULL (nunca 0), LED rojo + buzzer, bomba bloqueada y alerta crítica registrada', async ({ request }) => {
  await scenario(request, 'fallo_sensor')
  const t = await waitTel(request, (x) => x.distancia_tanque_cm === null)
  expect(['INVALIDA', 'SIN_DATO']).toContain(t.calidad.distancia) // jamás 'OK' sin lectura
  expect(t.indicador).toBe('ROJO')
  expect(t.buzzer).toBe(true)
  expect(t.bomba).toBe(false)
  expect(await blockedReasons(request, { comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: 5 })).toContain('SENSOR_DISTANCIA_INVALIDO')
  // persistencia: ninguna fila de telemetría convierte el fallo en 0
  const rows = (await (await request.get(`${API}/devices/${SIM}/telemetry?limit=50`)).json()).items as Tel[]
  expect(rows.filter((x) => x.distancia_tanque_cm === 0)).toHaveLength(0)
  expect(rows.some((x) => x.distancia_tanque_cm === null)).toBe(true)
  // la ausencia de lectura no pasa inadvertida: genera una alerta crítica persistida
  const events = (await (await request.get(`${API}/events?device_id=${SIM}&page_size=50`)).json()).items as Array<{ type: string; severity: string; simulated: boolean; details: { distancia_cm: number | null } }>
  const alert = events.find((e) => e.type === 'TANK_EMERGENCY')
  expect(alert, 'alerta TANK_EMERGENCY').toBeTruthy()
  expect(alert!.severity).toBe('critical')
  expect(alert!.simulated).toBe(true)
  expect(alert!.details.distancia_cm).toBeNull()
})

test('iluminación automática con luz ≤ 3 % y el indicador del tanque es independiente de la fotorresistencia', async ({ request }) => {
  await scenario(request, 'oscuridad')
  await setMode(request, 'MODO_ILUMINACION', 'AUTO')
  const t = await waitTel(request, (x) => x.iluminacion)
  expect(t.indicador).toBe('VERDE') // tanque seguro: la oscuridad no cambia el LED del tanque
  expect(t.buzzer).toBe(false)
  await scenario(request, 'normal')
  const day = await waitTel(request, (x) => !x.iluminacion)
  expect(day.indicador).toBe('VERDE')
})

test('riego automático: arranca con suelo < 50 % y se detiene al alcanzar 50 %', async ({ request }) => {
  await scenario(request, 'suelo_seco')
  await setMode(request, 'MODO_BOMBA', 'AUTO')
  const started = await waitTel(request, (x) => x.bomba, 30_000)
  expect(started.humedad_suelo).toBeLessThan(50)
  const stopped = await waitTel(request, (x) => !x.bomba, 45_000)
  expect(stopped.humedad_suelo).toBeGreaterThanOrEqual(49) // filtro de 8 muestras: tolera el retardo del promedio
  await expect
    .poll(async () => (await status(request)).telemetry.humedad_suelo, { timeout: 5_000 })
    .toBeGreaterThanOrEqual(50)
})

test('bomba: máximo 30 s continuos y reposo de 5 s, aunque el suelo siga seco (umbral 100 %)', async ({ request }) => {
  test.setTimeout(120_000)
  const before = await cfg(request)
  const upd = await request.put(`${API}/devices/${SIM}/configuration`, {
    data: { values: { ...before.desired, umbral_humedad_suelo_pct: 100 }, expected_version: before.desired_version },
  })
  expect(upd.ok(), await upd.text()).toBeTruthy()
  await expect.poll(async () => (await cfg(request)).status, { timeout: 20_000 }).toBe('CONFIRMADA')
  await scenario(request, 'suelo_seco')
  await setMode(request, 'MODO_BOMBA', 'AUTO')

  const runs: Array<{ on: number; off?: number }> = []
  let prev = false
  const deadline = Date.now() + 80_000
  while (Date.now() < deadline && !(runs.length >= 2 && runs[1].off)) {
    const t = (await status(request)).telemetry
    const now = Date.now()
    if (t.bomba && !prev) runs.push({ on: now })
    if (!t.bomba && prev) runs[runs.length - 1].off = now
    prev = t.bomba
    await new Promise((r) => setTimeout(r, 200))
  }
  expect(runs.length).toBeGreaterThanOrEqual(2)
  const first = runs[0]
  expect(first.off).toBeTruthy()
  const ran = (first.off! - first.on) / 1000
  expect(ran).toBeGreaterThanOrEqual(29)
  expect(ran).toBeLessThanOrEqual(31.5) // 30 s + resolución del muestreo
  const rest = (runs[1].on - first.off!) / 1000
  expect(rest).toBeGreaterThanOrEqual(4.5) // reposo de 5 s (± resolución del muestreo)
  await request.post(`${API}/devices/${SIM}/configuration/restore`)
})

test('los parámetros no pueden saltarse la validación ni tocar los límites críticos', async ({ request }) => {
  const before = await cfg(request)
  const v = before.desired
  const put = (values: Record<string, unknown>) =>
    request.put(`${API}/devices/${SIM}/configuration`, { data: { values, expected_version: before.desired_version } })
  const bad: Array<[string, Record<string, unknown>]> = [
    ['humedad > 100', { ...v, umbral_humedad_suelo_pct: 101 }],
    ['humedad negativa', { ...v, umbral_humedad_suelo_pct: -1 }],
    ['riego > 30 s (límite crítico)', { ...v, duracion_manual_s: 31 }],
    ['riego 0 s', { ...v, duracion_manual_s: 0 }],
    ['intervalo < 2 s', { ...v, intervalo_telemetria_s: 1 }],
    ['límite crítico editable', { ...v, pump_max_continuous_s: 300 }],
    ['distancia de corte editable', { ...v, distancia_corte_bomba_cm: 9 }],
    ['texto', { ...v, umbral_humedad_suelo_pct: 'mucho' }],
  ]
  for (const [name, values] of bad) {
    const res = await put(values)
    expect(res.status(), name).toBe(422)
  }
  expect((await cfg(request)).desired_version, 'ninguna petición inválida crea versión').toBe(before.desired_version)
  // orden de riego fuera de rango
  const big = await request.post(`${API}/devices/${SIM}/commands`, { data: { comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: 31 } })
  expect(big.status()).toBe(422)
  const fake = await request.post(`${API}/devices/${SIM}/commands`, { data: { comando: 'RIEGO_MANUAL', estado: 'AUTO' } })
  expect(fake.status()).toBe(422)
})

test('cambio de parámetros: versión deseada → aplicada, historial y restauración', async ({ request }) => {
  const before = await cfg(request)
  const res = await request.put(`${API}/devices/${SIM}/configuration`, {
    data: { values: { ...before.desired, umbral_humedad_suelo_pct: 45 }, expected_version: before.desired_version },
  })
  expect(res.ok()).toBeTruthy()
  const pending = await res.json()
  expect(pending.desired_version).toBe(before.desired_version + 1)
  expect(pending.desired.umbral_humedad_suelo_pct).toBe(45)
  await expect.poll(async () => (await cfg(request)).applied_version, { timeout: 20_000 }).toBe(pending.desired_version)
  // control optimista: reutilizar la versión vieja devuelve conflicto
  const stale = await request.put(`${API}/devices/${SIM}/configuration`, {
    data: { values: { ...before.desired, umbral_humedad_suelo_pct: 40 }, expected_version: before.desired_version },
  })
  expect(stale.status()).toBe(409)
  const restored = await (await request.post(`${API}/devices/${SIM}/configuration/restore`)).json()
  expect(restored.desired.umbral_humedad_suelo_pct).toBe(50)
  expect(restored.desired.umbral_iluminacion_pct).toBe(3)
  await expect.poll(async () => (await cfg(request)).applied_version, { timeout: 20_000 }).toBe(restored.desired_version)
  // auditoría: los cambios dejan rastro
  const audit = await (await request.get(`${API}/audit-logs`)).json()
  const actions = JSON.stringify(audit)
  expect(actions).toContain('config')
})

test('orden con TTL corto sin confirmación del dispositivo caduca como EXPIRADO, nunca como ejecutada', async ({ request }) => {
  await setMode(request, 'MODO_ILUMINACION', 'MANUAL')
  await request.post(`${API}/devices/${SIM}/simulator/scenario`, { data: { scenario: 'desconectado' } })
  const { id, res } = await send(request, { comando: 'ILUMINACION_MANUAL', estado: 'ON', ttl_s: 2 })
  // con el dispositivo desconectado la orden se acepta o se rechaza, pero nunca queda confirmada
  if (res.ok()) {
    await expect.poll(async () => (await (await request.get(`${API}/commands/${id}`)).json()).state, { timeout: 15_000 }).toMatch(/EXPIRADO|RECHAZADO|FALLIDO/)
  }
  const final = await (await request.get(`${API}/commands/${id}`)).json()
  expect(final.state).not.toBe('CONFIRMADO')
  await scenario(request, 'normal')
  await setMode(request, 'MODO_ILUMINACION', 'AUTO')
})
