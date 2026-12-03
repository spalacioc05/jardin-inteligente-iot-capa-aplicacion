/** Análisis histórico avanzado sobre series YA AGREGADAS por el servidor (promedio por intervalo).
 *
 *  Nada aquí descarga ni recorre registros crudos: cada función recibe puntos agregados
 *  (≤ 5000 por consulta, igual en SQLite y en Supabase) y devuelve resultados deterministas.
 *
 *  Honestidad:
 *   · Humedad e iluminación son indicadores RELATIVOS (%); la distancia ultrasónica no es un nivel de llenado.
 *   · Una correlación describe asociación estadística, no causalidad, y se omite con pocos pares o sin variación.
 *   · Fechas: America/Bogotá = UTC−5 todo el año (sin horario de verano); se almacenan en UTC.
 */
import type { Series } from '@/types/api'

/** America/Bogotá: UTC−5, sin cambio de hora. */
export const BOGOTA_OFFSET_H = -5

/** Mismos intervalos que el backend (`BUCKETS_S`) y que `pickBucket` de la capa cloud. */
export const BUCKETS_S = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400] as const
export const MAX_SERIES_POINTS = 5000

/** Menor intervalo estándar con el que el rango produce como máximo `maxPoints` puntos (y nunca < `minS`). */
export function chooseBucketS(spanMs: number, maxPoints = 1000, minS = 10): number {
  const wanted = Math.max(1, spanMs / 1000) / Math.max(10, Math.min(maxPoints, MAX_SERIES_POINTS - 1))
  for (const b of BUCKETS_S) if (b >= wanted && b >= minS) return b
  return 86_400
}

export interface Pt {
  /** Inicio del intervalo (ms UTC). */
  t: number
  /** Promedio del intervalo. */
  v: number
  min: number
  max: number
  /** Muestras en el intervalo. */
  n: number
}

export function toPoints(series: Pick<Series, 'points'> | undefined): Pt[] {
  if (!series) return []
  const out: Pt[] = []
  for (const p of series.points) {
    if (p.avg === null) continue
    const t = Date.parse(p.t)
    if (!Number.isFinite(t)) continue
    out.push({ t, v: p.avg, min: p.min ?? p.avg, max: p.max ?? p.avg, n: p.count })
  }
  return out.sort((a, b) => a.t - b.t)
}

// ───────────────────────────── dispersión y correlación ─────────────────────────────

export interface Pair {
  t: number
  x: number
  y: number
}

/** Une dos series por el inicio del intervalo (misma resolución obligatoria): sólo pares con ambos valores. */
export function pairSeries(a: Pt[], b: Pt[]): Pair[] {
  const bt = new Map(b.map((p) => [p.t, p.v]))
  const out: Pair[] = []
  for (const p of a) {
    const y = bt.get(p.t)
    if (y !== undefined) out.push({ t: p.t, x: p.v, y })
  }
  return out
}

/** Coeficiente de Pearson; null con < 3 pares o si alguna variable es constante. */
export function pearson(pairs: Array<{ x: number; y: number }>): number | null {
  const n = pairs.length
  if (n < 3) return null
  let sx = 0
  let sy = 0
  for (const p of pairs) { sx += p.x; sy += p.y }
  const mx = sx / n
  const my = sy / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of pairs) {
    const dx = p.x - mx
    const dy = p.y - my
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy
  }
  if (sxx < 1e-12 || syy < 1e-12) return null
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))
}

export interface Regression {
  slope: number
  intercept: number
  r2: number
}

/** Recta de mínimos cuadrados (sólo descriptiva); null si no hay variación en x. */
export function linearFit(pairs: Array<{ x: number; y: number }>): Regression | null {
  const n = pairs.length
  if (n < 3) return null
  const mx = pairs.reduce((a, p) => a + p.x, 0) / n
  const my = pairs.reduce((a, p) => a + p.y, 0) / n
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const p of pairs) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2 }
  if (sxx < 1e-12) return null
  const slope = sxy / sxx
  return { slope, intercept: my - slope * mx, r2: syy < 1e-12 ? 0 : (sxy * sxy) / (sxx * syy) }
}

export interface CorrelationCell<K extends string> {
  a: K
  b: K
  /** null = no calculable (pocos pares o variable constante). */
  r: number | null
  n: number
}

export function correlationMatrix<K extends string>(series: Record<K, Pt[]>, keys: readonly K[]): CorrelationCell<K>[] {
  const cells: CorrelationCell<K>[] = []
  for (const a of keys) {
    for (const b of keys) {
      if (a === b) { cells.push({ a, b, r: 1, n: series[a].length }); continue }
      const pairs = pairSeries(series[a], series[b])
      cells.push({ a, b, r: pearson(pairs), n: pairs.length })
    }
  }
  return cells
}

/** Lectura cualitativa (convención habitual |r|: <0,2 muy débil · <0,4 débil · <0,6 moderada · <0,8 fuerte · resto muy fuerte). */
export function describeCorrelation(r: number | null): string {
  if (r === null) return 'No calculable'
  const a = Math.abs(r)
  const mag = a < 0.2 ? 'muy débil' : a < 0.4 ? 'débil' : a < 0.6 ? 'moderada' : a < 0.8 ? 'fuerte' : 'muy fuerte'
  return a < 0.2 ? mag : `${mag} ${r > 0 ? 'positiva' : 'negativa'}`
}

// ───────────────────────────── mapas de calor hora × día ─────────────────────────────

export type HeatmapMode = 'semana' | 'fecha'

export interface HeatCell {
  row: string
  hour: number
  avg: number | null
  n: number
}

export interface Heatmap {
  rows: string[]
  cells: HeatCell[]
  min: number | null
  max: number | null
}

const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

/** Fecha local (Bogotá) de un instante UTC como componentes. */
export function bogotaParts(ms: number, offsetH = BOGOTA_OFFSET_H): { date: string; hour: number; dow: number } {
  const d = new Date(ms + offsetH * 3600_000)
  const date = d.toISOString().slice(0, 10)
  return { date, hour: d.getUTCHours(), dow: (d.getUTCDay() + 6) % 7 }
}

/** Agrupa por hora local y por día de la semana o por fecha. El promedio se pondera por nº de muestras. */
export function buildHeatmap(points: Pt[], mode: HeatmapMode, offsetH = BOGOTA_OFFSET_H): Heatmap {
  const acc = new Map<string, { sum: number; n: number }>()
  for (const p of points) {
    const { date, hour, dow } = bogotaParts(p.t, offsetH)
    const row = mode === 'semana' ? (DOW[dow] ?? '') : date
    const key = `${row}|${hour}`
    const a = acc.get(key) ?? { sum: 0, n: 0 }
    const w = Math.max(1, p.n)
    a.sum += p.v * w
    a.n += w
    acc.set(key, a)
  }
  const rows = mode === 'semana' ? [...DOW] : [...new Set([...acc.keys()].map((k) => k.split('|')[0]!))].sort()
  const cells: HeatCell[] = []
  let min: number | null = null
  let max: number | null = null
  for (const row of rows) {
    for (let hour = 0; hour < 24; hour++) {
      const a = acc.get(`${row}|${hour}`)
      const avg = a ? a.sum / a.n : null
      if (avg !== null) {
        min = min === null ? avg : Math.min(min, avg)
        max = max === null ? avg : Math.max(max, avg)
      }
      cells.push({ row, hour, avg, n: a?.n ?? 0 })
    }
  }
  return { rows, cells, min, max }
}

// ───────────────────────────── comparación de períodos ─────────────────────────────

export interface PeriodStats {
  count: number
  avg: number | null
  min: number | null
  max: number | null
}

export function periodStats(points: Pt[]): PeriodStats {
  if (!points.length) return { count: 0, avg: null, min: null, max: null }
  let n = 0
  let sum = 0
  let min = Infinity
  let max = -Infinity
  for (const p of points) {
    const w = Math.max(1, p.n)
    n += w; sum += p.v * w
    min = Math.min(min, p.min); max = Math.max(max, p.max)
  }
  return { count: n, avg: sum / n, min, max }
}

export interface PeriodComparison {
  a: PeriodStats
  b: PeriodStats
  /** a − b (unidades de la variable). */
  deltaAvg: number | null
  /** (a − b)/|b|·100; null si b es 0 o no hay datos. Para indicadores relativos prefiera `deltaAvg` (pp). */
  deltaPct: number | null
}

export function comparePeriods(a: Pt[], b: Pt[]): PeriodComparison {
  const sa = periodStats(a)
  const sb = periodStats(b)
  const deltaAvg = sa.avg !== null && sb.avg !== null ? sa.avg - sb.avg : null
  const deltaPct = deltaAvg !== null && sb.avg !== null && Math.abs(sb.avg) > 1e-9 ? (deltaAvg / Math.abs(sb.avg)) * 100 : null
  return { a: sa, b: sb, deltaAvg, deltaPct }
}

/** Período inmediatamente anterior de la misma duración. */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const f = Date.parse(from)
  const t = Date.parse(to)
  const span = t - f
  return { from: new Date(f - span).toISOString(), to: new Date(f).toISOString() }
}

/** Superpone dos períodos por tiempo transcurrido desde su inicio (para dibujarlos sobre un eje común). */
export function overlayByElapsed(a: Pt[], aStart: number, b: Pt[], bStart: number): Array<{ t: number; a: number | null; b: number | null }> {
  const rows = new Map<number, { t: number; a: number | null; b: number | null }>()
  for (const p of a) rows.set(p.t - aStart, { t: p.t - aStart, a: p.v, b: null })
  for (const p of b) {
    const k = p.t - bStart
    const r = rows.get(k)
    if (r) r.b = p.v
    else rows.set(k, { t: k, a: null, b: p.v })
  }
  return [...rows.values()].sort((x, y) => x.t - y.t)
}

// ───────────────────────────── cobertura temporal ─────────────────────────────

export interface Gap {
  fromMs: number
  toMs: number
  buckets: number
}

export interface Coverage {
  expected: number
  present: number
  /** 0–1; null si el rango es vacío. */
  fraction: number | null
  gaps: Gap[]
  longestGapMs: number
  bucketS: number
}

/** Cobertura por PRESENCIA de datos: un intervalo cuenta si contiene al menos una muestra. No supone una cadencia fija. */
export function temporalCoverage(points: Pt[], fromMs: number, toMs: number, bucketS: number): Coverage {
  const b = bucketS * 1000
  const first = Math.floor(fromMs / b) * b
  const expected = toMs > fromMs ? Math.floor((toMs - first) / b) + 1 : 0
  const have = new Set(points.filter((p) => p.n > 0 && p.t >= first && p.t <= toMs).map((p) => p.t))
  const gaps: Gap[] = []
  let runStart: number | null = null
  let runLen = 0
  for (let i = 0; i < expected; i++) {
    const t = first + i * b
    if (have.has(t)) {
      if (runStart !== null) { gaps.push({ fromMs: runStart, toMs: runStart + runLen * b, buckets: runLen }); runStart = null; runLen = 0 }
    } else {
      if (runStart === null) runStart = t
      runLen++
    }
  }
  if (runStart !== null) gaps.push({ fromMs: runStart, toMs: runStart + runLen * b, buckets: runLen })
  const present = have.size
  return {
    expected, present, fraction: expected ? present / expected : null,
    gaps: gaps.sort((x, y) => y.buckets - x.buckets || x.fromMs - y.fromMs),
    longestGapMs: gaps.reduce((m, g) => Math.max(m, g.buckets * b), 0), bucketS,
  }
}

/** Mapa de presencia por hora (0 = sin muestras en el intervalo, 1 = con muestras): el promedio de la celda es la cobertura de esa hora. */
export function coverageHeatmap(points: Pt[], fromMs: number, toMs: number, bucketS: number, offsetH = BOGOTA_OFFSET_H): Heatmap {
  const b = bucketS * 1000
  const first = Math.floor(fromMs / b) * b
  const have = new Set(points.filter((p) => p.n > 0).map((p) => p.t))
  const all: Pt[] = []
  for (let t = first; t <= toMs; t += b) all.push({ t, v: have.has(t) ? 1 : 0, min: 0, max: 1, n: 1 })
  return buildHeatmap(all, 'fecha', offsetH)
}
