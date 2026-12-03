import { describe, expect, it } from 'vitest'
import { telemetry } from '@/test/fixtures'
import type { Telemetry } from '@/types/api'
import { diagnose } from './diagnostics'

const T0 = Date.parse('2026-12-02T10:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

/** n mensajes cada `every` s con ruido determinista en los sensores. */
function series(n: number, o: { every?: number; session?: string; seqFrom?: number; start?: number; over?: (i: number) => Partial<Telemetry> } = {}): Telemetry[] {
  const every = o.every ?? 5
  return Array.from({ length: n }, (_, i) => {
    const t = (o.start ?? T0) + i * every * 1000
    return telemetry({
      sesion_arranque: o.session ?? 'boot_a', secuencia: (o.seqFrom ?? 1) + i,
      reference_at: iso(t), recorded_at: iso(t - 500), received_at: iso(t),
      humedad_suelo: 60 + Math.sin(i) * 2, distancia_tanque_cm: 3 + (i % 3) * 0.05, iluminacion_pct: 40 + Math.cos(i), temperatura_ambiente: 24 + (i % 2), humedad_ambiente: 60 + (i % 3),
      ...o.over?.(i),
    })
  })
}
const now = (rows: Telemetry[]) => Date.parse(rows[rows.length - 1]!.reference_at) + 3000
const sensor = (r: ReturnType<typeof diagnose>, k: string) => r.sensors.find((s) => s.key === k)!

describe('diagnóstico de calidad de datos', () => {
  it('datos sanos: cadencia 5 s, disponibilidad 100 % y veredicto correcto', () => {
    const rows = series(120)
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(r.rows).toBe(120)
    expect(r.cadenceS).toBe(5)
    expect(r.availabilityPct).toBe(100)
    expect(r.completenessPct).toBe(100)
    expect(r.gaps).toEqual([])
    expect(r.missingSequence).toBe(0)
    expect(r.verdict).toBe('ok')
    expect(r.sensors.every((s) => s.verdict === 'ok' && s.validityPct === 100)).toBe(true)
    expect(r.findings).toEqual([])
  })

  it('detecta un hueco de recepción y los mensajes ausentes en la secuencia', () => {
    const all = series(120)
    const rows = [...all.slice(0, 40), ...all.slice(60)] // faltan 20 mensajes (100 s)
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(r.gaps).toHaveLength(1)
    expect(r.gaps[0]!.durationS).toBe(105)
    expect(r.missingSequence).toBe(20)
    expect(r.availabilityPct).toBeCloseTo((100 / 120) * 100, 1)
    expect(r.findings.map((f) => f.id)).toEqual(expect.arrayContaining(['D-HUECO-01', 'D-SEC-01']))
    expect(r.verdict).toBe('atencion')
  })

  it('una pérdida uniforme (1 de cada 3) se detecta por completitud aunque la cadencia observada parezca regular', () => {
    const all = series(100)
    const rows = all.filter((_, i) => i % 3 === 0 || i > 95)
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(r.cadenceS).toBe(15) // lo que «parece» ser la cadencia
    expect(r.availabilityPct).toBe(100) // la medida por cadencia observada no lo ve…
    expect(r.completenessPct).toBeLessThan(60) // …la secuencia sí
    expect(r.verdict).toBe('fallo')
    expect(r.findings.find((f) => f.id === 'D-DISP-01')?.severity).toBe('critical')
  })

  it('con el intervalo configurado la disponibilidad también refleja esa pérdida', () => {
    const rows = series(100).filter((_, i) => i % 3 === 0)
    const r = diagnose(rows, { nowMs: now(rows), expectedIntervalS: 5 })
    expect(r.availabilityPct).toBeLessThan(40)
  })

  it('descarta duplicados (misma sesión y secuencia) sin contarlos como mensajes', () => {
    const rows = series(50)
    const r = diagnose([...rows, ...rows.slice(10, 20)], { nowMs: now(rows) })
    expect(r.rows).toBe(50)
    expect(r.duplicates).toBe(10)
    expect(r.findings.some((f) => f.id === 'D-DUP-01')).toBe(true)
  })

  it('un reinicio cambia de sesión: no cuenta como hueco ni como secuencia ausente', () => {
    const a = series(30, { session: 'boot_a' })
    const b = series(30, { session: 'boot_b', start: T0 + 31 * 5000, seqFrom: 1 })
    const rows = [...a, ...b]
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(r.sessions).toBe(2)
    expect(r.restarts).toHaveLength(1)
    expect(r.missingSequence).toBe(0)
    expect(r.gaps).toEqual([])
  })

  it('retroceso de secuencia dentro de una misma sesión', () => {
    const rows = series(20)
    const a = rows[10]!, b = rows[11]!
    rows[10] = { ...a, secuencia: b.secuencia } // llegan intercambiadas: 12 antes que 11
    rows[11] = { ...b, secuencia: a.secuencia }
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(r.sequenceRegressions).toBe(1)
    expect(r.duplicates).toBe(0)
  })

  it('un sensor con la mitad de lecturas nulas falla y no contamina a los demás', () => {
    const rows = series(100, { over: (i) => (i % 2 ? { distancia_tanque_cm: null, calidad: { suelo: 'OK', distancia: 'SIN_DATO', luz: 'OK', temperatura: 'OK', humedad_aire: 'OK' } } : {}) })
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(sensor(r, 'distancia')).toMatchObject({ verdict: 'fallo', valid: 50, validityPct: 50 })
    expect(sensor(r, 'suelo').verdict).toBe('ok')
    expect(r.verdict).toBe('fallo')
  })

  it('una lectura con calidad INVALIDA no cuenta como válida aunque tenga valor', () => {
    const rows = series(40, { over: (i) => (i < 10 ? { calidad: { suelo: 'INVALIDA', distancia: 'OK', luz: 'OK', temperatura: 'OK', humedad_aire: 'OK' } } : {}) })
    const s = sensor(diagnose(rows, { nowMs: now(rows) }), 'suelo')
    expect(s.valid).toBe(30)
    expect(s.flagged).toBe(10)
  })

  it('sin ninguna lectura válida: fallo explícito', () => {
    const rows = series(30, { over: () => ({ humedad_suelo: null }) })
    const s = sensor(diagnose(rows, { nowMs: now(rows) }), 'suelo')
    expect(s.verdict).toBe('fallo')
    expect(s.reasons[0]).toMatch(/Ninguna lectura válida/)
  })

  it('racha plana: sospechosa en humedad del suelo (ruido de ADC) pero no en la distancia del tanque', () => {
    const rows = series(150, { over: () => ({ humedad_suelo: 41, distancia_tanque_cm: 3.1 }) }) // 12,5 min idénticos
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(sensor(r, 'suelo')).toMatchObject({ flatSuspicious: true, verdict: 'atencion' })
    expect(sensor(r, 'distancia')).toMatchObject({ flatSuspicious: false, verdict: 'ok' })
    expect(sensor(r, 'distancia').flatRun?.durationS).toBeGreaterThan(600)
  })

  it('saltos bruscos repetidos requieren atención', () => {
    const rows = series(40, { over: (i) => ({ humedad_suelo: i % 2 ? 20 : 80 }) })
    const s = sensor(diagnose(rows, { nowMs: now(rows) }), 'suelo')
    expect(s.abruptChanges).toBeGreaterThanOrEqual(3)
    expect(s.verdict).toBe('atencion')
  })

  it('un salto a través de un hueco no cuenta como brusco', () => {
    const a = series(10, { over: () => ({ humedad_suelo: 20 }) })
    const b = series(10, { start: T0 + 3600_000, seqFrom: 11, over: () => ({ humedad_suelo: 80 }) })
    const r = diagnose([...a, ...b], { nowMs: T0 + 3700_000 })
    expect(sensor(r, 'suelo').abruptChanges).toBe(0)
  })

  it('datos desactualizados', () => {
    const rows = series(30)
    const r = diagnose(rows, { nowMs: now(rows) + 600_000 })
    expect(r.findings.some((f) => f.id === 'D-FRESCURA-01')).toBe(true)
    expect(r.verdict).toBe('atencion')
  })

  it('latencia de recepción y horas no fiables', () => {
    const rows = series(40, { over: (i) => (i < 5 ? { timestamp_source: 'RECEPCION', recorded_at: null } : i === 7 ? { recorded_at: iso(T0 + 7 * 5000 + 60_000) } : {}) })
    const r = diagnose(rows, { nowMs: now(rows) })
    expect(r.untrustedTimestamps).toBe(5)
    expect(r.latency).toMatchObject({ negative: 1 })
    expect(r.latency!.medianS).toBeCloseTo(0.5, 5)
    expect(r.findings.some((f) => f.id === 'D-HORA-02')).toBe(true)
  })

  it('con menos de 10 mensajes no declara «sin hallazgos»: avisa de que no hay base suficiente', () => {
    const few = series(5)
    const r = diagnose(few, { nowMs: now(few) })
    expect(r.verdict).toBe('sin_datos')
    expect(r.sensors.every((s) => s.verdict === 'sin_datos')).toBe(true)
    expect(r.findings.map((f) => f.id)).toContain('D-DATOS-01')
    const enough = series(10)
    expect(diagnose(enough, { nowMs: now(enough) }).verdict).toBe('ok')
  })

  it('con pocos mensajes un fallo evidente sigue informándose', () => {
    const few = series(6, { over: () => ({ distancia_tanque_cm: null, calidad: { suelo: 'OK', distancia: 'SIN_DATO', luz: 'OK', temperatura: 'OK', humedad_aire: 'OK' } }) })
    const r = diagnose(few, { nowMs: now(few) })
    expect(r.verdict).toBe('fallo')
    expect(r.sensors.find((s) => s.key === 'distancia')?.verdict).toBe('fallo')
  })

  it('ventana vacía: «sin datos», sin afirmar nada de los sensores', () => {
    const r = diagnose([], { nowMs: T0 })
    expect(r.verdict).toBe('sin_datos')
    expect(r.sensors.every((s) => s.verdict === 'sin_datos')).toBe(true)
  })

  it('jamás mezcla datos reales y simulados', () => {
    const rows = [...series(5), ...series(5, { seqFrom: 100, over: () => ({ simulated: false }) })]
    expect(() => diagnose(rows, { nowMs: T0 })).toThrow(/reales y simulados/)
  })

  it('es determinista', () => {
    const rows = series(80, { over: (i) => ({ humedad_suelo: 40 + (i % 7) }) })
    expect(JSON.stringify(diagnose(rows, { nowMs: now(rows) }))).toBe(JSON.stringify(diagnose([...rows].reverse(), { nowMs: now(rows) })))
  })
})
