/** Mapeo de las vistas de `api_schema` (vocabulario del diccionario de datos) a los DTO de la interfaz.
 *  Aislado del cliente Supabase para poder probarlo sin red. */
import type {
  AdapterKind, Command, ConfigState, ConfigValues, Connection, DeviceStatus, DeviceSummary, EventCategory,
  DevicePlant, EventType, GardenEvent, IdentificationState, InventoryItem, MaintenanceEntry, QualityError, QualityErrorType, Quality, SensorKey, Severity, Telemetry,
} from '@/types/api'
import { reasonLabel } from '@/lib/format'

export type Row = Record<string, unknown>

export const CRITICAL_LIMITS: ConfigState['critical_limits'] = [
  { key: 'distancia_corte_bomba_cm', label: 'Distancia de corte de bomba', value: 4, unit: 'cm', description: 'Con distancia ≥ 4 cm la bomba permanece apagada.' },
  { key: 'distancia_emergencia_cm', label: 'Distancia de emergencia del tanque', value: 5, unit: 'cm', description: 'Con distancia > 5 cm (o fallo del ultrasónico) se activa LED rojo y buzzer.' },
  { key: 'bomba_max_continua_s', label: 'Tiempo máximo de bomba continua', value: 30, unit: 's', description: 'La bomba se detiene tras 30 s de activación continua.' },
  { key: 'bomba_reposo_min_s', label: 'Reposo mínimo de la bomba', value: 5, unit: 's', description: 'Tras cada parada la bomba no puede reactivarse durante 5 s.' },
  { key: 'suelo_adc_seco', label: 'Calibración provisional: suelo seco', value: 4095, unit: 'ADC', description: 'Calibración provisional, pendiente de validar con el montaje físico.' },
  { key: 'suelo_adc_mojado', label: 'Calibración provisional: suelo mojado', value: 2100, unit: 'ADC', description: 'Calibración provisional, pendiente de validar con el montaje físico.' },
]

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))
const bool = (v: unknown): boolean => v === true

const SENSOR_COLS: Record<SensorKey, string> = {
  suelo: 'cod_calidad_suelo', distancia: 'cod_calidad_distancia', luz: 'cod_calidad_luz',
  temperatura: 'cod_calidad_temperatura', humedad_aire: 'cod_calidad_humedad_aire',
}

/** Fila de `view_api_telemetria` (o columnas equivalentes de `view_api_estado_actual`). Devuelve null si no hay medición. */
export function toTelemetry(r: Row | null): Telemetry | null {
  if (!r || r.cod_sesion_arranque == null || r.num_secuencia == null) return null
  if ([r.es_bomba_activa, r.es_iluminacion_activa, r.es_buzzer_activo, r.es_bloqueo_tiempo]
    .some((value) => typeof value !== 'boolean')) return null
  if ([r.es_bomba_activa, r.es_iluminacion_activa, r.es_buzzer_activo, r.es_bloqueo_tiempo].some((value) => typeof value !== 'boolean')) return null
  const calidad: Telemetry['calidad'] = {}
  for (const [sensor, col] of Object.entries(SENSOR_COLS)) {
    const q = str(r[col])
    if (q) calidad[sensor as SensorKey] = q as Quality
  }
  return {
    schema_version: num(r.num_version_esquema) ?? 1,
    sesion_arranque: String(r.cod_sesion_arranque),
    secuencia: Number(r.num_secuencia),
    device_id: String(r.cod_dispositivo),
    recorded_at: str(r.fecha_medicion), // null si el dispositivo no tiene reloj UTC fiable
    reference_at: String(r.fecha_referencia ?? r.fecha_recepcion),
    timestamp_source: (str(r.cod_origen_fecha_medicion) as Telemetry['timestamp_source']) ?? 'RECEPCION',
    received_at: String(r.fecha_recepcion),
    processed_at: String(r.fecha_procesamiento ?? r.fecha_recepcion),
    // NULL = lectura inválida o ausente: se conserva null (N/D), jamás 0
    humedad_suelo: num(r.humedad_suelo), adc_suelo: num(r.adc_suelo), adc_suelo_crudo: num(r.adc_suelo_crudo),
    distancia_tanque_cm: num(r.distancia_tanque_cm), iluminacion_pct: num(r.iluminacion_pct),
    adc_luz: num(r.adc_luz), adc_luz_crudo: num(r.adc_luz_crudo),
    temperatura_ambiente: num(r.temperatura_ambiente), humedad_ambiente: num(r.humedad_ambiente),
    bomba: bool(r.es_bomba_activa), iluminacion: bool(r.es_iluminacion_activa), buzzer: bool(r.es_buzzer_activo),
    indicador: (str(r.cod_indicador_tanque) as Telemetry['indicador']) ?? null,
    emergencia: typeof r.es_emergencia === 'boolean' ? r.es_emergencia : null,
    bloqueo_tiempo: bool(r.es_bloqueo_tiempo),
    modo_bomba: (str(r.cod_modo_bomba) as Telemetry['modo_bomba']) ?? null,
    modo_iluminacion: (str(r.cod_modo_iluminacion) as Telemetry['modo_iluminacion']) ?? null,
    config_version: num(r.num_version_configuracion),
    calidad,
    source: (str(r.cod_tipo_adaptador) as AdapterKind) ?? 'none',
    simulated: bool(r.es_simulado),
  }
}

export function toDevice(r: Row, estado: Row | undefined, now = Date.now()): DeviceSummary {
  const seen = str(estado?.fecha_ultimo_mensaje)
  const stale = seen ? now - new Date(seen).getTime() > 45_000 : true
  const conn = (str(estado?.cod_estado_conexion) as Connection | null) ?? 'UNKNOWN'
  const role = r.cod_rol === 'admin' || r.cod_rol === 'operator' || r.cod_rol === 'viewer' ? r.cod_rol : undefined
  return {
    role,
    id: String(r.cod_dispositivo), name: String(r.desc_nombre), adapter: (str(r.cod_tipo_adaptador) as AdapterKind) ?? 'none',
    simulated: bool(r.es_simulado), description: str(r.desc_dispositivo),
    // un dispositivo sin mensajes recientes no se muestra en línea aunque el último estado fuera ONLINE
    connection: stale && conn === 'ONLINE' ? 'OFFLINE' : conn,
    last_seen_at: seen, configured: (str(r.cod_tipo_adaptador) ?? 'none') !== 'none',
  }
}

export function toStatus(key: string, dev: DeviceSummary | undefined, r: Row | null, now = Date.now()): DeviceStatus {
  const t = toTelemetry(r)
  const seen = str(r?.fecha_ultimo_mensaje)
  const stale = seen ? now - new Date(seen).getTime() > 45_000 : false
  const conn = (str(r?.cod_estado_conexion) as Connection | null) ?? 'UNKNOWN'
  return {
    device_id: key, name: dev?.name ?? key, adapter: dev?.adapter ?? 'none', simulated: dev?.simulated ?? Boolean(t?.simulated),
    connection: stale && conn === 'ONLINE' ? 'OFFLINE' : conn,
    connection_reason: stale ? 'sin mensajes recientes en la nube' : str(r?.desc_motivo_conexion),
    last_seen_at: seen, last_measurement_at: str(r?.fecha_medicion),
    last_reference_at: str(r?.fecha_referencia), last_timestamp_source: str(r?.cod_origen_fecha_medicion) as DeviceStatus['last_timestamp_source'],
    telemetry: t, lockouts: [], scenario: null, sensor_status: t?.calidad ?? {}, stale,
  }
}

export function toCommand(r: Row): Command {
  const reason = str(r.cod_motivo_comando)
  const tipo = String(r.cod_tipo_comando) as Command['comando']
  const solicitado = typeof r.es_activar === 'boolean' ? (r.es_activar ? 'ON' : 'OFF') : (str(r.cod_modo_operacion) ?? '')
  return {
    id: String(r.id_comando), device_id: String(r.cod_dispositivo), comando: tipo, estado_solicitado: solicitado,
    duracion_s: num(r.duracion_s), state: String(r.cod_estado_comando) as Command['state'],
    reason, reason_text: reason ? reasonLabel(reason) : null,
    requested_by: str(r.desc_solicitante), origin: (str(r.cod_origen_comando) as Command['origin']) ?? 'cloud',
    simulated: bool(r.es_simulado), created_at: String(r.fecha_creacion), sent_at: str(r.fecha_envio),
    expires_at: String(r.fecha_expiracion), resolved_at: str(r.fecha_resolucion),
    device_bomba: typeof r.es_bomba_activa === 'boolean' ? r.es_bomba_activa : null,
    device_iluminacion: typeof r.es_iluminacion_activa === 'boolean' ? r.es_iluminacion_activa : null,
  }
}

export function toEvent(r: Row): GardenEvent {
  return {
    id: String(r.id_evento), categoria: String(r.cod_categoria_evento) as EventCategory,
    event_uid: str(r.cod_dedup), device_id: String(r.cod_dispositivo), type: String(r.cod_tipo_evento) as EventType,
    severity: (str(r.cod_severidad) as Severity) ?? 'info', message: String(r.desc_mensaje),
    details: (r.detalle as Record<string, unknown> | null) ?? {}, occurred_at: String(r.fecha_evento),
    received_at: String(r.fecha_recepcion), simulated: bool(r.es_simulado),
    source: (str(r.cod_tipo_adaptador) as AdapterKind) ?? 'none',
  }
}

export function toInventoryItem(r: Row): InventoryItem {
  return {
    clase: r.cod_clase === 'actuador' ? 'actuador' : 'sensor', componente: String(r.cod_componente), tipo: String(r.cod_tipo),
    unidad: (r.cod_unidad_medida as string | null) ?? null, simbolo: (r.desc_simbolo as string | null) ?? null,
    modelo: (r.desc_modelo as string | null) ?? null, activo: r.es_activo !== false,
    gpio: typeof r.num_gpio === 'number' ? r.num_gpio : null, modo_gpio: (r.cod_modo_gpio as string | null) ?? null,
    funcion: (r.desc_funcion as string | null) ?? null,
  }
}

/** Fila de `view_api_mantenimiento` (o del jsonb que devuelven las RPC de alta/anulación). */
export function toMaintenance(r: Row): MaintenanceEntry {
  return {
    id: Number(r.id_mantenimiento), device_id: String(r.cod_dispositivo), simulated: r.es_simulado === true,
    type: String(r.cod_tipo_mantenimiento), type_label: String(r.desc_tipo_mantenimiento ?? r.cod_tipo_mantenimiento),
    component: str(r.cod_componente), detail: String(r.desc_detalle ?? ''),
    performed_at: String(r.fecha_realizado), registered_at: String(r.fecha_registro), registered_by: String(r.desc_registrante ?? ''),
    voided: r.es_anulado === true, voided_at: str(r.fecha_anulacion),
    voided_by: null, // la vista de la nube no expone quién anuló; sí queda en la auditoría
    void_reason: str(r.desc_motivo_anulacion),
  }
}

/** Fila de `view_api_planta_dispositivo` (o del jsonb que devuelve `fn_asignar_planta`). */
export function toDevicePlant(r: Row): DevicePlant {
  return {
    id: Number(r.id_planta_dispositivo), device_id: String(r.cod_dispositivo), simulated: r.es_simulado === true,
    version: Number(r.num_version), species_id: str(r.cod_especie_planta), species_name: str(r.desc_nombre_cientifico),
    group: str(r.cod_grupo_planta), identification_state: String(r.cod_estado_identificacion) as IdentificationState,
    source: String(r.cod_fuente_datos_botanicos ?? ''), custom_name: str(r.desc_nombre_personalizado), notes: str(r.desc_notas),
    catalog_version: str(r.desc_version_catalogo), valid_from: String(r.fecha_vigencia_desde), valid_to: str(r.fecha_vigencia_hasta),
    current: r.es_vigente === true, assigned_by: String(r.desc_asignador ?? ''),
  }
}

export function toQualityError(r: Row): QualityError {
  return {
    id: String(r.id_error_calidad), tipo: String(r.cod_tipo_error_calidad) as QualityErrorType,
    sensor: str(r.cod_tipo_sensor), detalle: String(r.desc_detalle ?? ''),
    valor_original: num(r.valor_original), detected_at: String(r.fecha_deteccion),
  }
}

/** `view_api_configuracion`: deseada/aplicada como objetos JSON de versiones inmutables. */
export function toConfig(key: string, r: Row | null): ConfigState {
  const base = { device_id: key, critical_limits: CRITICAL_LIMITS }
  if (!r) {
    return {
      ...base,
      desired: { umbral_humedad_suelo_pct: 50, umbral_iluminacion_pct: 3, duracion_manual_s: 10, intervalo_telemetria_s: 5 },
      desired_version: 0, desired_updated_at: null, desired_updated_by: null,
      applied: null, applied_version: null, applied_at: null, status: 'SIN_CONFIRMAR', reject_reason: null,
    }
  }
  return {
    ...base,
    desired: r.valores_deseados as ConfigValues,
    desired_version: Number(r.num_version_deseada),
    desired_updated_at: str(r.fecha_version_deseada),
    desired_updated_by: str(r.desc_actor_deseado),
    applied: (r.valores_aplicados as ConfigValues | null) ?? null,
    applied_version: num(r.num_version_aplicada),
    applied_at: str(r.fecha_aplicacion),
    status: (str(r.cod_estado_configuracion) as ConfigState['status']) ?? 'SIN_CONFIRMAR',
    reject_reason: str(r.desc_motivo_rechazo),
  }
}
