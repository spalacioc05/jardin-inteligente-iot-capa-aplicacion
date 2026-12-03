import { describe, expect, it } from 'vitest'
import type { EventType, GardenEvent } from '@/types/api'
import {
  compareCycleSummaries, cyclesFromEvents, dailyFrequency, durationDistribution, durationStats, humidityVariations, percentile,
  summarizeCycles, summarizeHumidity,
} from './irrigation'
import type { Pt } from './history'

let n = 0
const ev = (type: EventType, iso: string, details: Record<string, unknown> = {}, simulated = true): GardenEvent => ({
  id: `e${++n}`, categoria: 'actuador', event_uid: null, device_id: 'D', type, severity: 'info', message: '', details,
  occurred_at: iso, received_at: iso, simulated, source: 'simulator',
})
const stop = (iso: string, d: number | null, sim = true) => ev('PUMP_STOP', iso, d === null ? {} : { duration_s: d }, sim)

describe('cyclesFromEvents', () => {
  it('empareja arranque y parada y toma la duración del PUMP_STOP', () => {
    const r = cyclesFromEvents([ev('PUMP_START', '2026-12-03T15:00:00Z'), stop('2026-12-03T15:00:10Z', 10)], true)
    expect(r.complete).toHaveLength(1)
    expect(r.complete[0]).toMatchObject({ durationS: 10, startMs: Date.parse('2026-12-03T15:00:00Z') })
    expect(r.complete[0]!.nominalL).toBeCloseTo((10 * 240) / 3600, 10)
    expect(r.incomplete).toBe(0)
  })
  it('cuenta aparte los arranques sin parada y las paradas sin duración (no suman litros)', () => {
    const r = cyclesFromEvents([
      ev('PUMP_START', '2026-12-03T10:00:00Z'), // sin parada: llega otro arranque
      ev('PUMP_START', '2026-12-03T11:00:00Z'), stop('2026-12-03T11:00:20Z', 20),
      stop('2026-12-03T12:00:00Z', null),
      ev('PUMP_START', '2026-12-03T13:00:00Z'), // abierto al final
    ], true)
    expect(r.complete).toHaveLength(1)
    expect(r.incomplete).toBe(2)
    expect(r.withoutDuration).toBe(1)
  })
  it('no mezcla origen real y simulado', () => {
    const evs = [stop('2026-12-03T10:00:10Z', 10, true), stop('2026-12-03T11:00:10Z', 30, false)]
    expect(cyclesFromEvents(evs, true).complete.map((c) => c.durationS)).toEqual([10])
    expect(cyclesFromEvents(evs, false).complete.map((c) => c.durationS)).toEqual([30])
  })
  it('descarta duraciones inválidas', () => {
    expect(cyclesFromEvents([stop('2026-12-03T10:00:10Z', -5)], true).withoutDuration).toBe(1)
  })
})

describe('frecuencia diaria', () => {
  it('rellena con ceros los días sin riego y agrupa por día de Bogotá', () => {
    const c = cyclesFromEvents([
      stop('2026-12-03T04:59:00Z', 10), // 23:59 del 2 en Bogotá
      stop('2026-12-03T05:01:00Z', 20), // 00:01 del 3
      stop('2026-12-03T20:00:00Z', 30),
    ], true).complete
    const d = dailyFrequency(c, Date.parse('2026-12-02T12:00:00Z'), Date.parse('2026-12-05T12:00:00Z'))
    expect(d.map((x) => x.day)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
    expect(d.map((x) => x.cycles)).toEqual([1, 2, 0, 0])
    expect(d[1]!.runtimeS).toBe(50)
    expect(d[1]!.nominalL).toBeCloseTo((50 * 240) / 3600, 10)
  })
})

describe('distribución de duraciones', () => {
  it('reparte en intervalos semiabiertos y calcula percentiles', () => {
    const { bins, stats } = durationDistribution([{ durationS: 4 }, { durationS: 5 }, { durationS: 9.9 }, { durationS: 10 }, { durationS: 90 }])
    expect(bins.map((b) => b.count)).toEqual([1, 2, 1, 0, 0, 0, 1])
    expect(bins[bins.length - 1]!.label).toBe('≥ 60 s')
    expect(stats).toMatchObject({ n: 5, min: 4, max: 90, median: 9.9 })
  })
  it('percentil interpola y rechaza vacío', () => {
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(() => percentile([], 0.5)).toThrow()
    expect(durationStats([])).toBeNull()
  })
})

describe('comparación de ciclos', () => {
  it('resume y compara dos períodos', () => {
    const mk = (d: number) => cyclesFromEvents([stop('2026-12-03T10:00:00Z', d)], true).complete
    const a = summarizeCycles([...mk(10), ...mk(30)], 86_400_000)
    const b = summarizeCycles(mk(10), 86_400_000)
    const c = compareCycleSummaries(a, b)
    expect(a).toMatchObject({ cycles: 2, runtimeS: 40, meanS: 20, perDay: 2 })
    expect(c).toMatchObject({ dCycles: 1, dRuntimeS: 30, dMeanS: 10 })
    expect(summarizeCycles([], 1000).meanS).toBeNull()
  })
})

describe('variación de humedad por ciclo', () => {
  const min = 60_000
  const t0 = Date.parse('2026-12-03T15:00:00Z')
  const pts: Pt[] = [
    { t: t0 - 2 * min, v: 40, min: 40, max: 40, n: 12 },
    { t: t0 - 1 * min, v: 41, min: 41, max: 41, n: 12 },
    { t: t0 + 2 * min, v: 52, min: 52, max: 52, n: 12 },
  ]
  const cyc = cyclesFromEvents([ev('PUMP_START', '2026-12-03T15:00:00Z'), stop('2026-12-03T15:00:10Z', 10)], true).complete
  it('compara el intervalo previo con el primero tras el asentamiento', () => {
    const [v] = humidityVariations(cyc, pts, 60)
    expect(v).toMatchObject({ before: 41, after: 52 })
    expect(v!.deltaPp).toBeCloseTo(11, 10)
    expect(summarizeHumidity([v!])).toMatchObject({ n: 1, rising: 1, share: 1 })
  })
  it('queda en null si no hay datos cercanos (huecos)', () => {
    const [v] = humidityVariations(cyc, [{ t: t0 - 30 * min, v: 40, min: 40, max: 40, n: 1 }], 60)
    expect(v!.deltaPp).toBeNull()
    expect(summarizeHumidity([v!])).toMatchObject({ n: 0, mean: null, share: null })
  })
})
