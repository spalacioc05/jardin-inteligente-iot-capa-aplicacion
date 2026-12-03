/** Contratos de datos compartidos por el modo local (FastAPI) y el modo cloud (Supabase). */

export type Indicator = 'VERDE' | 'AMARILLO' | 'ROJO'
export type Mode = 'AUTO' | 'MANUAL'
export type AdapterKind = 'simulator' | 'http' | 'mqtt' | 'rainmaker' | 'none' | 'serial_usb'
export type Connection = 'ONLINE' | 'OFFLINE' | 'UNKNOWN'
export type Quality = 'OK' | 'INVALIDA' | 'SIN_DATO'
export type Role = 'admin' | 'operator' | 'viewer'
export type Severity = 'info' | 'warning' | 'critical'

export type SensorKey = 'suelo' | 'distancia' | 'luz' | 'temperatura' | 'humedad_aire'

export type VariableKey =
  | 'humedad_suelo'
  | 'distancia_tanque_cm'
  | 'temperatura_ambiente'
  | 'humedad_ambiente'
  | 'iluminacion_pct'

/** Origen de la fecha de medición. La hora de recepción NUNCA se presenta como medición. */
export type TimestampSource = 'DISPOSITIVO_UTC' | 'RECEPCION' | 'RELOJ_NO_CONFIABLE'

/** Prefijo honesto para mostrar una hora: «Medido» sólo si el dispositivo informó una hora UTC fiable. */
export const timestampPrefix = (s: TimestampSource | null | undefined): 'Medido' | 'Recibido' =>
  s === 'DISPOSITIVO_UTC' ? 'Medido' : 'Recibido'

export const TIMESTAMP_SOURCE_LABEL: Record<TimestampSource, string> = {
  DISPOSITIVO_UTC: 'Hora UTC del dispositivo',
  RECEPCION: 'Sin hora del dispositivo (se usa la recepción)',
  RELOJ_NO_CONFIABLE: 'Reloj del dispositivo no confiable (se usa la recepción)',
}

export interface Telemetry {
  schema_version: number
  /** Sesión de arranque + secuencia = clave de deduplicación (junto con device_id). */
  sesion_arranque: string
  secuencia: number
  device_id: string
  /** Fecha de medición: sólo si el dispositivo informó una hora UTC fiable; si no, null. */
  recorded_at: string | null
  /** Medición si existe; si no, recepción. Eje temporal de gráficos y orden (no es una medición). */
  reference_at: string
  timestamp_source: TimestampSource
  received_at: string
  processed_at: string
  humedad_suelo: number | null
  adc_suelo: number | null
  adc_suelo_crudo: number | null
  distancia_tanque_cm: number | null
  iluminacion_pct: number | null
  adc_luz: number | null
  adc_luz_crudo: number | null
  temperatura_ambiente: number | null
  humedad_ambiente: number | null
  bomba: boolean
  iluminacion: boolean
  buzzer: boolean
  indicador: Indicator | null
  emergencia: boolean | null
  bloqueo_tiempo: boolean
  modo_bomba: Mode | null
  modo_iluminacion: Mode | null
  config_version: number | null
  calidad: Partial<Record<SensorKey, Quality>>
  source: AdapterKind
  simulated: boolean
}

export interface DeviceSummary {
  id: string
  name: string
  adapter: AdapterKind
  simulated: boolean
  description?: string | null
  connection: Connection
  last_seen_at: string | null
  configured: boolean
  role?: Role
}

export interface DeviceStatus {
  device_id: string
  name: string
  adapter: AdapterKind
  simulated: boolean
  connection: Connection
  connection_reason: string | null
  last_seen_at: string | null
  last_measurement_at: string | null
  last_reference_at?: string | null
  last_timestamp_source?: TimestampSource | null
  telemetry: Telemetry | null
  lockouts: string[]
  scenario: string | null
  sensor_status: Partial<Record<SensorKey, Quality>>
  stale: boolean
}

export interface ConfigValues {
  umbral_humedad_suelo_pct: number
  umbral_iluminacion_pct: number
  duracion_manual_s: number
  intervalo_telemetria_s: number
}

export interface CriticalLimit {
  key: string
  label: string
  value: number
  unit: string
  description: string
}

export interface ConfigState {
  device_id: string
  desired: ConfigValues
  desired_version: number
  desired_updated_at: string | null
  desired_updated_by: string | null
  applied: ConfigValues | null
  applied_version: number | null
  applied_at: string | null
  status: 'CONFIRMADA' | 'PENDIENTE' | 'RECHAZADA' | 'SIN_CONFIRMAR'
  reject_reason: string | null
  critical_limits: CriticalLimit[]
}

export type CommandKind = 'RIEGO_MANUAL' | 'ILUMINACION_MANUAL' | 'MODO_BOMBA' | 'MODO_ILUMINACION'
export type CommandState = 'PENDIENTE' | 'ENVIADO' | 'CONFIRMADO' | 'RECHAZADO' | 'EXPIRADO' | 'FALLIDO'

export interface CommandRequest {
  command_id?: string
  comando: CommandKind
  estado: 'ON' | 'OFF' | 'AUTO' | 'MANUAL'
  duracion_s?: number
  ttl_s?: number
}

export interface Command {
  id: string
  device_id: string
  comando: CommandKind
  estado_solicitado: string
  duracion_s: number | null
  state: CommandState
  reason: string | null
  reason_text: string | null
  requested_by: string | null
  origin: 'local' | 'cloud'
  simulated: boolean
  created_at: string
  sent_at: string | null
  expires_at: string
  resolved_at: string | null
  device_bomba: boolean | null
  device_iluminacion: boolean | null
}

export type EventType =
  | 'TANK_EMERGENCY' | 'TANK_WARNING' | 'TANK_NORMAL' | 'SENSOR_FAILURE' | 'SENSOR_RECOVERED'
  | 'PUMP_START' | 'PUMP_STOP' | 'LIGHT_ON' | 'LIGHT_OFF' | 'DEVICE_OFFLINE' | 'DEVICE_ONLINE'
  | 'CONFIG_CHANGE' | 'CONFIG_APPLIED' | 'COMMAND_REJECTED' | 'SAFETY_BLOCK'
  | 'SAFETY_INCONSISTENCY' | 'MODE_CHANGE' | 'SYSTEM'

export type EventCategory = 'ACTUADOR' | 'ALERTA' | 'SISTEMA'

export interface GardenEvent {
  id: string
  categoria: EventCategory
  event_uid: string | null
  device_id: string
  type: EventType
  severity: Severity
  message: string
  details: Record<string, unknown>
  occurred_at: string
  received_at: string
  simulated: boolean
  source: AdapterKind
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface SeriesPoint {
  t: string
  avg: number | null
  min: number | null
  max: number | null
  count: number
}

export interface Series {
  device_id: string
  variable: VariableKey
  unit: string
  from: string
  to: string
  bucket_s: number
  points: SeriesPoint[]
  empty: boolean
}

export interface VariableStats {
  unit: string
  avg: number | null
  min: number | null
  max: number | null
  count: number
}

export interface Summary {
  device_id: string
  from: string
  to: string
  rows: number
  first_at: string | null
  last_at: string | null
  variables: Record<VariableKey, VariableStats>
  pump: {
    cycles: number
    active_seconds: number
    estimated_water_l: number
    is_estimate: boolean
    note: string
  }
  events: {
    by_type: Record<string, number>
    tank_emergencies: number
    sensor_failures: number
    rejected_commands: number
  }
}

export interface AdapterHealth {
  device_id: string
  kind: AdapterKind
  simulated: boolean
  state: 'running' | 'stopped' | 'error' | 'pending_validation'
  connected: boolean
  last_message_at: string | null
  last_error: string | null
  /** Contadores del adaptador local; `null` = no disponibles desde este origen (modo nube). */
  messages_received: number | null
  invalid_messages: number | null
  duplicates: number | null
  reconnects: number | null
  note: string | null
  /** La fuente sólo transmite: no admite órdenes ni configuración (USB serial con el firmware actual). */
  read_only?: boolean
  /** Diagnóstico propio del enlace (puerto, velocidad, tramas…). */
  details?: Record<string, unknown> | null
}

export interface CloudSyncState {
  enabled: boolean
  online?: boolean
  pending?: number
  dead?: number
  oldest_pending_at?: string | null
  last_success_at?: string | null
  last_error?: string | null
  consecutive_failures?: number
  includes_simulated?: boolean
}

export interface SystemInfo {
  adapters: AdapterHealth[]
  real_adapter_options: Record<string, string | null>
  ws_clients: number
  cloud_sync: CloudSyncState
  /** `null` = el origen (p. ej. Supabase) no lo informa. */
  retention_days: number | null
  persist_interval_s: number | null
}

export interface Scenario {
  id: string
  label: string
  description: string
}

export interface Principal {
  actor: string
  role: Role
  mode: 'local_demo' | 'token' | 'cloud'
  local_demo: boolean
}

export type RealtimeMessage =
  | { type: 'telemetry'; data: Telemetry }
  | { type: 'status'; data: DeviceStatus }
  | { type: 'event'; data: GardenEvent }
  | { type: 'command'; data: Command }
  | { type: 'config'; data: ConfigState }
  | { type: 'resync' }
  | { type: 'pong' }

export interface EventFilters {
  deviceId?: string
  severities?: Severity[]
  types?: EventType[]
  categoria?: EventCategory
  from?: string
  to?: string
  page?: number
  pageSize?: number
}

export type QualityErrorType =
  | 'FUERA_DE_RANGO' | 'SENSOR_FALLO' | 'ESQUEMA_INVALIDO' | 'DUPLICADO' | 'FUERA_DE_ORDEN' | 'DISPOSITIVO_NO_REGISTRADO' | 'RELOJ_NO_CONFIABLE'

export interface QualityError {
  id: string
  tipo: QualityErrorType
  sensor: string | null
  detalle: string
  /** Valor descartado. Se conserva sólo aquí: en la telemetría la lectura inválida es N/D, nunca 0. */
  valor_original: number | null
  detected_at: string
}

export interface QualitySummary {
  por_tipo: Partial<Record<QualityErrorType, number>>
  total: number
}

/** Componente del inventario (sensor o actuador) y su GPIO, si el cableado fue declarado. */
export interface InventoryItem {
  clase: 'sensor' | 'actuador'
  componente: string
  tipo: string
  unidad: string | null
  simbolo: string | null
  modelo: string | null
  activo: boolean
  gpio: number | null
  modo_gpio: string | null
  funcion: string | null
}

/** Tipo de mantenimiento (catálogo). */
export interface MaintenanceType {
  code: string
  label: string
}

/** Registro de la bitácora de mantenimiento: texto escrito por una persona, nunca una medición. */
export interface MaintenanceEntry {
  id: number
  device_id: string
  simulated: boolean
  type: string
  type_label: string
  component: string | null
  detail: string
  /** Cuándo se hizo el trabajo (lo indica quien registra). */
  performed_at: string
  /** Cuándo se asentó en el sistema (lo fija el servidor). */
  registered_at: string
  registered_by: string
  voided: boolean
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
}

export interface MaintenanceInput {
  type: string
  detail: string
  component?: string | null
  performed_at?: string | null
}

/** Certeza de la identificación de la planta física. */
export type IdentificationState = 'CONFIRMADA' | 'TENTATIVA' | 'NO_CONFIRMADA'

/** Planta asociada a un dispositivo (una fila del historial de sólo inserción; `current` = vigente). */
export interface DevicePlant {
  id: number
  device_id: string
  simulated: boolean
  /** Versión por dispositivo: 1, 2, 3… sin huecos. */
  version: number
  /** Id estable de la especie en el catálogo curado; `null` en un perfil manual. */
  species_id: string | null
  species_name: string | null
  group: string | null
  identification_state: IdentificationState
  /** `curado_proyecto` (especie del catálogo) o `manual_usuario` (perfil manual). */
  source: string
  custom_name: string | null
  notes: string | null
  catalog_version: string | null
  valid_from: string
  valid_to: string | null
  current: boolean
  assigned_by: string
}

export interface PlantAssignInput {
  species_id: string | null
  identification_state: IdentificationState
  custom_name?: string | null
  notes?: string | null
  /** Versión del catálogo curado vista por quien asigna (sólo la usa la RPC de Supabase; el backend local la conoce). */
  catalog_version?: string | null
}

/** Clave de deduplicación de telemetría en el cliente. */
export const telemetryKey = (t: Pick<Telemetry, 'sesion_arranque' | 'secuencia'>): string =>
  `${t.sesion_arranque}:${t.secuencia}`
