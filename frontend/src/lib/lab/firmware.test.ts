import { describe, expect, it } from 'vitest'
import fixture from './parity.fixture.json'
import { LightController, PumpController, classifyDistance, tankIndicator, type Mode } from './firmware'

type Op = { k: 'manual_on'; dur: number } | { k: 'manual_off' } | { k: 'pump_mode'; mode: Mode } | { k: 'light_mode'; mode: Mode } | { k: 'light_manual'; on: boolean } | null
type Row = [number, number | null, number | null, number | null, number, number, Op]
type Expected = [Record<string, unknown>, Array<[string, string, string | null, number | null]>, boolean | null, boolean, string, boolean, number | null, boolean, string]
interface Script { seed: number; steps: Row[]; expected: Expected[] }

const round6 = (x: number | null) => (x === null ? null : Math.round(x * 1e6) / 1e6)

/** Reproduce un guion con el port TypeScript y devuelve la misma forma que el modelo de referencia. */
function replay(steps: Row[]): Expected[] {
  const pump = new PumpController()
  const light = new LightController()
  return steps.map(([t, dist, soil, lgt, thr, lthr, op]) => {
    let res: Record<string, unknown> = {}
    if (op) {
      if (op.k === 'manual_on') { const r = pump.manualOn(t, op.dur, dist, soil, thr); res = { ok: r.ok, reasons: r.reasons } }
      else if (op.k === 'manual_off') res = { stopped: pump.manualOff(t) !== null }
      else if (op.k === 'pump_mode') res = { stopped: pump.setMode(t, op.mode).length > 0 }
      else if (op.k === 'light_mode') res = { changed: light.setMode(op.mode, lgt, lthr) }
      else { const r = light.manualSet(op.on); res = { ok: r.ok, reasons: r.reasons } }
    }
    const trs = pump.step(t, dist, soil, thr)
    const lightChanged = light.step(lgt, lthr)
    return [
      res,
      trs.map((x) => [x.kind, x.cause, x.reason, round6(x.durationS)] as [string, string, string | null, number | null]),
      lightChanged, pump.on, pump.mode, pump.timeLockout, round6(pump.restRemaining(t)), light.on, light.mode,
    ]
  })
}

describe('paridad con el modelo de referencia del firmware (Python)', () => {
  const scripts = fixture.scripts as unknown as Script[]
  it('el corpus no está vacío y cubre cinco guiones', () => {
    expect(scripts).toHaveLength(5)
    expect(scripts.every((s) => s.steps.length === 600)).toBe(true)
  })
  for (const sc of scripts) {
    it(`guion semilla ${sc.seed}: transiciones, bloqueos, reposo y estado idénticos en cada paso`, () => {
      const got = replay(sc.steps)
      expect(got).toHaveLength(sc.expected.length)
      for (let i = 0; i < got.length; i++) {
        // un fallo señala el paso exacto en el que divergen las dos implementaciones
        expect({ paso: i, ...{ v: got[i] } }).toEqual({ paso: i, ...{ v: sc.expected[i] } })
      }
    })
  }
})

describe('reglas puntuales del firmware', () => {
  it('clasifica las distancias con límites inclusivos (4 y 5 cm) e inválidos', () => {
    expect(classifyDistance(2)).toBe('SEGURO')
    expect(classifyDistance(3.99)).toBe('SEGURO')
    expect(classifyDistance(4)).toBe('ADVERTENCIA')
    expect(classifyDistance(5)).toBe('ADVERTENCIA')
    expect(classifyDistance(5.01)).toBe('EMERGENCIA')
    for (const d of [null, 1.99, 400.01, NaN]) expect(classifyDistance(d)).toBe('INVALIDA')
  })
  it('el indicador sólo depende de la distancia', () => {
    expect(tankIndicator(3)).toEqual({ led: 'VERDE', buzzer: false })
    expect(tankIndicator(4.5)).toEqual({ led: 'AMARILLO', buzzer: false })
    expect(tankIndicator(6)).toEqual({ led: 'ROJO', buzzer: true })
    expect(tankIndicator(null)).toEqual({ led: 'ROJO', buzzer: true })
  })
})
