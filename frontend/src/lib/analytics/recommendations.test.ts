import { describe, expect, it } from 'vitest'
import type { Cycle } from './cycles'
import type { Prediction } from './prediction'
import { generateRecommendations, type RecommendationContext } from './recommendations'
import type { Sample } from './samples'
import { telemetry } from '@/test/fixtures'

const NOW = Date.parse('2026-12-02T12:00:00Z')
const sample = (i: number, o: Partial<Sample> = {}): Sample => ({
  t: NOW - (100 - i) * 5000, session: 's', seq: i, simulated: true, pump: false, light: false, soil: 40, distance: 2.8, mode: 'AUTO', lockout: false, ...o,
})
const ctx = (o: Partial<RecommendationContext> = {}): RecommendationContext => ({
  nowMs: NOW, connection: 'ONLINE', stale: false, telemetry: telemetry({ humedad_suelo: 62, distancia_tanque_cm: 2.8 }),
  soilThreshold: 50, lightThreshold: 3, prediction: null, cycles: [], samples: [], ...o,
})
const ids = (c: RecommendationContext) => generateRecommendations(c).map((r) => r.id)
const cycle = (o: Partial<Cycle>): Cycle => ({
  id: 'c', session: 's', simulated: true, status: 'completo', startMs: NOW - 120_000, endMs: NOW - 100_000, durationS: 20, uncertaintyS: 5,
  soilBefore: 35, soilAfter: 36, soilDeltaPp: 1, distanceBefore: 2.8, distanceAfter: 2.9, mode: 'AUTO', startCause: 'x', stopCause: null, nominalVolumeL: 1.3, notes: [], ...o,
})

describe('recomendaciones', () => {
  it('condiciones normales: ninguna recomendación', () => {
    expect(ids(ctx())).toEqual([])
  })

  it('sin datos: sólo informa la ausencia de datos y nada más', () => {
    expect(ids(ctx({ telemetry: null, connection: 'UNKNOWN' }))).toEqual(['R-DATOS-01'])
    expect(ids(ctx({ stale: true, connection: 'OFFLINE', telemetry: telemetry({ distancia_tanque_cm: 9 }) }))).toEqual(['R-DATOS-01'])
  })

  it('límites del tanque: 3,99 seguro · 4 y 5 advertencia · 5,01 emergencia · inválida crítica', () => {
    const d = (v: number | null) => ids(ctx({ telemetry: telemetry({ distancia_tanque_cm: v }) }))
    expect(d(3.99)).toEqual([])
    expect(d(4)).toEqual(['R-TANQUE-03'])
    expect(d(5)).toEqual(['R-TANQUE-03'])
    expect(d(5.01)).toEqual(['R-TANQUE-02'])
    expect(d(null)).toEqual(['R-TANQUE-01'])
    expect(d(1.5)).toEqual(['R-TANQUE-01']) // por debajo de 2 cm: inválida
  })

  it('cada recomendación trae regla, evidencia, acción, severidad y momento', () => {
    const r = generateRecommendations(ctx({ telemetry: telemetry({ distancia_tanque_cm: 7 }) }))[0]
    if (!r) throw new Error('sin recomendación')
    expect(r.rule).toBe('R-TANQUE-02')
    expect(r.severity).toBe('critical')
    expect(r.kind).toBe('observacion')
    expect(r.evidence.length).toBeGreaterThan(0)
    expect(r.action).not.toBe('')
    expect(r.detectedAt).toBe(NOW)
  })

  it('suelo sin lectura válida', () => {
    expect(ids(ctx({ telemetry: telemetry({ humedad_suelo: null }) }))).toContain('R-SENS-01')
  })

  it('tendencia descendente cercana al umbral', () => {
    const prediction: Prediction = { status: 'ok', message: 'm', samplesUsed: 100, spanS: 3000, slopePerH: -4, r2: 0.97, etaMs: NOW + 3600_000, fittedNow: 54, line: [] }
    const r = generateRecommendations(ctx({ prediction }))[0]
    expect(r?.id).toBe('R-SUELO-01')
    expect((r?.evidence ?? []).join(' ')).toMatch(/no es probabilidad/)
    expect(ids(ctx({ prediction: { ...prediction, etaMs: NOW + 5 * 3600_000 } }))).toEqual([]) // lejano: no se anuncia
  })

  it('bomba inactiva con riego esperado: hipótesis, sólo si la condición persiste ≥ 60 s; humedad = umbral no la dispara', () => {
    const tel = telemetry({ humedad_suelo: 40, distancia_tanque_cm: 2.8, modo_bomba: 'AUTO', bomba: false, bloqueo_tiempo: false })
    const samples = Array.from({ length: 30 }, (_, i) => sample(70 + i))
    const r = generateRecommendations(ctx({ telemetry: tel, samples })).find((x) => x.id === 'R-SUELO-02')
    expect(r?.kind).toBe('hipotesis')
    expect(ids(ctx({ telemetry: tel, samples: samples.slice(-5) }))).not.toContain('R-SUELO-02')
    expect(ids(ctx({ telemetry: telemetry({ ...tel, humedad_suelo: 50 }), samples }))).not.toContain('R-SUELO-02')
    expect(ids(ctx({ telemetry: telemetry({ ...tel, distancia_tanque_cm: 4.5 }), samples }))).not.toContain('R-SUELO-02')
    expect(ids(ctx({ telemetry: telemetry({ ...tel, modo_bomba: 'MANUAL' }), samples }))).not.toContain('R-SUELO-02')
  })

  it('suelo bajo el umbral en modo manual: observación informativa, no hipótesis ni R-SUELO-02', () => {
    const tel = telemetry({ humedad_suelo: 20, distancia_tanque_cm: 2.8, modo_bomba: 'MANUAL' })
    expect(ids(ctx({ telemetry: tel }))).toEqual(['R-SUELO-03'])
    expect(ids(ctx({ telemetry: telemetry({ ...tel, humedad_suelo: 50 }) }))).toEqual([])
    expect(ids(ctx({ telemetry: telemetry({ ...tel, modo_bomba: 'AUTO' }) }))).not.toContain('R-SUELO-03')
  })

  it('ciclos: sin aumento observable es hipótesis; aumento ≥ 5 pp es observación favorable; incompletos se ignoran', () => {
    const flat = generateRecommendations(ctx({ cycles: [cycle({ soilDeltaPp: 0.4 })] })).find((r) => r.id === 'R-RIEGO-01')
    expect(flat?.kind).toBe('hipotesis')
    expect(flat?.description).toMatch(/no permiten distinguirlo/)
    expect(ids(ctx({ cycles: [cycle({ soilDeltaPp: 9 })] }))).toEqual(['R-RIEGO-02'])
    expect(ids(ctx({ cycles: [cycle({ status: 'incompleto', soilDeltaPp: null })] }))).toEqual([])
    expect(ids(ctx({ cycles: [cycle({ soilDeltaPp: null })] }))).toEqual([])
  })

  it('iluminación prolongada sólo tras el umbral de horas', () => {
    const on = telemetry({ iluminacion: true })
    const long = Array.from({ length: 100 }, (_, i) => sample(i, { light: true, t: NOW - (100 - i) * 180_000 })) // 5 h
    expect(ids(ctx({ telemetry: on, samples: long }))).toContain('R-LUZ-01')
    expect(ids(ctx({ telemetry: on, samples: long.slice(-10) }))).not.toContain('R-LUZ-01')
  })

  it('deduplicación: ejecutar dos veces produce los mismos ids, sin repeticiones; orden por severidad', () => {
    const c = ctx({ telemetry: telemetry({ distancia_tanque_cm: 7, humedad_suelo: null }) })
    const a = generateRecommendations(c)
    expect(a.map((r) => r.id)).toEqual(generateRecommendations(c).map((r) => r.id))
    expect(new Set(a.map((r) => r.id)).size).toBe(a.length)
    expect(a[0]?.severity).toBe('critical')
  })
})
