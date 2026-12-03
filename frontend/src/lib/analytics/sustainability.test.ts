import { describe, expect, it } from 'vitest'
import type { DayBucket, EventCycles } from './irrigation'
import { buildSustainability, coverageLevel, mondayOf, weekLabel, weeklyTotals } from './sustainability'

const day = (d: string, cycles: number, runtimeS: number): DayBucket => ({ day: d, cycles, runtimeS, nominalL: (runtimeS * 240) / 3600 })

describe('semanas', () => {
  it('el lunes de una fecha (domingo pertenece a la semana anterior)', () => {
    expect(mondayOf('2026-12-03')).toBe('2026-11-30') // jueves
    expect(mondayOf('2026-11-30')).toBe('2026-11-30')
    expect(mondayOf('2026-12-06')).toBe('2026-11-30') // domingo
    expect(mondayOf('2026-12-07')).toBe('2026-12-07')
  })
  it('agrupa por semana y marca las parciales', () => {
    const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'].map((d) => day(d, 1, 30))
    const w = weeklyTotals(days)
    expect(w).toHaveLength(2)
    expect(w[0]).toMatchObject({ weekStart: '2026-11-30', days: 7, partial: false, cycles: 7, runtimeS: 210 })
    expect(w[0]!.nominalL).toBeCloseTo((210 * 240) / 3600, 10)
    expect(w[1]).toMatchObject({ days: 1, partial: true })
    expect(weekLabel('2026-11-30')).toMatch(/30.*nov.*6.*dic/i)
  })
})

describe('cobertura y límites', () => {
  const cycles = (c: number, inc = 0, wd = 0): EventCycles => ({
    complete: Array.from({ length: c }, (_, i) => ({ id: `${i}`, startMs: 0, endMs: 1, durationS: 10, nominalL: 0 })), incomplete: inc, withoutDuration: wd, events: c * 2 + inc + wd,
  })
  it('clasifica la cobertura por el menor de datos y de ciclos completos', () => {
    expect(coverageLevel(null, null)).toBe('sin_datos')
    expect(coverageLevel(0.95, 1)).toBe('alta')
    expect(coverageLevel(0.95, 0.7)).toBe('media')
    expect(coverageLevel(0.3, 1)).toBe('baja')
  })
  it('totales nominales, promedio diario con días en cero y límites siempre presentes', () => {
    const daily = [day('2026-12-01', 2, 60), day('2026-12-02', 0, 0), day('2026-12-03', 1, 30)]
    const s = buildSustainability(cycles(3, 1), daily, { fraction: 0.8, longestGapMs: 3600_000 }, { simulated: false })
    expect(s.isEstimate).toBe(true)
    expect(s.totalRuntimeS).toBe(90)
    expect(s.totalNominalL).toBeCloseTo(6, 10)
    expect(s.meanDailyL).toBeCloseTo(2, 10)
    expect(s.maxDay?.day).toBe('2026-12-01')
    expect(s.coverage).toMatchObject({ level: 'media', incomplete: 1, cycleCompleteness: 0.75 })
    expect(s.limitations.join(' ')).toMatch(/NOMINAL/)
    expect(s.limitations.join(' ')).toMatch(/No se afirma ahorro/)
    expect(s.limitations.join(' ')).not.toMatch(/SIMULADOS/)
  })
  it('los datos simulados se rotulan en las limitaciones', () => {
    const s = buildSustainability(cycles(0), [day('2026-12-01', 0, 0)], { fraction: null, longestGapMs: 0 }, { simulated: true })
    expect(s.limitations[0]).toMatch(/SIMULADOS/)
    expect(s.coverage.level).toBe('sin_datos')
    expect(s.totalNominalL).toBe(0)
  })
})
