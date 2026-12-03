/** Muestras mínimas para la analítica: se derivan de la telemetría ya almacenada (sin tablas nuevas).
 *
 *  Principios:
 *   · El eje temporal es `reference_at` (medición fiable o, si no, recepción), nunca el índice de la fila.
 *   · La identidad de un mensaje es (sesión, secuencia): los reenvíos se descartan.
 *   · Datos reales y simulados NUNCA se mezclan: cada análisis recibe muestras de un solo origen.
 */
import type { Mode, Telemetry } from '@/types/api'

export interface Sample {
  /** Instante de referencia (ms desde epoch UTC). */
  t: number
  session: string
  seq: number
  simulated: boolean
  pump: boolean
  light: boolean
  soil: number | null
  distance: number | null
  mode: Mode | null
  lockout: boolean
}

export function toSamples(rows: Telemetry[]): Sample[] {
  const seen = new Set<string>()
  const out: Sample[] = []
  for (const r of rows) {
    const t = Date.parse(r.reference_at ?? r.received_at)
    if (!Number.isFinite(t)) continue
    const key = `${r.device_id}|${r.sesion_arranque}|${r.secuencia}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      t, session: r.sesion_arranque, seq: r.secuencia, simulated: r.simulated, pump: r.bomba, light: r.iluminacion,
      soil: r.humedad_suelo, distance: r.distancia_tanque_cm, mode: r.modo_bomba, lockout: r.bloqueo_tiempo,
    })
  }
  return out.sort((a, b) => a.t - b.t || a.seq - b.seq)
}

/** Separa por origen. Un análisis jamás debe recibir ambos. */
export function splitByOrigin(samples: Sample[]): { real: Sample[]; simulated: Sample[] } {
  return { real: samples.filter((s) => !s.simulated), simulated: samples.filter((s) => s.simulated) }
}

/** Intervalo típico entre muestras (mediana, s). Sirve para fijar umbrales de hueco sin suponer 5 s. */
export function medianIntervalS(samples: Sample[]): number | null {
  const d: number[] = []
  samples.forEach((cur, i) => {
    const prev = samples[i - 1]
    if (prev && cur.session === prev.session) d.push((cur.t - prev.t) / 1000)
  })
  if (!d.length) return null
  d.sort((a, b) => a - b)
  return d[Math.floor(d.length / 2)] ?? null
}

/** Acceso indexado seguro (el tsconfig activa noUncheckedIndexedAccess). Los llamadores validan el rango antes. */
export function at<T>(a: readonly T[], i: number): T {
  const x = a[i]
  if (x === undefined) throw new RangeError(`índice ${i} fuera de rango (longitud ${a.length})`)
  return x
}
