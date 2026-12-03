/** Sostenibilidad: consumo de agua NOMINAL diario y semanal a partir de ciclos de riego observados.
 *
 *  No es una medición: no hay caudalímetro ni calibración. volumen = duración observada × 240 L/h / 3600.
 *  No se afirma ahorro alguno (no existe una línea base comparable); sólo se informa lo estimado, la
 *  cobertura de los datos que lo sustentan y las limitaciones que lo acotan.
 */
import type { Coverage } from './history'
import type { DayBucket, EventCycles } from './irrigation'
import { NOMINAL_FLOW_L_PER_H } from './water'

export interface WeekBucket {
  /** Lunes de la semana (AAAA-MM-DD, hora de Bogotá). */
  weekStart: string
  days: number
  /** Días de la semana comprendidos en el rango analizado (una semana parcial se marca). */
  partial: boolean
  cycles: number
  runtimeS: number
  nominalL: number
}

/** Lunes (Bogotá) de una fecha AAAA-MM-DD. */
export function mondayOf(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`)
  const dow = (new Date(t).getUTCDay() + 6) % 7
  return new Date(t - dow * 86_400_000).toISOString().slice(0, 10)
}

export function weeklyTotals(days: DayBucket[]): WeekBucket[] {
  const weeks = new Map<string, WeekBucket>()
  for (const d of days) {
    const key = mondayOf(d.day)
    const w = weeks.get(key) ?? { weekStart: key, days: 0, partial: false, cycles: 0, runtimeS: 0, nominalL: 0 }
    w.days++; w.cycles += d.cycles; w.runtimeS += d.runtimeS; w.nominalL += d.nominalL
    weeks.set(key, w)
  }
  return [...weeks.values()].map((w) => ({ ...w, partial: w.days < 7 })).sort((a, b) => a.weekStart.localeCompare(b.weekStart))
}

export type CoverageLevel = 'alta' | 'media' | 'baja' | 'sin_datos'

export interface DataCoverage {
  /** Presencia de telemetría por intervalo en el rango (0–1). */
  telemetry: number | null
  level: CoverageLevel
  /** Ciclos con duración conocida / ciclos de bomba detectados (0–1). */
  cycleCompleteness: number | null
  incomplete: number
  withoutDuration: number
  longestGapMs: number
}

export function coverageLevel(telemetry: number | null, completeness: number | null): CoverageLevel {
  if (telemetry === null) return 'sin_datos'
  const c = Math.min(telemetry, completeness ?? 1)
  return c >= 0.9 ? 'alta' : c >= 0.6 ? 'media' : 'baja'
}

export interface Sustainability {
  flowLph: number
  totalNominalL: number
  totalRuntimeS: number
  cycles: number
  /** Promedio por día del rango (L nominales / día), contando días sin riego. */
  meanDailyL: number | null
  /** Máximo diario observado. */
  maxDay: DayBucket | null
  daily: DayBucket[]
  weekly: WeekBucket[]
  coverage: DataCoverage
  limitations: string[]
  /** Siempre true: el volumen es una estimación, nunca una medición. */
  isEstimate: true
}

export function buildSustainability(
  cycles: EventCycles,
  daily: DayBucket[],
  cov: Pick<Coverage, 'fraction' | 'longestGapMs'>,
  opts: { simulated: boolean; flowLph?: number } ,
): Sustainability {
  const flowLph = opts.flowLph ?? NOMINAL_FLOW_L_PER_H
  const totalRuntimeS = daily.reduce((a, d) => a + d.runtimeS, 0)
  const totalNominalL = daily.reduce((a, d) => a + d.nominalL, 0)
  const detected = cycles.complete.length + cycles.incomplete + cycles.withoutDuration
  const completeness = detected ? cycles.complete.length / detected : null
  const level = coverageLevel(cov.fraction, completeness)
  const maxDay = daily.reduce<DayBucket | null>((m, d) => (m === null || d.nominalL > m.nominalL ? d : m), null)
  const limitations = [
    `Caudal NOMINAL de ${flowLph} L/h (dato del fabricante): no hay caudalímetro ni calibración, así que el volumen es una estimación, no una medición.`,
    'La duración de cada ciclo se deriva de las marcas de tiempo de dos muestras consecutivas (± un intervalo de muestreo).',
    'Los ciclos sin parada o sin duración registrada no suman litros: el total puede estar subestimado.',
    'Los huecos de telemetría pueden ocultar ciclos completos; la cobertura indica cuánto del rango tiene datos.',
    'Con el depósito en niveles bajos o con aire en la manguera el caudal real puede diferir del nominal.',
    'No se afirma ahorro: no existe una línea base comparable (riego manual previo o programado).',
  ]
  if (opts.simulated) limitations.unshift('Datos SIMULADOS: no representan el consumo del jardín real.')
  return {
    flowLph, totalNominalL, totalRuntimeS, cycles: cycles.complete.length,
    meanDailyL: daily.length ? totalNominalL / daily.length : null, maxDay, daily, weekly: weeklyTotals(daily),
    coverage: {
      telemetry: cov.fraction, level, cycleCompleteness: completeness, incomplete: cycles.incomplete,
      withoutDuration: cycles.withoutDuration, longestGapMs: cov.longestGapMs,
    },
    limitations, isEstimate: true,
  }
}

/** Marca de semana legible: «lun 30 nov – dom 6 dic». */
export function weekLabel(weekStart: string): string {
  const t = Date.parse(`${weekStart}T00:00:00Z`)
  const f = (ms: number) => new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(ms))
  return `${f(t)} – ${f(t + 6 * 86_400_000)}`
}
