/** Adaptador puro del laboratorio virtual → gemelo digital.
 *
 *  Convierte una muestra del motor del laboratorio (`LabSample`) en el mismo `TwinModel` que consume el gemelo (SVG y 3D),
 *  reutilizando `buildTwinModel`. El origen es SIEMPRE simulado: el modelo sale con `simulated: true` para que el visor
 *  muestre el rótulo «SIMULADO» de forma permanente.
 *
 *  Cableado en `LabPage` (no se edita aquí):
 *    const model = useMemo(() => labFrameToTwinModel(run.samples[Math.min(t, run.samples.length - 1)]!), [run, t])
 *    <DigitalTwin3D model={model} selected={sel} onSelect={setSel} simulatedLabel="SIMULADO · LABORATORIO" />
 */
import type { LabSample } from '@/lib/lab/engine'
import type { DeviceStatus, Quality, Telemetry } from '@/types/api'
import { buildTwinModel, type TwinModel } from './twinModel'

export const LAB_DEVICE_ID = 'LAB_VIRTUAL'
const q = (v: number | null): Quality => (v === null ? 'INVALIDA' : 'OK')

/** Estado equivalente al que reportaría un dispositivo simulado en línea con esa muestra. */
export function labFrameToStatus(s: LabSample): DeviceStatus {
  const tel: Telemetry = {
    schema_version: 1, sesion_arranque: 'laboratorio', secuencia: s.t, device_id: LAB_DEVICE_ID,
    recorded_at: null, reference_at: new Date(0).toISOString(), timestamp_source: 'RECEPCION', received_at: new Date(0).toISOString(), processed_at: new Date(0).toISOString(),
    humedad_suelo: s.soil, adc_suelo: null, adc_suelo_crudo: null, distancia_tanque_cm: s.dist, iluminacion_pct: s.light, adc_luz: null, adc_luz_crudo: null,
    // el laboratorio no modela el DHT11: se declara como sin lectura, no como 0
    temperatura_ambiente: null, humedad_ambiente: null,
    bomba: s.pump, iluminacion: s.lamp, buzzer: s.buzzer, indicador: s.led, emergencia: s.led === 'ROJO' && s.buzzer, bloqueo_tiempo: s.lockout,
    modo_bomba: s.pumpMode, modo_iluminacion: s.lightMode, config_version: null,
    calidad: { suelo: q(s.soil), distancia: q(s.dist), luz: q(s.light), temperatura: 'SIN_DATO', humedad_aire: 'SIN_DATO' },
    source: 'simulator', simulated: true,
  }
  return {
    device_id: LAB_DEVICE_ID, name: 'Laboratorio virtual', adapter: 'simulator', simulated: true, connection: 'ONLINE', connection_reason: null,
    last_seen_at: null, last_measurement_at: null, last_reference_at: null, last_timestamp_source: null, telemetry: tel,
    lockouts: s.lockout ? ['reposo'] : [], scenario: null, sensor_status: tel.calidad, stale: false,
  }
}

export function labFrameToTwinModel(sample: LabSample): TwinModel {
  const model = buildTwinModel(labFrameToStatus(sample), [])
  // «Última actualización» no aplica: es tiempo simulado, no una fecha de medición
  return { ...model, simulated: true, lastUpdate: null }
}
