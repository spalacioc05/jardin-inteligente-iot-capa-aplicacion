/** Espejo de las reglas de seguridad del firmware para guiar la interfaz.
 *  Es sólo ayuda visual: el backend y, sobre todo, la ESP32 validan siempre. */
import type { Mode, Telemetry } from '@/types/api'

export const PUMP_CUTOFF_CM = 4
export const EMERGENCY_CM = 5
export const DISTANCE_MIN = 2
export const DISTANCE_MAX = 400
export const PUMP_MAX_S = 30
export const PUMP_REST_S = 5

export type DistanceStatus = 'SEGURO' | 'ADVERTENCIA' | 'EMERGENCIA' | 'INVALIDA'

export function classifyDistance(d: number | null | undefined): DistanceStatus {
  if (d === null || d === undefined || !Number.isFinite(d) || d < DISTANCE_MIN || d > DISTANCE_MAX) return 'INVALIDA'
  if (d < PUMP_CUTOFF_CM) return 'SEGURO'
  if (d <= EMERGENCY_CM) return 'ADVERTENCIA'
  return 'EMERGENCIA'
}

export function pumpBlockers(
  t: Telemetry | null,
  soilThreshold: number | null,
  opts: { manual: boolean; online: boolean } = { manual: false, online: true },
): string[] {
  if (!t) return ['ESTADO_DESCONOCIDO']
  if (!opts.online) return ['DISPOSITIVO_DESCONECTADO']
  const out: string[] = []
  const tank = classifyDistance(t.distancia_tanque_cm)
  if (tank === 'ADVERTENCIA') out.push('NIVEL_TANQUE_INSUFICIENTE')
  if (tank === 'EMERGENCIA') out.push('EMERGENCIA_TANQUE')
  if (tank === 'INVALIDA') out.push('SENSOR_DISTANCIA_INVALIDO')
  if (t.humedad_suelo === null) out.push('SENSOR_SUELO_INVALIDO')
  else if (soilThreshold !== null && t.humedad_suelo >= soilThreshold) out.push('SUELO_HUMEDO')
  if (t.bloqueo_tiempo) out.push('REPOSO_OBLIGATORIO')
  if (opts.manual) {
    if ((t.modo_bomba as Mode | null) === 'AUTO') out.push('MODO_AUTOMATICO_ACTIVO')
    if (t.bomba) out.push('BOMBA_YA_ACTIVA')
  }
  return out
}

export type GardenHealth = 'healthy' | 'attention' | 'emergency' | 'offline' | 'unknown'

export function gardenHealth(connection: string, t: Telemetry | null, soilThreshold: number | null): {
  level: GardenHealth
  title: string
  reasons: string[]
} {
  if (connection === 'OFFLINE') return { level: 'offline', title: 'Dispositivo desconectado', reasons: ['Las tarjetas en vivo quedan sin lectura hasta que se restablezca el enlace.'] }
  if (!t) return { level: 'unknown', title: 'Esperando datos', reasons: ['Aún no hay telemetría de este dispositivo.'] }
  const tank = classifyDistance(t.distancia_tanque_cm)
  if (tank === 'EMERGENCIA' || tank === 'INVALIDA') {
    return {
      level: 'emergency',
      title: 'Emergencia del tanque',
      reasons: [tank === 'INVALIDA' ? 'El ultrasónico no entrega una lectura válida.' : 'Distancia al agua superior a 5 cm.', ...(t.buzzer ? ['Alarma sonora reportada activa.'] : [])],
    }
  }
  const reasons: string[] = []
  if (tank === 'ADVERTENCIA') reasons.push('Nivel del tanque bajo (4–5 cm).')
  const bad = (Object.entries(t.calidad) as [string, string][]).filter(([, q]) => q !== 'OK')
  if (bad.length) reasons.push(`${bad.length} sensor(es) sin lectura válida.`)
  if (soilThreshold !== null && t.humedad_suelo !== null && t.humedad_suelo < soilThreshold) reasons.push('Suelo por debajo del umbral de humedad.')
  if (reasons.length) return { level: 'attention', title: 'Requiere atención', reasons }
  if ([t.humedad_suelo, t.iluminacion_pct, t.temperatura_ambiente, t.humedad_ambiente].some((value) => value === null)) {
    return { level: 'attention', title: 'Lecturas incompletas', reasons: ['Hay sensores sin datos vigentes.'] }
  }
  return { level: 'healthy', title: 'Sensores dentro de las reglas evaluadas', reasons: ['Lecturas disponibles y distancia al agua en zona segura.'] }
}
