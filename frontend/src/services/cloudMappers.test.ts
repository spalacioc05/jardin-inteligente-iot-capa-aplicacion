import { describe, expect, it } from 'vitest'
import { telemetryKey, timestampPrefix } from '@/types/api'
import { pickBucket } from './cloudService'
import { toCommand, toDevice, toEvent, toMaintenance, toQualityError, toStatus, toTelemetry } from './cloudMappers'

describe('pickBucket', () => {
  const h = 3600_000
  it('elige el intervalo mínimo que respeta el máximo de puntos', () => {
    expect(pickBucket(0, 1 * h, 300)).toBe(30) // 3600 s / 300 = 12 s → 30 s
    expect(pickBucket(0, 24 * h, 300)).toBe(300)
    expect(pickBucket(0, 30 * 24 * h, 300)).toBe(14400)
  })
  it('rangos enormes se acotan a un día', () => expect(pickBucket(0, 5000 * 24 * h, 10)).toBe(86400))
})

const row = {
  cod_dispositivo: 'ESP32_Jardin_Nodo1', cod_sesion_arranque: 'boot_7f3a', num_secuencia: 12,
  fecha_medicion: '2026-12-02T10:00:00Z', fecha_recepcion: '2026-12-02T10:00:01Z', fecha_procesamiento: '2026-12-02T10:00:02Z',
  humedad_suelo: 41.5, distancia_tanque_cm: null, iluminacion_pct: 0, es_bomba_activa: true, es_iluminacion_activa: false,
  es_buzzer_activo: false, es_bloqueo_tiempo: false, es_emergencia: null, cod_indicador_tanque: 'ROJO',
  cod_calidad_suelo: 'OK', cod_calidad_distancia: 'INVALIDA', cod_tipo_adaptador: 'mqtt', es_simulado: false,
}

describe('toTelemetry', () => {
  it('conserva null (N/D) en lecturas inválidas y 0 legítimo', () => {
    const t = toTelemetry(row)!
    expect(t.distancia_tanque_cm).toBeNull()
    expect(t.iluminacion_pct).toBe(0)
    expect(t.calidad.distancia).toBe('INVALIDA')
    expect(t.emergencia).toBeNull()
    expect(t.simulated).toBe(false)
  })
  it('clave de deduplicación = sesión + secuencia; distingue reinicios', () => {
    const a = toTelemetry(row)!
    const b = toTelemetry({ ...row, cod_sesion_arranque: 'boot_9c21' })!
    expect(telemetryKey(a)).toBe('boot_7f3a:12')
    expect(telemetryKey(a)).not.toBe(telemetryKey(b))
  })
  it('sin medición devuelve null', () => expect(toTelemetry({ ...row, cod_sesion_arranque: null })).toBeNull())
})

describe('otros mapeos', () => {
  it('dispositivo sin mensajes recientes no se muestra en línea', () => {
    const d = toDevice(
      { cod_dispositivo: 'X', desc_nombre: 'X', cod_tipo_adaptador: 'mqtt', es_simulado: false },
      { cod_estado_conexion: 'ONLINE', fecha_ultimo_mensaje: '2026-12-02T10:00:00Z' },
      new Date('2026-12-02T10:05:00Z').getTime(),
    )
    expect(d.connection).toBe('OFFLINE')
  })
  it('comando: ON/OFF y modos', () => {
    const base = { id_comando: 'u', cod_dispositivo: 'X', cod_estado_comando: 'ENVIADO', cod_origen_comando: 'cloud', es_simulado: false, fecha_creacion: 'a', fecha_expiracion: 'b' }
    expect(toCommand({ ...base, cod_tipo_comando: 'RIEGO_MANUAL', es_activar: true, duracion_s: 10 }).estado_solicitado).toBe('ON')
    expect(toCommand({ ...base, cod_tipo_comando: 'MODO_BOMBA', es_activar: null, cod_modo_operacion: 'MANUAL' }).estado_solicitado).toBe('MANUAL')
  })
  it('evento y error de calidad', () => {
    expect(toEvent({ id_evento: 7, cod_categoria_evento: 'ALERTA', cod_dispositivo: 'X', cod_tipo_evento: 'TANK_EMERGENCY', cod_severidad: 'critical', desc_mensaje: 'm', fecha_evento: 'a', fecha_recepcion: 'b' }).categoria).toBe('ALERTA')
    const q = toQualityError({ id_error_calidad: 3, cod_tipo_error_calidad: 'FUERA_DE_RANGO', cod_tipo_sensor: 'distancia', desc_detalle: 'd', valor_original: 9999, fecha_deteccion: 'x' })
    expect(q.valor_original).toBe(9999)
  })
})

describe('origen de la fecha de medición', () => {
  it('con hora UTC del dispositivo la medición se conserva y se rotula «Medido»', () => {
    const t = toTelemetry({ ...row, fecha_referencia: row.fecha_medicion, cod_origen_fecha_medicion: 'DISPOSITIVO_UTC' })!
    expect(t.recorded_at).toBe('2026-12-02T10:00:00Z')
    expect(t.timestamp_source).toBe('DISPOSITIVO_UTC')
    expect(timestampPrefix(t.timestamp_source)).toBe('Medido')
  })
  it('sin reloj UTC no se hace pasar la recepción por medición (recorded_at = null)', () => {
    const t = toTelemetry({
      ...row, fecha_medicion: null, fecha_referencia: row.fecha_recepcion, cod_origen_fecha_medicion: 'RECEPCION',
    })!
    expect(t.recorded_at).toBeNull() // antes: String(null) = 'null'
    expect(t.reference_at).toBe('2026-12-02T10:00:01Z')
    expect(timestampPrefix(t.timestamp_source)).toBe('Recibido')
  })
  it('reloj no confiable también se rotula «Recibido»', () => {
    const t = toTelemetry({ ...row, fecha_medicion: null, fecha_referencia: row.fecha_recepcion, cod_origen_fecha_medicion: 'RELOJ_NO_CONFIABLE' })!
    expect(t.timestamp_source).toBe('RELOJ_NO_CONFIABLE')
    expect(timestampPrefix(t.timestamp_source)).toBe('Recibido')
  })
  it('el estado no inventa una última medición', () => {
    const st = toStatus('ESP32_Jardin_Nodo1', undefined, {
      ...row, fecha_medicion: null, fecha_referencia: row.fecha_recepcion, cod_origen_fecha_medicion: 'RECEPCION',
      cod_estado_conexion: 'ONLINE', fecha_ultimo_mensaje: row.fecha_recepcion,
    })
    expect(st.last_measurement_at).toBeNull()
    expect(st.last_reference_at).toBe('2026-12-02T10:00:01Z')
    expect(st.last_timestamp_source).toBe('RECEPCION')
  })
})

describe('toMaintenance', () => {
  it('mapea la vista de la bitácora y deja claro quién anuló sólo si se conoce', () => {
    const m = toMaintenance({
      id_mantenimiento: 7, cod_dispositivo: 'esp32-1', es_simulado: false, cod_tipo_mantenimiento: 'CALIBRACION', desc_tipo_mantenimiento: 'Calibración de un sensor',
      cod_componente: 'suelo', desc_detalle: 'Calibrado', fecha_realizado: '2026-12-03T15:00:00+00:00', fecha_registro: '2026-12-03T15:01:00+00:00',
      desc_registrante: 'ana@example.org', es_anulado: true, fecha_anulacion: '2026-12-03T16:00:00+00:00', desc_motivo_anulacion: 'Error',
    })
    expect(m).toMatchObject({ id: 7, device_id: 'esp32-1', simulated: false, type: 'CALIBRACION', component: 'suelo', voided: true, void_reason: 'Error', voided_by: null })
  })
  it('tolera campos opcionales ausentes', () => {
    const m = toMaintenance({ id_mantenimiento: '9', cod_dispositivo: 'x', cod_tipo_mantenimiento: 'OTRO', fecha_realizado: 'a', fecha_registro: 'b' })
    expect(m).toMatchObject({ id: 9, component: null, detail: '', voided: false, void_reason: null, type_label: 'OTRO' })
  })
})
