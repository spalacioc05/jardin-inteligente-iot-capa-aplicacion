/** Utilidades puras de la bitácora de mantenimiento (formulario, componentes, CSV). Sin E/S. */
import type { InventoryItem, MaintenanceEntry } from '@/types/api'
import { csvCell } from '@/lib/report'

export const DETAIL_MAX = 1000
export const REASON_MAX = 500
/** Piezas que no son sensor ni actuador pero se pueden mantener (misma lista que la base de datos). */
export const STRUCTURAL_COMPONENTS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'tanque', label: 'Tanque de agua' },
  { code: 'manguera', label: 'Manguera' },
  { code: 'caja_circuitos', label: 'Caja de circuitos' },
  { code: 'estructura', label: 'Estructura' },
  { code: 'esp32', label: 'Placa ESP32' },
]

const SENSOR_LABEL: Record<string, string> = {
  suelo: 'Sensor de humedad del suelo', distancia: 'Sensor ultrasónico (nivel del tanque)', luz: 'Sensor de luz (LDR)',
  temperatura: 'Temperatura ambiente (DHT)', humedad_aire: 'Humedad del aire (DHT)',
  bomba: 'Bomba de agua', iluminacion: 'Iluminación', buzzer: 'Buzzer',
}

export const componentLabel = (code: string | null): string =>
  code === null ? 'Sin componente específico'
    : (SENSOR_LABEL[code] ?? STRUCTURAL_COMPONENTS.find((c) => c.code === code)?.label ?? code)

/** Componentes elegibles: inventario del dispositivo (sensores y actuadores) + piezas estructurales, sin duplicados. */
export function componentOptions(inventory: InventoryItem[]): Array<{ code: string; label: string }> {
  const seen = new Set<string>()
  const out: Array<{ code: string; label: string }> = []
  for (const it of inventory) {
    if (seen.has(it.componente)) continue
    seen.add(it.componente)
    out.push({ code: it.componente, label: componentLabel(it.componente) })
  }
  for (const c of STRUCTURAL_COMPONENTS) if (!seen.has(c.code)) out.push(c)
  return out
}

const pad = (n: number) => String(n).padStart(2, '0')
/** Colombia no tiene horario de verano: UTC−5 todo el año. */
const BOGOTA_OFFSET_MS = -5 * 3600 * 1000

/** Valor de `<input type="datetime-local">` (hora de Colombia) para un instante. */
export function toLocalInput(d: Date): string {
  const b = new Date(d.getTime() + BOGOTA_OFFSET_MS)
  return `${b.getUTCFullYear()}-${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}T${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`
}

/** Convierte el valor de `datetime-local` (hora de Colombia) a ISO UTC; `null` si no es una fecha válida. */
export function fromLocalInput(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number]
  const ms = Date.UTC(y, mo - 1, d, h, mi) - BOGOTA_OFFSET_MS
  const dt = new Date(ms)
  // rechaza fechas inexistentes (31 de febrero) que Date.UTC normalizaría
  if (toLocalInput(dt) !== v) return null
  return dt.toISOString()
}

export interface MaintenanceForm { type: string; component: string; detail: string; performedAt: string }
export type FormErrors = Partial<Record<keyof MaintenanceForm, string>>

/** Validación en el cliente (la base de datos repite las mismas reglas: esto sólo evita viajes inútiles). */
export function validateForm(f: MaintenanceForm, now: Date): FormErrors {
  const e: FormErrors = {}
  if (!f.type) e.type = 'Elija el tipo de mantenimiento.'
  const detail = f.detail.trim()
  if (!detail) e.detail = 'Describa qué se hizo.'
  else if (detail.length > DETAIL_MAX) e.detail = `Máximo ${DETAIL_MAX} caracteres.`
  const iso = fromLocalInput(f.performedAt)
  if (!iso) e.performedAt = 'Indique una fecha y hora válidas.'
  else if (new Date(iso).getTime() > now.getTime() + 5 * 60_000) e.performedAt = 'La fecha no puede ser futura.'
  else if (new Date(iso).getUTCFullYear() < 2020) e.performedAt = 'La fecha es anterior a 2020.'
  return e
}

const HEADER = ['id', 'dispositivo', 'simulado', 'tipo', 'componente', 'detalle', 'realizado_utc', 'registrado_utc', 'registrado_por', 'anulado', 'anulado_utc', 'motivo_anulacion']
export function maintenanceToCsv(rows: MaintenanceEntry[]): string {
  const body = rows.map((r) => [r.id, r.device_id, r.simulated, r.type, r.component, r.detail, r.performed_at, r.registered_at, r.registered_by, r.voided, r.voided_at, r.void_reason].map(csvCell).join(','))
  return [HEADER.join(','), ...body].join('\n') + '\n'
}

export function maintenanceFileName(deviceId: string, simulated: boolean, day: string): string {
  return `mantenimiento_${simulated ? 'SIMULADO_' : ''}${deviceId.replace(/[^A-Za-z0-9_-]/g, '_')}_${day}.csv`
}
