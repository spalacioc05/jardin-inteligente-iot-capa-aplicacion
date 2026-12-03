import type { Command, ConfigState, DeviceStatus, DeviceSummary, GardenEvent, Telemetry } from '@/types/api'

let seq = 0
export function telemetry(over: Partial<Telemetry> = {}): Telemetry {
  seq += 1
  return {
    schema_version: 1, sesion_arranque: 'boot_a1', secuencia: seq, device_id: 'SIM_Jardin_Nodo1',
    recorded_at: '2026-12-02T10:00:00Z', reference_at: '2026-12-02T10:00:00Z', timestamp_source: 'DISPOSITIVO_UTC', received_at: '2026-12-02T10:00:00Z', processed_at: '2026-12-02T10:00:01Z',
    humedad_suelo: 62.5, adc_suelo: 3000, adc_suelo_crudo: 3010, distancia_tanque_cm: 3.1,
    iluminacion_pct: 42, adc_luz: 1700, adc_luz_crudo: 1710, temperatura_ambiente: 24.2, humedad_ambiente: 61,
    bomba: false, iluminacion: false, buzzer: false, indicador: 'VERDE', emergencia: false, bloqueo_tiempo: false,
    modo_bomba: 'AUTO', modo_iluminacion: 'AUTO', config_version: 1,
    calidad: { suelo: 'OK', distancia: 'OK', luz: 'OK', temperatura: 'OK', humedad_aire: 'OK' },
    source: 'simulator', simulated: true, ...over,
  }
}

export function device(over: Partial<DeviceSummary> = {}): DeviceSummary {
  return {
    id: 'SIM_Jardin_Nodo1', name: 'Nodo simulado', adapter: 'simulator', simulated: true, description: null,
    connection: 'ONLINE', last_seen_at: '2026-12-02T10:00:00Z', configured: true, ...over,
  }
}

export function status(over: Partial<DeviceStatus> = {}, t: Telemetry | null = telemetry()): DeviceStatus {
  const d = device()
  return {
    device_id: d.id, name: d.name, adapter: d.adapter, simulated: d.simulated, connection: 'ONLINE', connection_reason: null,
    last_seen_at: '2026-12-02T10:00:00Z', last_measurement_at: '2026-12-02T10:00:00Z', telemetry: t, lockouts: [],
    scenario: 'normal', sensor_status: t?.calidad ?? {}, stale: false, ...over,
  }
}

export function config(over: Partial<ConfigState> = {}): ConfigState {
  return {
    device_id: 'SIM_Jardin_Nodo1',
    desired: { umbral_humedad_suelo_pct: 50, umbral_iluminacion_pct: 3, duracion_manual_s: 10, intervalo_telemetria_s: 5 },
    desired_version: 2, desired_updated_at: '2026-12-02T09:00:00Z', desired_updated_by: 'admin',
    applied: { umbral_humedad_suelo_pct: 50, umbral_iluminacion_pct: 3, duracion_manual_s: 10, intervalo_telemetria_s: 5 },
    applied_version: 2, applied_at: '2026-12-02T09:00:05Z', status: 'CONFIRMADA', reject_reason: null,
    critical_limits: [{ key: 'bomba_max_continua_s', label: 'Bomba continua', value: 30, unit: 's', description: 'x' }], ...over,
  }
}

export function event(over: Partial<GardenEvent> = {}): GardenEvent {
  return {
    id: '1', categoria: 'ALERTA', event_uid: null, device_id: 'SIM_Jardin_Nodo1', type: 'TANK_EMERGENCY', severity: 'critical',
    message: 'Emergencia del tanque', details: {}, occurred_at: '2026-12-02T10:00:00Z', received_at: '2026-12-02T10:00:00Z',
    simulated: true, source: 'simulator', ...over,
  }
}

export function command(over: Partial<Command> = {}): Command {
  return {
    id: '3f0a1b2c-0000-4000-8000-000000000001', device_id: 'SIM_Jardin_Nodo1', comando: 'RIEGO_MANUAL', estado_solicitado: 'ON',
    duracion_s: 10, state: 'CONFIRMADO', reason: null, reason_text: null, requested_by: 'admin', origin: 'local', simulated: true,
    created_at: '2026-12-02T10:00:00Z', sent_at: null, expires_at: '2026-12-02T10:00:20Z', resolved_at: null,
    device_bomba: true, device_iluminacion: null, ...over,
  }
}
