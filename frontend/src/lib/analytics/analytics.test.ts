import { describe, expect, it } from 'vitest'
import { reconstructCycles } from './cycles'
import { backtestPrediction, linearFit, predictThresholdCrossing } from './prediction'
import { medianIntervalS, splitByOrigin, toSamples, type Sample } from './samples'
import { nominalVolumeL, summarizeWater } from './water'
import { telemetry } from '@/test/fixtures'

/** Primer elemento o fallo explícito (el tsconfig activa noUncheckedIndexedAccess). */
function one<T>(a: T[]): T {
  const x = a[0]
  if (x === undefined) throw new Error('se esperaba al menos un elemento')
  return x
}

const T0 = Date.parse('2026-12-02T12:00:00Z')

/** Genera muestras cada `dt` s con una función de humedad y de bomba. */
function series(n: number, o: { dt?: number; soil?: (i: number) => number | null; pump?: (i: number) => boolean; session?: string; simulated?: boolean; start?: number; seq0?: number } = {}): Sample[] {
  const dt = o.dt ?? 5
  return Array.from({ length: n }, (_, i) => ({
    t: (o.start ?? T0) + i * dt * 1000, session: o.session ?? 's1', seq: (o.seq0 ?? 0) + i, simulated: o.simulated ?? true,
    pump: o.pump?.(i) ?? false, light: false, soil: o.soil ? o.soil(i) : 60, distance: 2.8, mode: 'AUTO', lockout: false,
  }))
}

describe('agua nominal', () => {
  it('18 s a 240 L/h = 1,2 L; fórmula duración × caudal / 3600', () => {
    expect(nominalVolumeL(18)).toBeCloseTo(1.2, 10)
    expect(nominalVolumeL(30)).toBeCloseTo(2, 10)
    expect(nominalVolumeL(3600, 100)).toBe(100)
    expect(nominalVolumeL(0)).toBe(0)
  })
  it('rechaza entradas inválidas en lugar de inventar', () => {
    expect(() => nominalVolumeL(-1)).toThrow(RangeError)
    expect(() => nominalVolumeL(Number.NaN)).toThrow(RangeError)
    expect(() => nominalVolumeL(10, Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
  it('excluye duraciones desconocidas y comunica la cobertura', () => {
    const s = summarizeWater([{ durationS: 18 }, { durationS: 12 }, { durationS: null }, { durationS: null }])
    expect(s.cyclesCounted).toBe(2)
    expect(s.cyclesExcluded).toBe(2)
    expect(s.coverage).toBe(0.5)
    expect(s.runtimeS).toBe(30)
    expect(s.volumeL).toBeCloseTo(2, 10)
    expect(summarizeWater([]).coverage).toBeNull()
  })
})

describe('muestras', () => {
  it('ordena por tiempo real, descarta reenvíos (sesión, secuencia) y no usa el orden de filas', () => {
    const a = telemetry({ sesion_arranque: 's', secuencia: 2, reference_at: '2026-12-02T12:00:10Z' })
    const b = telemetry({ sesion_arranque: 's', secuencia: 1, reference_at: '2026-12-02T12:00:05Z' })
    const dup = telemetry({ sesion_arranque: 's', secuencia: 1, reference_at: '2026-12-02T12:00:05Z' })
    const out = toSamples([a, b, dup])
    expect(out.map((s) => s.seq)).toEqual([1, 2])
  })
  it('separa reales y simulados; mediana del intervalo', () => {
    const mix = [...series(3, { simulated: true }), ...series(3, { simulated: false, start: T0 + 1e6 })]
    const { real, simulated } = splitByOrigin(mix)
    expect([real.length, simulated.length]).toEqual([3, 3])
    expect(medianIntervalS(series(10, { dt: 5 }))).toBe(5)
    expect(medianIntervalS([])).toBeNull()
  })
})

describe('ciclos de riego', () => {
  const pumpOn = (a: number, b: number) => (i: number) => i >= a && i < b
  const soilRamp = (a: number, b: number) => (i: number) => (i < a ? 35 : i >= b ? 52 : 35 + ((i - a) * 17) / (b - a))

  it('ciclo completo: duración, humedad previa/posterior, delta, litros y causas (parada inferida)', () => {
    const s = series(60, { pump: pumpOn(10, 14), soil: soilRamp(10, 20) }) // 4 muestras ON = 20 s
    const c = one(reconstructCycles(s, { soilThreshold: 50 }))
    expect(c.status).toBe('completo')
    expect(c.durationS).toBe(20)
    expect(c.uncertaintyS).toBe(5)
    expect(c.soilBefore).toBe(35)
    expect(c.soilAfter).not.toBeNull()
    expect(c.soilDeltaPp).toBeCloseTo((c.soilAfter as number) - 35, 10)
    expect(c.nominalVolumeL).toBeCloseTo((20 * 240) / 3600, 10)
    expect(c.startCause).toMatch(/reportado/)
    expect(c.stopCause?.inferred).toBe(true)
  })

  it('un hueco de datos durante el ciclo lo vuelve incompleto: no se une por encima del hueco', () => {
    const s = series(40, { pump: pumpOn(10, 30) }).filter((_, i) => i < 14 || i > 20) // hueco de 35 s con la bomba ON
    const cycles = reconstructCycles(s)
    expect(cycles.every((c) => c.status !== 'completo')).toBe(true)
    expect(cycles.every((c) => c.durationS === null && c.nominalVolumeL === null)).toBe(true)
  })

  it('un reinicio (otra sesión) corta el ciclo', () => {
    const a = series(15, { session: 'A', pump: pumpOn(10, 15) })
    const b = series(15, { session: 'B', start: T0 + 15 * 5000, seq0: 0, pump: () => false })
    const c = one(reconstructCycles([...a, ...b]))
    expect(c.status).toBe('incompleto')
    expect(c.durationS).toBeNull()
    expect(c.notes.join(' ')).toMatch(/continuidad|Parada no observada/)
  })

  it('bomba ya encendida en la primera muestra: arranque no observado ⇒ incompleto', () => {
    const c = one(reconstructCycles(series(10, { pump: pumpOn(0, 5) })))
    expect(c.status).toBe('incompleto')
    expect(c.startMs).toBeNull()
  })

  it('ciclo abierto con datos recientes ⇒ activo; sin datos recientes ⇒ incompleto', () => {
    const s = series(20, { pump: pumpOn(15, 20) })
    expect(one(reconstructCycles(s, { nowMs: (s[19]?.t ?? 0) + 5000 })).status).toBe('activo')
    expect(one(reconstructCycles(s, { nowMs: (s[19]?.t ?? 0) + 600_000 })).status).toBe('incompleto')
  })

  it('ciclo de 30 s se etiqueta como posible límite de tiempo máximo (inferido)', () => {
    const c = one(reconstructCycles(series(40, { pump: pumpOn(5, 11) })))
    expect(c.durationS).toBe(30)
    expect(c.stopCause?.text).toMatch(/tiempo máximo/)
  })

  it('sin humedad posterior no inventa delta', () => {
    const c = one(reconstructCycles(series(14, { pump: pumpOn(10, 12) })))
    expect(c.soilAfter).toBeNull()
    expect(c.soilDeltaPp).toBeNull()
  })

  it('varios ciclos se separan y se ordenan', () => {
    const s = series(80, { pump: (i) => (i >= 10 && i < 13) || (i >= 40 && i < 46) })
    const cycles = reconstructCycles(s)
    expect(cycles.map((c) => c.durationS)).toEqual([15, 30])
  })

  it('rechaza mezclar datos reales y simulados', () => {
    const mix = [...series(5, { simulated: true }), ...series(5, { simulated: false, start: T0 + 1e5 })]
    expect(() => reconstructCycles(mix)).toThrow(/reales y simulados/)
  })
})

describe('regresión lineal', () => {
  it('recupera pendiente e intercepto exactos', () => {
    const fit = linearFit([[0, 10], [1, 8], [2, 6], [3, 4]])
    expect(fit?.slope).toBeCloseTo(-2, 10)
    expect(fit?.intercept).toBeCloseTo(10, 10)
    expect(fit?.r2).toBeCloseTo(1, 10)
  })
  it('pendientes no válidas: pocos puntos o x constante ⇒ null', () => {
    expect(linearFit([[0, 1]])).toBeNull()
    expect(linearFit([[1, 1], [1, 2], [1, 3]])).toBeNull()
  })
})

describe('predicción del cruce del umbral', () => {
  // 60 min, una muestra cada 10 s, descenso de 3 pp/h desde 60 %
  const dry = (n = 360, rate = 3) => series(n, { dt: 10, soil: (i) => 60 - (rate * (i * 10)) / 3600 })
  const opts = (s: Sample[]) => ({ threshold: 50, nowMs: (s[s.length - 1]?.t ?? 0) + 5000 })

  it('con tendencia clara estima el cruce con el tiempo real (57 % → 50 % a 3 pp/h ≈ 2,33 h)', () => {
    const s = dry()
    const p = predictThresholdCrossing(s, opts(s))
    expect(p.status).toBe('ok')
    expect(p.slopePerH).toBeCloseTo(-3, 1)
    const hours = ((p.etaMs as number) - (s[s.length - 1]?.t ?? 0)) / 3.6e6
    expect(hours).toBeCloseTo(7 / 3, 1)
    expect(p.line).toHaveLength(2)
    expect(p.line[1]?.v).toBe(50)
    expect(p.message).toMatch(/extrapolación/)
  })

  it('el tiempo manda, no el número de filas: el mismo descenso con muestreo distinto da la misma pendiente', () => {
    const a = series(360, { dt: 10, soil: (i) => 60 - (3 * i * 10) / 3600 })
    const b = series(120, { dt: 30, soil: (i) => 60 - (3 * i * 30) / 3600 })
    const pa = predictThresholdCrossing(a, opts(a))
    const pb = predictThresholdCrossing(b, opts(b))
    expect(pa.slopePerH).toBeCloseTo(pb.slopePerH as number, 6)
  })

  it('pocas muestras, ventana corta, sin datos y datos antiguos: no predice', () => {
    expect(predictThresholdCrossing([], { threshold: 50, nowMs: T0 }).status).toBe('sin_datos')
    const few = dry(8)
    expect(predictThresholdCrossing(few, opts(few)).status).toBe('muestras_insuficientes')
    const short = series(30, { dt: 5, soil: (i) => 60 - i * 0.05 })
    expect(predictThresholdCrossing(short, opts(short)).status).toBe('ventana_corta')
    const s = dry()
    expect(predictThresholdCrossing(s, { threshold: 50, nowMs: (s[s.length - 1]?.t ?? 0) + 10 * 60_000 }).status).toBe('datos_antiguos')
  })

  it('suelo estable o ascendente: sin tendencia descendente', () => {
    const flat = series(360, { dt: 10, soil: () => 60 })
    expect(predictThresholdCrossing(flat, opts(flat)).status).toBe('sin_tendencia_descendente')
    const up = series(360, { dt: 10, soil: (i) => 50 + i * 0.01 })
    expect(predictThresholdCrossing(up, opts(up)).status).toBe('sin_tendencia_descendente')
  })

  it('ya bajo el umbral; y humedad exactamente igual al umbral con tendencia descendente sí predice (≈ ahora)', () => {
    const below = series(360, { dt: 10, soil: () => 40 })
    expect(predictThresholdCrossing(below, opts(below)).status).toBe('ya_bajo_umbral')
  })

  it('cruce fuera del horizonte no devuelve hora', () => {
    const slow = series(360, { dt: 10, soil: (i) => 90 - (1 * i * 10) / 3600 })
    const p = predictThresholdCrossing(slow, opts(slow))
    expect(p.status).toBe('fuera_de_horizonte')
    expect(p.etaMs).toBeNull()
  })

  it('excluye el riego y el asentamiento: una subida por riego no altera la tendencia previa', () => {
    const base = dry(360)
    const watered = base.map((s, i) => (i >= 100 && i < 106 ? { ...s, pump: true, soil: 70 } : i >= 106 && i < 118 ? { ...s, soil: 75 } : s))
    const p = predictThresholdCrossing(watered, opts(watered))
    expect(p.status).toBe('ok')
    expect(p.slopePerH).toBeCloseTo(-3, 0)
  })

  it('no mezcla sesiones: sólo usa la última', () => {
    const old = series(200, { dt: 10, session: 'viejo', soil: () => 20 })
    const cur = series(360, { dt: 10, session: 'nuevo', start: T0 + 3_000_000, seq0: 0, soil: (i) => 60 - (3 * i * 10) / 3600 })
    const p = predictThresholdCrossing([...old, ...cur], opts(cur))
    expect(p.status).toBe('ok')
  })

  it('rechaza datos mezclados real/simulado', () => {
    const mix = [...dry(20), ...series(20, { simulated: false, start: T0 + 1e7 })]
    expect(() => predictThresholdCrossing(mix, { threshold: 50, nowMs: T0 + 2e7 })).toThrow(/reales y simulados/)
  })

  it('lecturas inválidas (null) se omiten, no se interpretan como 0', () => {
    const s = series(360, { dt: 10, soil: (i) => (i % 7 === 0 ? null : 60 - (3 * i * 10) / 3600) })
    const p = predictThresholdCrossing(s, opts(s))
    expect(p.status).toBe('ok')
    expect(p.slopePerH).toBeCloseTo(-3, 1)
  })
})

describe('backtesting', () => {
  it('con una caída lineal el error es pequeño y se evalúa sólo con datos pasados', () => {
    const s = series(1500, { dt: 10, soil: (i) => 62 - (6 * i * 10) / 3600 }) // 6 pp/h, cruza 50 en 2 h
    const bt = backtestPrediction(s, { threshold: 50 }, 600)
    expect(bt.evaluated).toBeGreaterThan(0)
    expect(bt.maeMin).toBeLessThan(5)
  })
  it('sin datos: sin evaluación', () => {
    expect(backtestPrediction([], { threshold: 50 }).evaluated).toBe(0)
  })
})
