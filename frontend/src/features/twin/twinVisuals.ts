/** Derivación PURA de los estados visuales del gemelo a partir del `TwinModel`.
 *
 *  La escena 3D (y los atributos `data-*` que la exponen para las pruebas) leen SOLO de aquí: así la regla
 *  «desconocido ≠ apagado» vive en un único sitio y se puede verificar sin WebGL.
 *
 *  Todos los indicadores son RELATIVOS: ninguno es una medición calibrada (ni caudal, ni volumen, ni lux).
 */
import type { DistanceStatus } from '@/lib/rules'
import type { TwinComponentId, TwinModel } from './twinModel'

/** Estado visual de un elemento: encendido, apagado (REPORTADO) o desconocido (atenuado con trama, nunca «apagado»). */
export type Tri = 'on' | 'off' | 'unknown'
export type LedColor = 'VERDE' | 'AMARILLO' | 'ROJO'
export const LED_COLORS: readonly LedColor[] = ['ROJO', 'AMARILLO', 'VERDE'] as const

/** Piezas pasivas que, aun sin telemetría propia, dependen de la conexión o del estado de otra pieza. */
const STATEFUL_PASSIVE: readonly TwinComponentId[] = ['esp32', 'manguera']

export interface TwinVisuals {
  live: boolean
  simulated: boolean
  pump: Tri
  /** Bloqueo por tiempo de la bomba (reposo) reportado. */
  lockout: Tri
  light: Tri
  buzzer: Tri
  led: Record<LedColor, Tri>
  /** LED reportado encendido (null si ninguno o si el estado es desconocido). */
  ledActive: LedColor | null
  /** Ondas Wi-Fi: solo con conexión en línea y datos vigentes. */
  wifi: boolean
  /** Emergencia de tanque reportada (LED rojo + buzzer). */
  emergency: boolean
  /** Humedad relativa del suelo 0–1 (null si se desconoce o la lectura es inválida). */
  soil: number | null
  /** Luz ambiental relativa 0–1. */
  ambientLight: number | null
  /** Temperatura relativa 0–1 sobre 10–40 °C (solo para el color del indicador del DHT11). */
  temp: number | null
  tank: { zone: DistanceStatus; unknown: boolean; /** 0 = arriba de la regla (zona segura) · 1 = abajo (emergencia). Es CUALITATIVO. */ marker: number | null }
  /** Componentes con estado propio que hoy son desconocidos. */
  unknownIds: TwinComponentId[]
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

/** Posición del marcador sobre la regla cualitativa del tanque (2–4 verde · 4–5 amarillo · >5 rojo). Sin lectura ⇒ null. */
export function tankMarker(distanceCm: number | null, live: boolean): number | null {
  if (!live || distanceCm === null) return null
  if (distanceCm < 2) return 1
  if (distanceCm < 4) return ((distanceCm - 2) / 2) * 0.42
  if (distanceCm <= 5) return 0.42 + (distanceCm - 4) * 0.2
  return 0.62 + (Math.min(distanceCm - 5, 5) / 5) * 0.38
}

export function deriveVisuals(model: TwinModel): TwinVisuals {
  const live = model.live
  const tri = (on: boolean): Tri => (!live ? 'unknown' : on ? 'on' : 'off')
  const led = { VERDE: tri(model.led === 'VERDE'), AMARILLO: tri(model.led === 'AMARILLO'), ROJO: tri(model.led === 'ROJO') }
  const r = model.readings
  const unknownIds = (Object.keys(model.components) as TwinComponentId[]).filter((id) => {
    const c = model.components[id]
    return c.state === 'desconocido' && (!c.passive || STATEFUL_PASSIVE.includes(id))
  })
  return {
    live, simulated: model.simulated,
    pump: tri(model.pumpOn), lockout: tri(model.pumpLockout), light: tri(model.lightOn), buzzer: tri(model.buzzerOn), led,
    ledActive: live ? model.led : null,
    wifi: model.online && live,
    emergency: live && (r.emergency || model.led === 'ROJO'),
    soil: r.soilPct === null ? null : clamp01(r.soilPct / 100),
    ambientLight: r.lightPct === null ? null : clamp01(r.lightPct / 100),
    temp: r.tempC === null ? null : clamp01((r.tempC - 10) / 30),
    tank: { zone: model.tank.zone, unknown: !live, marker: tankMarker(model.tank.distanceCm, live) },
    unknownIds,
  }
}

/** Color del sustrato (hex) según la humedad relativa: seco = marrón claro, húmedo = marrón oscuro. Sin dato = neutro. */
export function soilColor(rel: number | null): string {
  if (rel === null) return '#7d7468'
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * rel)
  const dry = [176, 140, 98], wet = [62, 40, 26]
  return `#${[0, 1, 2].map((i) => lerp(dry[i]!, wet[i]!).toString(16).padStart(2, '0')).join('')}`
}

/** Atributos `data-*` del contenedor 3D: contrato de observación para las pruebas E2E y para depuración. */
export function twinDataAttributes(v: TwinVisuals): Record<string, string> {
  return {
    'data-live': String(v.live),
    'data-simulated': String(v.simulated),
    'data-pump-on': String(v.pump === 'on'),
    'data-pump': v.pump,
    'data-lockout': v.lockout,
    'data-light-on': String(v.light === 'on'),
    'data-light': v.light,
    'data-buzzer': String(v.buzzer === 'on'),
    'data-led': v.ledActive ?? (v.live ? 'NINGUNO' : 'DESCONOCIDO'),
    'data-wifi': String(v.wifi),
    'data-emergency': String(v.emergency),
    'data-zone': v.tank.zone,
    'data-unknown': v.unknownIds.join(','),
  }
}
