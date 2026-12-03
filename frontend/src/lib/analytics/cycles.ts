/** Reconstrucción de ciclos de riego a partir de las transiciones OBSERVADAS de la bomba.
 *
 *  Reglas de honestidad:
 *   · Un ciclo sólo es `completo` si se observaron su arranque y su parada en muestras contiguas
 *     (sin huecos mayores que `maxGapS` y sin cambio de sesión de arranque entre ambas).
 *   · Si se pierde la continuidad (hueco, reinicio, fin de datos) el ciclo es `incompleto` y su
 *     duración queda en null: nunca se «une» por encima de un hueco.
 *   · Un ciclo con la bomba aún encendida en la última muestra reciente es `activo`.
 *   · La duración observada tiene una incertidumbre de ± un intervalo de muestreo.
 *   · Las causas de arranque se toman del modo REPORTADO; las de parada se marcan como INFERIDAS.
 */
import type { Sample } from './samples'
import { at, medianIntervalS } from './samples'
import { nominalVolumeL } from './water'

export type CycleStatus = 'completo' | 'incompleto' | 'activo'

export interface Cycle {
  id: string
  session: string
  simulated: boolean
  status: CycleStatus
  startMs: number | null
  endMs: number | null
  /** Duración observada (s); null si el ciclo no está completo. */
  durationS: number | null
  /** ± incertidumbre por la resolución de muestreo (s). */
  uncertaintyS: number | null
  soilBefore: number | null
  soilAfter: number | null
  /** Variación en puntos porcentuales del indicador relativo de suelo. */
  soilDeltaPp: number | null
  distanceBefore: number | null
  distanceAfter: number | null
  mode: 'AUTO' | 'MANUAL' | null
  startCause: string
  stopCause: { text: string; inferred: true } | null
  /** Litros nominales (duración × 240 L/h / 3600); null si la duración es desconocida. */
  nominalVolumeL: number | null
  notes: string[]
}

export interface CycleOptions {
  /** Hueco máximo entre muestras contiguas (s). Por defecto max(30, 4 × intervalo típico). */
  maxGapS?: number
  /** Ventana tras el apagado en la que se busca la humedad posterior (s). */
  afterWindowS?: [number, number]
  /** Umbral de humedad configurado (sólo para etiquetar la causa inferida de parada). */
  soilThreshold?: number
  /** Instante «ahora» (ms) para decidir si un ciclo abierto sigue activo. */
  nowMs?: number
  flowLph?: number
  /** Duración máxima continua del firmware (s), para etiquetar la parada por tiempo. */
  maxContinuousS?: number
}

const MODE_TEXT = { AUTO: 'Modo automático (reportado)', MANUAL: 'Modo manual (reportado)' } as const

export function reconstructCycles(samples: Sample[], opts: CycleOptions = {}): Cycle[] {
  if (new Set(samples.map((s) => s.simulated)).size > 1) {
    throw new Error('Los datos reales y simulados no pueden analizarse juntos')
  }
  const interval = medianIntervalS(samples) ?? 5
  const maxGap = (opts.maxGapS ?? Math.max(30, interval * 4)) * 1000
  const afterLo = (opts.afterWindowS?.[0] ?? 10) * 1000
  const afterHi = (opts.afterWindowS?.[1] ?? 90) * 1000
  const maxCont = opts.maxContinuousS ?? 30
  const now = opts.nowMs ?? (samples.length ? at(samples, samples.length - 1).t : 0)
  const cycles: Cycle[] = []

  const lastValid = (idx: number, key: 'soil' | 'distance', before: number, within = 60_000): number | null => {
    for (let k = idx; k >= 0; k--) {
      const s = at(samples, k)
      if (s.session !== at(samples, idx).session || before - s.t > within) break
      if (s[key] !== null) return s[key]
    }
    return null
  }
  const firstAfter = (idx: number, key: 'soil' | 'distance', endT: number): number | null => {
    for (let k = idx; k < samples.length; k++) {
      const s = at(samples, k)
      if (s.session !== at(samples, idx).session || s.t - endT > afterHi) break
      if (s.pump) break // volvió a regar: no es una medición posterior limpia
      if (s.t - endT >= afterLo && s[key] !== null) return s[key]
    }
    return null
  }

  let i = 0
  while (i < samples.length) {
    if (!at(samples, i).pump) { i++; continue }
    const first = i
    const notes: string[] = []
    const prev = first > 0 && at(samples, first - 1).session === at(samples, first).session ? at(samples, first - 1) : null
    const startObserved = prev !== null && !prev.pump && at(samples, first).t - prev.t <= maxGap
    if (!startObserved) notes.push(prev ? 'Hueco de datos antes del arranque' : 'Arranque no observado (inicio de sesión o de datos)')

    // avanzar mientras la bomba siga encendida y haya continuidad
    let j = first
    let broken = false
    while (j + 1 < samples.length && at(samples, j + 1).pump) {
      if (at(samples, j + 1).session !== at(samples, j).session || at(samples, j + 1).t - at(samples, j).t > maxGap) { broken = true; break }
      j++
    }
    const lastOn = at(samples, j)
    const next = j + 1 < samples.length ? at(samples, j + 1) : null
    const stopObserved = !broken && next !== null && !next.pump && next.session === lastOn.session && next.t - lastOn.t <= maxGap
    const id = `${at(samples, first).session}:${at(samples, first).seq}`
    const base = { id, session: at(samples, first).session, simulated: at(samples, first).simulated }
    const mode = at(samples, first).mode
    const startCause = mode ? MODE_TEXT[mode] : 'No reportada'

    if (stopObserved && startObserved) {
      const startMs = at(samples, first).t
      const endMs = next.t
      const durationS = (endMs - startMs) / 1000
      const before = lastValid(first - 1, 'soil', startMs)
      const after = firstAfter(j + 1, 'soil', endMs)
      const dBefore = lastValid(first - 1, 'distance', startMs)
      const dAfter = firstAfter(j + 1, 'distance', endMs)
      let stop = 'No determinada'
      if (durationS >= maxCont - interval) stop = 'Posible límite de tiempo máximo continuo'
      else if (opts.soilThreshold !== undefined && after !== null && after >= opts.soilThreshold) stop = 'Posible: la humedad alcanzó el umbral'
      else if (dAfter !== null && dAfter >= 4) stop = 'Posible: nivel del tanque en zona de bloqueo'
      else if (mode === 'MANUAL') stop = 'Posible: duración solicitada cumplida u orden de parada'
      if (after === null) notes.push('Sin lectura de humedad posterior en la ventana de asentamiento')
      cycles.push({
        ...base, status: 'completo', startMs, endMs, durationS, uncertaintyS: interval,
        soilBefore: before, soilAfter: after, soilDeltaPp: before !== null && after !== null ? after - before : null,
        distanceBefore: dBefore, distanceAfter: dAfter, mode, startCause, stopCause: { text: stop, inferred: true },
        nominalVolumeL: nominalVolumeL(durationS, opts.flowLph), notes,
      })
    } else {
      const stillRunning = !broken && next === null && now - lastOn.t <= maxGap
      cycles.push({
        ...base, status: stillRunning ? 'activo' : 'incompleto',
        startMs: startObserved ? at(samples, first).t : null, endMs: null, durationS: null, uncertaintyS: null,
        soilBefore: startObserved ? lastValid(first - 1, 'soil', at(samples, first).t) : null, soilAfter: null, soilDeltaPp: null,
        distanceBefore: null, distanceAfter: null, mode, startCause, stopCause: null, nominalVolumeL: null,
        notes: stillRunning ? notes : [...notes, broken ? 'Se perdió la continuidad durante el ciclo' : 'Parada no observada'],
      })
    }
    i = broken ? j + 1 : j + 1
  }
  return cycles
}
