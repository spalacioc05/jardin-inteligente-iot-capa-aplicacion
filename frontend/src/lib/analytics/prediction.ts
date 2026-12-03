/** Predicción explicable del cruce del umbral de humedad (regresión lineal sobre tiempo real).
 *
 *  No es IA ni promete una hora exacta: extrapola la tendencia reciente con un horizonte limitado y
 *  se niega a predecir cuando la evidencia no basta. No emite órdenes sobre la bomba.
 *
 *  Metodología:
 *   1. Última sesión de arranque (no se mezclan sesiones) y un solo origen (real/simulado).
 *   2. Sólo muestras con humedad válida; se excluyen las de bomba encendida y los `settleS` s siguientes.
 *   3. Ventana de `windowS` s hasta la última muestra; mínimos de muestras y de duración cubierta.
 *   4. Mínimos cuadrados con el tiempo en horas (no el índice de fila).
 *   5. Se estima el instante en que la RECTA AJUSTADA cruza el umbral; si cae más allá del horizonte
 *      o la pendiente no es claramente descendente, se informa sin predecir.
 *  Se reporta R² del ajuste lineal como estadístico descriptivo; NO se presenta como probabilidad ni confianza.
 */
import { at, type Sample } from './samples'

export type PredictionStatus =
  | 'ok'
  | 'sin_datos'
  | 'datos_antiguos'
  | 'muestras_insuficientes'
  | 'ventana_corta'
  | 'ya_bajo_umbral'
  | 'sin_tendencia_descendente'
  | 'fuera_de_horizonte'

export interface PredictionOptions {
  threshold: number
  nowMs: number
  windowS?: number
  minSamples?: number
  minSpanS?: number
  maxAgeS?: number
  horizonS?: number
  settleS?: number
  /** Pendiente mínima (pp/h) para considerar una tendencia descendente real. */
  minDropPerH?: number
}

export interface Prediction {
  status: PredictionStatus
  message: string
  samplesUsed: number
  spanS: number
  /** pp/h (negativa = el suelo se seca). */
  slopePerH: number | null
  r2: number | null
  etaMs: number | null
  /** Humedad ajustada en el instante de la última muestra. */
  fittedNow: number | null
  /** Segmento punteado para el gráfico: (t, valor) desde la última muestra hasta el cruce. */
  line: Array<{ t: number; v: number }>
}

const EMPTY = { samplesUsed: 0, spanS: 0, slopePerH: null, r2: null, etaMs: null, fittedNow: null, line: [] }

export function linearFit(points: Array<[number, number]>): { slope: number; intercept: number; r2: number } | null {
  const n = points.length
  if (n < 2) return null
  const mx = points.reduce((a, p) => a + p[0], 0) / n
  const my = points.reduce((a, p) => a + p[1], 0) / n
  let sxx = 0, sxy = 0, syy = 0
  for (const [x, y] of points) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); syy += (y - my) ** 2 }
  if (sxx === 0) return null
  const slope = sxy / sxx
  const intercept = my - slope * mx
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy)
  return { slope, intercept, r2 }
}

export function predictThresholdCrossing(samples: Sample[], o: PredictionOptions): Prediction {
  const windowS = o.windowS ?? 3600
  const minSamples = o.minSamples ?? 12
  const minSpanS = o.minSpanS ?? 900
  const maxAgeS = o.maxAgeS ?? 120
  const horizonS = o.horizonS ?? 6 * 3600
  const settleS = o.settleS ?? 120
  const minDrop = o.minDropPerH ?? 0.5

  if (new Set(samples.map((s) => s.simulated)).size > 1) throw new Error('Los datos reales y simulados no pueden analizarse juntos')
  if (!samples.length) return { ...EMPTY, status: 'sin_datos', message: 'No hay mediciones en la ventana consultada.' }

  const last = at(samples, samples.length - 1)
  if ((o.nowMs - last.t) / 1000 > maxAgeS) {
    return { ...EMPTY, status: 'datos_antiguos', message: `La última medición tiene más de ${maxAgeS} s: no se predice sobre datos antiguos.` }
  }
  const session = last.session
  const inWindow = samples.filter((s) => s.session === session && last.t - s.t <= windowS * 1000)
  // excluir el riego y el asentamiento posterior
  let lastPumpOff = -Infinity
  const clean: Sample[] = []
  for (const s of inWindow) {
    if (s.pump) { lastPumpOff = s.t; continue }
    if (s.t - lastPumpOff < settleS * 1000) continue
    if (s.soil !== null && Number.isFinite(s.soil)) clean.push(s)
  }
  const spanS = clean.length ? (at(clean, clean.length - 1).t - at(clean, 0).t) / 1000 : 0
  const base = { samplesUsed: clean.length, spanS }
  if (clean.length < minSamples) {
    return { ...EMPTY, ...base, status: 'muestras_insuficientes', message: `Se requieren al menos ${minSamples} mediciones válidas sin riego reciente (hay ${clean.length}).` }
  }
  if (spanS < minSpanS) {
    return { ...EMPTY, ...base, status: 'ventana_corta', message: `Se requieren al menos ${Math.round(minSpanS / 60)} min de datos continuos (hay ${Math.round(spanS / 60)} min).` }
  }
  const t0 = at(clean, 0).t
  const fit = linearFit(clean.map((s) => [(s.t - t0) / 3.6e6, s.soil as number]))
  if (!fit) return { ...EMPTY, ...base, status: 'muestras_insuficientes', message: 'No fue posible ajustar una recta.' }
  const xNow = (last.t - t0) / 3.6e6
  const fittedNow = fit.intercept + fit.slope * xNow
  const common = { ...base, slopePerH: fit.slope, r2: fit.r2, fittedNow }

  if ((last.soil ?? fittedNow) < o.threshold) {
    return { ...EMPTY, ...common, status: 'ya_bajo_umbral', message: 'La humedad ya está por debajo del umbral de riego.' }
  }
  if (fit.slope > -minDrop) {
    return { ...EMPTY, ...common, status: 'sin_tendencia_descendente', message: `La pendiente (${fit.slope.toFixed(2)} pp/h) no indica un descenso sostenido.` }
  }
  const hoursToCross = (fittedNow - o.threshold) / -fit.slope
  if (hoursToCross * 3600 > horizonS) {
    return { ...EMPTY, ...common, status: 'fuera_de_horizonte', message: `El cruce estimado excede el horizonte de ${horizonS / 3600} h: no se informa una hora.` }
  }
  const etaMs = last.t + hoursToCross * 3.6e6
  return {
    ...common, status: 'ok', etaMs,
    message: `Si continúa la tendencia lineal de los últimos ${Math.round(spanS / 60)} min, el suelo alcanzaría el umbral aproximadamente en ${hoursToCross < 1 ? `${Math.round(hoursToCross * 60)} min` : `${hoursToCross.toFixed(1)} h`}. Es una extrapolación, no una garantía.`,
    line: [{ t: last.t, v: fittedNow }, { t: etaMs, v: o.threshold }],
  }
}

export interface Backtest {
  evaluated: number
  /** Error absoluto medio (min) entre el cruce predicho y el observado. */
  maeMin: number | null
  medianErrMin: number | null
  /** Cortes con predicción emitida pero sin cruce observado dentro del horizonte. */
  withoutOutcome: number
}

/** Evaluación retrospectiva (walk-forward): en cada corte sólo usa datos anteriores a ese instante. */
export function backtestPrediction(samples: Sample[], o: Omit<PredictionOptions, 'nowMs'>, stepS = 300): Backtest {
  const errs: number[] = []
  let without = 0
  if (!samples.length) return { evaluated: 0, maeMin: null, medianErrMin: null, withoutOutcome: 0 }
  const horizon = (o.horizonS ?? 6 * 3600) * 1000
  const end = at(samples, samples.length - 1).t
  for (let cut = at(samples, 0).t + (o.minSpanS ?? 900) * 1000; cut <= end; cut += stepS * 1000) {
    const past = samples.filter((s) => s.t <= cut)
    const p = predictThresholdCrossing(past, { ...o, nowMs: at(past, past.length - 1).t })
    if (p.status !== 'ok' || p.etaMs === null) continue
    const actual = samples.find((s) => s.t > cut && !s.pump && s.soil !== null && s.soil < o.threshold && s.session === at(past, past.length - 1).session)
    if (!actual || actual.t - cut > horizon) { without++; continue }
    errs.push((p.etaMs - actual.t) / 60000)
  }
  if (!errs.length) return { evaluated: 0, maeMin: null, medianErrMin: null, withoutOutcome: without }
  const sorted = [...errs].sort((a, b) => a - b)
  return {
    evaluated: errs.length, withoutOutcome: without,
    maeMin: errs.reduce((a, e) => a + Math.abs(e), 0) / errs.length,
    medianErrMin: sorted[Math.floor(sorted.length / 2)] ?? null,
  }
}
