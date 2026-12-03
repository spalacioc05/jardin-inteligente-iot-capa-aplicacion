/** Notificaciones internas derivadas de los eventos del dispositivo (sin servicios externos de mensajería).
 *
 *  Dos conceptos que NO deben confundirse:
 *    · RESOLUCIÓN: la condición terminó. La decide el dispositivo al informar la recuperación
 *      (nivel restablecido, sensor recuperado, dispositivo conectado). Nadie puede «resolver» a mano.
 *    · RECONOCIMIENTO: una persona vio la notificación. No cierra la condición: una alerta
 *      reconocida sigue ABIERTA hasta que se recupera de verdad.
 *  El reconocimiento es local al navegador (no hay tabla de reconocimientos en el modelo de datos).
 */
import type { EventType, GardenEvent, Severity } from '@/types/api'

export type NotificationState = 'abierta' | 'resuelta' | 'informativa'

export interface Notification {
  id: string
  event: GardenEvent
  t: number
  severity: Severity
  state: NotificationState
  /** Instante en que el dispositivo informó la recuperación (sólo si `state === 'resuelta'`). */
  resolvedAt: number | null
}

/** Qué alerta cierra cada evento de recuperación (mismo vocabulario que el backend). */
const RESOLVES: Partial<Record<EventType, EventType[]>> = {
  TANK_NORMAL: ['TANK_EMERGENCY', 'TANK_WARNING'],
  SENSOR_RECOVERED: ['SENSOR_FAILURE'],
  DEVICE_ONLINE: ['DEVICE_OFFLINE'],
}
/** Tipos que son una condición con principio y fin; el resto son avisos puntuales sin cierre. */
const CONDITIONS = new Set<EventType>(['TANK_EMERGENCY', 'TANK_WARNING', 'SENSOR_FAILURE', 'DEVICE_OFFLINE'])
/** Eventos que merecen notificación aunque no tengan cierre. */
const NOTABLE = new Set<EventType>(['COMMAND_REJECTED', 'SAFETY_BLOCK', 'SAFETY_INCONSISTENCY'])

const sensorOf = (e: GardenEvent): string | null => (typeof e.details.sensor === 'string' ? e.details.sensor : null)

/** Un SENSOR_RECOVERED sólo cierra el fallo del mismo sensor (si ambos informan cuál es). */
function closes(recovery: GardenEvent, alert: GardenEvent): boolean {
  if (!RESOLVES[recovery.type]?.includes(alert.type)) return false
  if (recovery.type === 'SENSOR_RECOVERED') {
    const a = sensorOf(alert), r = sensorOf(recovery)
    if (a && r && a !== r) return false
  }
  return true
}

/** Deriva las notificaciones de un solo origen (real o simulado). Más recientes primero. */
export function deriveNotifications(events: GardenEvent[], simulated: boolean): Notification[] {
  const evs = events
    .filter((e) => e.simulated === simulated)
    .map((e) => ({ e, t: Date.parse(e.occurred_at) }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)
  const out: Notification[] = []
  evs.forEach(({ e, t }, i) => {
    if (!CONDITIONS.has(e.type) && !NOTABLE.has(e.type)) return
    if (CONDITIONS.has(e.type)) {
      const rec = evs.slice(i + 1).find((x) => closes(x.e, e))
      out.push({ id: e.id, event: e, t, severity: e.severity, state: rec ? 'resuelta' : 'abierta', resolvedAt: rec ? rec.t : null })
    } else {
      out.push({ id: e.id, event: e, t, severity: e.severity, state: 'informativa', resolvedAt: null })
    }
  })
  return out.sort((a, b) => b.t - a.t)
}

/** Pendientes de atención: abiertas aún no reconocidas (lo que muestra la campana). */
export function unacknowledgedOpen(list: Notification[], acknowledged: ReadonlySet<string>): Notification[] {
  return list.filter((n) => n.state === 'abierta' && !acknowledged.has(n.id))
}

export const ackKey = (deviceId: string) => `jardin.ack.${deviceId}`

export function loadAcknowledged(deviceId: string, storage: Pick<Storage, 'getItem'> = localStorage): Set<string> {
  try {
    const raw = storage.getItem(ackKey(deviceId))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Guarda sólo los identificadores aún presentes (evita que la lista crezca sin límite). */
export function saveAcknowledged(deviceId: string, ids: Set<string>, present: ReadonlySet<string>, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(ackKey(deviceId), JSON.stringify([...ids].filter((i) => present.has(i))))
  } catch {
    /* almacenamiento no disponible: el reconocimiento dura lo que dure la sesión */
  }
}
