import { describe, expect, it } from 'vitest'
import { checkInvariants, compareRuns, runScenario, runToCsv, runToJson, type LabRun } from './engine'
import { SCENARIOS, scenarioById } from './scenarios'

const run = (id: string, o = {}) => runScenario(scenarioById(id)!, o)
const events = (r: LabRun) => r.events.map((e) => e.message).join('\n')

describe('laboratorio virtual: determinismo', () => {
  it('declara exactamente 12 escenarios con id único', () => {
    expect(SCENARIOS).toHaveLength(12)
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(12)
  })
  it('misma entrada ⇒ misma salida y misma huella', () => {
    for (const s of SCENARIOS) {
      const a = runScenario(s), b = runScenario(s)
      expect(b.fingerprint).toBe(a.fingerprint)
      expect(JSON.stringify(b.samples)).toBe(JSON.stringify(a.samples))
    }
  })
  it('un parámetro distinto cambia la huella', () => {
    expect(run('riego-automatico', { soilThreshold: 60 }).fingerprint).not.toBe(run('riego-automatico').fingerprint)
  })
  it('rechaza parámetros fuera de rango', () => {
    const s = scenarioById('operacion-normal')!
    expect(() => runScenario(s, { durationS: 0 })).toThrow(RangeError)
    expect(() => runScenario(s, { soilThreshold: 101 })).toThrow(RangeError)
    expect(() => runScenario(s, { lightThreshold: -1 })).toThrow(RangeError)
  })
})

describe('laboratorio virtual: las 12 trazas respetan las invariantes de seguridad', () => {
  for (const s of SCENARIOS) {
    it(s.id, () => {
      const r = runScenario(s)
      expect(r.invariants.filter((i) => !i.ok), JSON.stringify(r.invariants.filter((i) => !i.ok))).toEqual([])
    })
  }
})

describe('laboratorio virtual: comportamiento esperado por escenario', () => {
  it('operación normal: sin riego, LED verde, sin buzzer ni lámpara', () => {
    const r = run('operacion-normal')
    expect(r.summary.pumpRuns).toBe(0)
    expect(r.summary.secondsByLed.VERDE).toBe(r.samples.length)
    expect(r.summary.buzzerSeconds).toBe(0)
    expect(r.summary.lampSeconds).toBe(0)
  })
  it('riego automático: arranca, sube la humedad y se detiene en el umbral', () => {
    const r = run('riego-automatico')
    expect(r.summary.pumpRuns).toBeGreaterThanOrEqual(1)
    expect(r.summary.soilEnd).toBeGreaterThan(r.summary.soilStart)
    expect(events(r)).toContain('SUELO_HUMEDO')
    expect(r.summary.nominalVolumeL).toBeCloseTo((r.summary.runtimeS * 240) / 3600, 6)
  })
  it('tanque bajo: amarillo, sin buzzer y sin riego', () => {
    const r = run('tanque-bajo')
    expect(r.summary.pumpRuns).toBe(0)
    expect(r.summary.secondsByLed.AMARILLO).toBe(r.samples.length)
    expect(r.summary.buzzerSeconds).toBe(0)
  })
  it('emergencia y fallo del ultrasónico: rojo + buzzer, sin riego', () => {
    for (const id of ['emergencia-tanque', 'fallo-ultrasonico']) {
      const r = run(id)
      expect(r.summary.pumpRuns).toBe(0)
      expect(r.summary.secondsByLed.ROJO).toBe(r.samples.length)
      expect(r.summary.buzzerSeconds).toBe(r.samples.length)
    }
  })
  it('fallo del suelo: no riega y el tanque sigue verde', () => {
    const r = run('fallo-suelo')
    expect(r.summary.pumpRuns).toBe(0)
    expect(r.summary.secondsByLed.VERDE).toBe(r.samples.length)
  })
  it('oscuridad: lámpara encendida con el indicador del tanque independiente', () => {
    const r = run('oscuridad')
    expect(r.summary.lampSeconds).toBeGreaterThan(100)
    expect(r.summary.secondsByLed.VERDE).toBe(r.samples.length)
  })
  it('30 s y reposo: activaciones de 30 s separadas por reposo', () => {
    const r = run('bomba-30s-y-reposo')
    expect(r.summary.longestRunS).toBe(30)
    expect(r.summary.pumpRuns).toBeGreaterThanOrEqual(3)
    expect(events(r)).toContain('tiempo máximo')
    expect(events(r)).toContain('NIVEL_TANQUE_INSUFICIENTE') // el modelo vacía el tanque con la bomba activa
  })
  it('el tanque se agota: parada por seguridad y LED amarillo', () => {
    const r = run('tanque-se-agota')
    expect(events(r)).toContain('NIVEL_TANQUE_INSUFICIENTE')
    expect(r.summary.safetyStops).toBeGreaterThanOrEqual(1)
    expect(r.samples.at(-1)!.led).toBe('AMARILLO')
  })
  it('manual bloqueado: primera orden rechazada por el tanque y la segunda aceptada', () => {
    const r = run('manual-bloqueado-por-seguridad')
    expect(events(r)).toContain('RECHAZADA: NIVEL_TANQUE_INSUFICIENTE')
    expect(events(r)).toContain('Orden de riego manual aceptada')
    expect(r.summary.rejectedOrders).toBe(1)
    expect(r.summary.runtimeS).toBe(10)
  })
  it('manual en automático: rechazos por MODO_AUTOMATICO_ACTIVO y SUELO_HUMEDO', () => {
    const r = run('manual-en-automatico')
    expect(events(r)).toContain('MODO_AUTOMATICO_ACTIVO')
    expect(events(r)).toContain('SUELO_HUMEDO')
    expect(r.summary.pumpRuns).toBe(0)
  })
  it('fallo y recuperación: se detiene con sensor inválido y reanuda después', () => {
    const r = run('fallo-y-recuperacion')
    expect(events(r)).toContain('SENSOR_DISTANCIA_INVALIDO')
    expect(r.summary.pumpRuns).toBeGreaterThanOrEqual(2)
    const during = r.samples.filter((s) => s.t >= 21 && s.t < 60)
    expect(during.every((s) => !s.pump && s.buzzer)).toBe(true)
  })
})

describe('invariantes: detectan una traza que rompe las reglas', () => {
  const good = run('riego-automatico')
  const p = { soilThreshold: 50, lightThreshold: 3 }
  it('bomba encendida con el tanque en emergencia', () => {
    const bad = good.samples.map((s) => (s.t === 5 ? { ...s, pump: true, dist: 7 } : s))
    expect(checkInvariants(bad, p).find((i) => i.id === 'INV-01')).toMatchObject({ ok: false, firstViolationS: 5 })
  })
  it('activación de más de 30 s', () => {
    const bad = good.samples.map((s) => ({ ...s, pump: s.t >= 10 && s.t <= 50, dist: 2.8, soil: 20 }))
    expect(checkInvariants(bad, p).find((i) => i.id === 'INV-03')?.ok).toBe(false)
  })
  it('rearranque sin reposo', () => {
    const bad = good.samples.map((s) => ({ ...s, pump: (s.t >= 10 && s.t < 20) || (s.t >= 22 && s.t < 30), dist: 2.8, soil: 20 }))
    expect(checkInvariants(bad, p).find((i) => i.id === 'INV-04')?.ok).toBe(false)
  })
  it('buzzer sin LED rojo y lámpara que no sigue a la luz', () => {
    const a = good.samples.map((s) => (s.t === 3 ? { ...s, buzzer: true } : s))
    expect(checkInvariants(a, p).find((i) => i.id === 'INV-05')?.ok).toBe(false)
    const b = good.samples.map((s) => (s.t === 3 ? { ...s, lamp: true, light: 55 } : s))
    expect(checkInvariants(b, p).find((i) => i.id === 'INV-06')?.ok).toBe(false)
  })
})

describe('comparación y exportación', () => {
  it('compara dos ejecuciones con distinto umbral', () => {
    const a = run('riego-automatico'), b = run('riego-automatico', { soilThreshold: 70 })
    const rows = compareRuns(a, b)
    const vol = rows.find((r) => r.metric === 'Volumen nominal')!
    expect(vol.b).toBeGreaterThan(vol.a)
    expect(vol.delta).toBeCloseTo(vol.b - vol.a, 2)
  })
  it('el CSV y el JSON rotulan el origen como simulación de laboratorio', () => {
    const r = run('oscuridad')
    const csv = runToCsv(r).trim().split('\n')
    expect(csv).toHaveLength(r.samples.length + 1)
    expect(csv[1]).toMatch(/^laboratorio_virtual,true,lab-1,oscuridad,0,/)
    const j = JSON.parse(runToJson(r))
    expect(j).toMatchObject({ origen: 'laboratorio_virtual', simulado: true, huella: r.fingerprint })
    expect(j.muestras).toHaveLength(r.samples.length)
  })
})
