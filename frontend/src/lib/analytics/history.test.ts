import { describe, expect, it } from 'vitest'
import {
  bogotaParts, buildHeatmap, chooseBucketS, comparePeriods, correlationMatrix, describeCorrelation, linearFit, overlayByElapsed,
  pairSeries, pearson, previousRange, temporalCoverage, toPoints, type Pt,
} from './history'

const pt = (t: number, v: number, n = 1): Pt => ({ t, v, min: v, max: v, n })
const H = 3600_000

describe('chooseBucketS', () => {
  it('nunca produce más de los puntos pedidos y respeta el mínimo', () => {
    expect(chooseBucketS(24 * H, 300)).toBe(300)
    expect(chooseBucketS(30 * 24 * H, 1000)).toBe(3600)
    expect(chooseBucketS(60_000, 1000)).toBe(10)
    expect(chooseBucketS(H, 1000, 60)).toBe(60)
    expect((30 * 24 * 3600) / chooseBucketS(30 * 24 * H, 1000)).toBeLessThanOrEqual(1000)
  })
})

describe('toPoints / pairSeries', () => {
  it('descarta promedios nulos y une por inicio de intervalo', () => {
    const a = toPoints({ points: [{ t: '2026-12-01T00:00:00Z', avg: 10, min: 9, max: 11, count: 3 }, { t: '2026-12-01T01:00:00Z', avg: null, min: null, max: null, count: 0 }] })
    expect(a).toHaveLength(1)
    const pairs = pairSeries([pt(0, 1), pt(1, 2), pt(2, 3)], [pt(1, 20), pt(2, 30), pt(5, 50)])
    expect(pairs).toEqual([{ t: 1, x: 2, y: 20 }, { t: 2, x: 3, y: 30 }])
  })
})

describe('pearson / linearFit', () => {
  it('detecta relación lineal perfecta y negativa', () => {
    const up = [1, 2, 3, 4, 5].map((x) => ({ x, y: 2 * x + 1 }))
    expect(pearson(up)).toBeCloseTo(1, 10)
    expect(pearson(up.map((p) => ({ x: p.x, y: -p.y })))).toBeCloseTo(-1, 10)
    const fit = linearFit(up)!
    expect(fit.slope).toBeCloseTo(2, 10)
    expect(fit.intercept).toBeCloseTo(1, 10)
    expect(fit.r2).toBeCloseTo(1, 10)
  })
  it('no inventa correlaciones con pocos pares o variables constantes', () => {
    expect(pearson([{ x: 1, y: 2 }, { x: 2, y: 3 }])).toBeNull()
    expect(pearson([1, 2, 3, 4].map((x) => ({ x, y: 7 })))).toBeNull()
    expect(linearFit([1, 1, 1].map((y) => ({ x: 5, y })))).toBeNull()
  })
  it('describe la magnitud con palabras', () => {
    expect(describeCorrelation(null)).toBe('No calculable')
    expect(describeCorrelation(0.05)).toBe('muy débil')
    expect(describeCorrelation(-0.7)).toBe('fuerte negativa')
    expect(describeCorrelation(0.95)).toBe('muy fuerte positiva')
  })
})

describe('correlationMatrix', () => {
  it('es simétrica, con 1 en la diagonal y n de pares', () => {
    const s = { a: [pt(0, 1), pt(1, 2), pt(2, 3), pt(3, 4)], b: [pt(0, 8), pt(1, 6), pt(2, 4), pt(3, 2)] }
    const m = correlationMatrix(s, ['a', 'b'] as const)
    expect(m).toHaveLength(4)
    const ab = m.find((c) => c.a === 'a' && c.b === 'b')!
    const ba = m.find((c) => c.a === 'b' && c.b === 'a')!
    expect(ab.r).toBeCloseTo(-1, 10)
    expect(ba.r).toBe(ab.r)
    expect(ab.n).toBe(4)
    expect(m.find((c) => c.a === 'a' && c.b === 'a')!.r).toBe(1)
  })
})

describe('mapa de calor', () => {
  it('usa la hora de Bogotá (UTC−5): 2026-12-03T05:00Z son las 00:00 del jueves', () => {
    const t = Date.UTC(2026, 11, 3, 5, 0)
    expect(bogotaParts(t)).toEqual({ date: '2026-12-03', hour: 0, dow: 3 })
    // 03:00Z es la noche anterior en Bogotá
    expect(bogotaParts(Date.UTC(2026, 11, 3, 3, 0))).toEqual({ date: '2026-12-02', hour: 22, dow: 2 })
  })
  it('promedia ponderando por muestras y deja vacías las celdas sin datos', () => {
    const t0 = Date.UTC(2026, 11, 3, 15, 0) // 10:00 jueves
    const h = buildHeatmap([pt(t0, 10, 1), pt(t0 + 600_000, 40, 3)], 'semana')
    const cell = h.cells.find((c) => c.row === 'Jue' && c.hour === 10)!
    expect(cell.avg).toBeCloseTo((10 * 1 + 40 * 3) / 4)
    expect(cell.n).toBe(4)
    expect(h.cells.find((c) => c.row === 'Vie' && c.hour === 10)!.avg).toBeNull()
    expect(h.rows).toHaveLength(7)
    expect(h.cells).toHaveLength(7 * 24)
    expect(h.min).toBe(h.max)
  })
  it('en modo fecha crea una fila por día con datos, ordenadas', () => {
    const h = buildHeatmap([pt(Date.UTC(2026, 11, 5, 15), 1), pt(Date.UTC(2026, 11, 3, 15), 2)], 'fecha')
    expect(h.rows).toEqual(['2026-12-03', '2026-12-05'])
  })
})

describe('comparación de períodos', () => {
  it('calcula deltas y no divide por cero', () => {
    const a = [pt(0, 60, 2), pt(1, 40, 2)]
    const b = [pt(0, 50, 1)]
    const c = comparePeriods(a, b)
    expect(c.a.avg).toBe(50)
    expect(c.deltaAvg).toBe(0)
    expect(comparePeriods([pt(0, 5)], [pt(0, 0)]).deltaPct).toBeNull()
    expect(comparePeriods([], b).deltaAvg).toBeNull()
  })
  it('previousRange cubre el tramo inmediatamente anterior de la misma duración', () => {
    expect(previousRange('2026-12-02T00:00:00.000Z', '2026-12-03T00:00:00.000Z')).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' })
  })
  it('superpone por tiempo transcurrido', () => {
    const rows = overlayByElapsed([pt(1000, 1), pt(2000, 2)], 1000, [pt(5000, 10), pt(7000, 30)], 5000)
    expect(rows).toEqual([{ t: 0, a: 1, b: 10 }, { t: 1000, a: 2, b: null }, { t: 2000, a: null, b: 30 }])
  })
})

describe('cobertura temporal', () => {
  it('mide presencia por intervalo y lista los huecos mayores', () => {
    const b = 3600
    const from = Date.UTC(2026, 11, 1, 0)
    const pts = [0, 1, 2, 6, 7].map((h) => pt(from + h * H, 1))
    const c = temporalCoverage(pts, from, from + 9 * H, b)
    expect(c.expected).toBe(10)
    expect(c.present).toBe(5)
    expect(c.fraction).toBe(0.5)
    expect(c.gaps[0]).toMatchObject({ buckets: 3, fromMs: from + 3 * H })
    expect(c.gaps[1]).toMatchObject({ buckets: 2, fromMs: from + 8 * H })
    expect(c.longestGapMs).toBe(3 * H)
  })
  it('rango vacío → sin fracción', () => {
    expect(temporalCoverage([], 10, 10, 60).fraction).toBeNull()
  })
})

describe('mapa de presencia', () => {
  it('cada hora vale su fracción de intervalos con datos', async () => {
    const { coverageHeatmap } = await import('./history')
    const from = Date.UTC(2026, 11, 3, 5, 0) // 00:00 Bogotá
    const pts = [pt(from, 1), pt(from + 1800_000, 1)] // 2 de 4 intervalos de 30 min… en 2 horas → hora 0 completa, hora 1 vacía
    const h = coverageHeatmap(pts, from, from + 3600_000 * 2 - 1, 1800)
    expect(h.cells.find((c) => c.hour === 0)!.avg).toBe(1)
    expect(h.cells.find((c) => c.hour === 1)!.avg).toBe(0)
    expect(h.cells.find((c) => c.hour === 2)!.avg).toBeNull()
  })
})
