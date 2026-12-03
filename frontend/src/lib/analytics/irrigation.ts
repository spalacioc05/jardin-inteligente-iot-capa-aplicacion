/** Análisis de ciclos de riego sobre EVENTOS PUMP_START / PUMP_STOP (rangos largos, sin telemetría cruda).
 *
 *  Fuente de la duración: `details.duration_s` del evento PUMP_STOP, que el backend deriva de las marcas
 *  de tiempo de dos muestras consecutivas (no hay caudalímetro ni temporizador independiente): es una
 *  duración OBSERVADA con ± un intervalo de muestreo, no una medición del actuador.
 *
 *  Reglas:
 *   · Sólo cuenta como ciclo con duración el PUMP_STOP que trae `duration_s`; un PUMP_START sin parada
 *     registrada se cuenta aparte como «incompleto» y NO aporta litros.
 *   · Real y simulado no se mezclan: el llamador filtra por origen.
 *   · Los días se agrupan en America/Bogotá (UTC−5).
 */
import type { GardenEvent } from '@/types/api'
import { BOGOTA_OFFSET_H, bogotaParts, type Pt } from './history'
import { nominalVolumeL } from './water'

export interface EventCycle {
  id: string
  startMs: number | null
  endMs: number
  durationS: number
  nominalL: number
}

export interface EventCycles {
  complete: EventCycle[]
  /** PUMP_START sin PUMP_STOP posterior registrado (cortes, fin de rango o ciclo aún activo). */
  incomplete: number
  /** PUMP_STOP sin duración derivable (p. ej. arranque anterior al rango o a la sesión). */
  withoutDuration: number
  /** Eventos de bomba tomados en total. */
  events: number
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

export function cyclesFromEvents(events: GardenEvent[], simulated: boolean, flowLph?: number): EventCycles {
  const pump = events
    .filter((e) => (e.type === 'PUMP_START' || e.type === 'PUMP_STOP') && e.simulated === simulated)
    .map((e) => ({ e, t: Date.parse(e.occurred_at) }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)
  const complete: EventCycle[] = []
  let incomplete = 0
  let withoutDuration = 0
  let open: number | null = null
  for (const { e, t } of pump) {
    if (e.type === 'PUMP_START') {
      if (open !== null) incomplete++ // dos arranques seguidos: el primero perdió su parada
      open = t
      continue
    }
    const d = num(e.details.duration_s)
    if (d === null) {
      withoutDuration++
      open = null
      continue
    }
    complete.push({ id: e.id, startMs: open ?? t - d * 1000, endMs: t, durationS: d, nominalL: nominalVolumeL(d, flowLph) })
    open = null
  }
  if (open !== null) incomplete++
  return { complete, incomplete, withoutDuration, events: pump.length }
}

// ───────────────────────────── frecuencia diaria ─────────────────────────────

export interface DayBucket {
  /** AAAA-MM-DD en hora de Bogotá. */
  day: string
  cycles: number
  runtimeS: number
  nominalL: number
}

/** Un registro por cada día del rango (los días sin riego salen con 0: «cero» es un dato, la ausencia de datos se mide aparte). */
export function dailyFrequency(cycles: EventCycle[], fromMs: number, toMs: number, flowLph?: number): DayBucket[] {
  const days = new Map<string, DayBucket>()
  const first = Date.UTC(...ymd(fromMs)) // medianoche local de Bogotá expresada como UTC-naive
  const last = Date.UTC(...ymd(toMs))
  for (let d = first; d <= last; d += 86_400_000) {
    const key = new Date(d).toISOString().slice(0, 10)
    days.set(key, { day: key, cycles: 0, runtimeS: 0, nominalL: 0 })
  }
  for (const c of cycles) {
    const b = days.get(bogotaParts(c.endMs).date)
    if (!b) continue
    b.cycles++
    b.runtimeS += c.durationS
  }
  for (const b of days.values()) b.nominalL = nominalVolumeL(b.runtimeS, flowLph)
  return [...days.values()]
}

function ymd(ms: number): [number, number, number] {
  const d = new Date(ms + BOGOTA_OFFSET_H * 3600_000)
  return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]
}

// ───────────────────────────── distribución de duraciones ─────────────────────────────

export interface DurationBin {
  label: string
  /** Límite inferior inclusivo (s). */
  loS: number
  /** Límite superior exclusivo (s); Infinity en el último intervalo. */
  hiS: number
  count: number
}

const BIN_EDGES = [0, 5, 10, 15, 20, 30, 60, Infinity]

export function durationDistribution(cycles: Array<{ durationS: number }>): { bins: DurationBin[]; stats: DurationStats | null } {
  const bins: DurationBin[] = BIN_EDGES.slice(0, -1).map((lo, i) => {
    const hi = BIN_EDGES[i + 1] ?? Infinity
    return { loS: lo, hiS: hi, count: 0, label: hi === Infinity ? `≥ ${lo} s` : `${lo}–${hi} s` }
  })
  for (const c of cycles) {
    const b = bins.find((x) => c.durationS >= x.loS && c.durationS < x.hiS)
    if (b) b.count++
  }
  return { bins, stats: durationStats(cycles.map((c) => c.durationS)) }
}

export interface DurationStats {
  n: number
  min: number
  median: number
  p90: number
  max: number
  mean: number
  total: number
}

export function percentile(sorted: number[], q: number): number {
  if (!sorted.length) throw new RangeError('sin datos')
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  const a = sorted[lo] as number
  const b = sorted[hi] as number
  return a + (b - a) * (pos - lo)
}

export function durationStats(values: number[]): DurationStats | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const total = s.reduce((a, v) => a + v, 0)
  return { n: s.length, min: s[0] as number, median: percentile(s, 0.5), p90: percentile(s, 0.9), max: s[s.length - 1] as number, mean: total / s.length, total }
}

// ───────────────────────────── comparación de períodos ─────────────────────────────

export interface CyclePeriodSummary {
  cycles: number
  runtimeS: number
  nominalL: number
  meanS: number | null
  perDay: number | null
}

export function summarizeCycles(cycles: EventCycle[], spanMs: number, flowLph?: number): CyclePeriodSummary {
  const runtimeS = cycles.reduce((a, c) => a + c.durationS, 0)
  const days = spanMs / 86_400_000
  return {
    cycles: cycles.length, runtimeS, nominalL: nominalVolumeL(runtimeS, flowLph),
    meanS: cycles.length ? runtimeS / cycles.length : null, perDay: days > 0 ? cycles.length / days : null,
  }
}

export interface CycleComparison {
  a: CyclePeriodSummary
  b: CyclePeriodSummary
  dCycles: number
  dRuntimeS: number
  dNominalL: number
  dMeanS: number | null
}

export function compareCycleSummaries(a: CyclePeriodSummary, b: CyclePeriodSummary): CycleComparison {
  return {
    a, b, dCycles: a.cycles - b.cycles, dRuntimeS: a.runtimeS - b.runtimeS, dNominalL: a.nominalL - b.nominalL,
    dMeanS: a.meanS !== null && b.meanS !== null ? a.meanS - b.meanS : null,
  }
}

// ───────────────────────────── variación de humedad por ciclo ─────────────────────────────

export interface HumidityVariation {
  cycleId: string
  endMs: number
  durationS: number
  before: number | null
  after: number | null
  /** Variación en puntos porcentuales del indicador RELATIVO de humedad del suelo. */
  deltaPp: number | null
}

/**
 * Compara la humedad agregada justo ANTES de arrancar con la primera agregada DESPUÉS de `settleS`.
 * `pts` son promedios por intervalo de `bucketS`: antes = último intervalo que termina antes del arranque;
 * después = primer intervalo que empieza al menos `settleS` tras la parada. Si no hay un intervalo
 * a ≤ 3 intervalos de distancia (huecos), la variación queda en null. La resolución es la del intervalo:
 * con intervalos largos mezcla varios ciclos y debe leerse como tendencia, no como efecto de un ciclo.
 */
export function humidityVariations(cycles: EventCycle[], pts: Pt[], bucketS: number, settleS = 60): HumidityVariation[] {
  const b = bucketS * 1000
  const reach = 3 * b
  const sorted = [...pts].sort((x, y) => x.t - y.t)
  return cycles.map((c) => {
    const start = c.startMs ?? c.endMs - c.durationS * 1000
    let before: Pt | null = null
    for (const p of sorted) {
      if (p.t + b <= start) before = p
      else break
    }
    const after = sorted.find((p) => p.t >= c.endMs + settleS * 1000) ?? null
    const okBefore = before !== null && start - (before.t + b) <= reach
    const okAfter = after !== null && after.t - c.endMs <= reach + settleS * 1000
    const bv = okBefore ? before!.v : null
    const av = okAfter ? after!.v : null
    return { cycleId: c.id, endMs: c.endMs, durationS: c.durationS, before: bv, after: av, deltaPp: bv !== null && av !== null ? av - bv : null }
  })
}

export function summarizeHumidity(v: HumidityVariation[]): { n: number; mean: number | null; rising: number; share: number | null } {
  const ds = v.map((x) => x.deltaPp).filter((x): x is number => x !== null)
  const rising = ds.filter((d) => d > 0).length
  return { n: ds.length, mean: ds.length ? ds.reduce((a, d) => a + d, 0) / ds.length : null, rising, share: ds.length ? rising / ds.length : null }
}
