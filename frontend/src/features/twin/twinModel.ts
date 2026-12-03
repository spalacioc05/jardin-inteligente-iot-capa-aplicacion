/** Modelo del gemelo digital: traduce el estado REPORTADO por el dispositivo a un estado por componente.
 *
 *  Reglas:
 *   · Sin telemetría, con datos desactualizados o dispositivo desconectado el estado es `desconocido`
 *     (nunca «apagado»): no se sabe qué hace el hardware.
 *   · Los actuadores muestran lo que el dispositivo REPORTA, no lo que se solicitó.
 *   · El tanque no tiene porcentaje de llenado: sólo la distancia medida y una zona cualitativa.
 *   · El GPIO sólo se muestra si está declarado en el inventario.
 */
import { classifyDistance, type DistanceStatus } from '@/lib/rules'
import type { DeviceStatus, InventoryItem, Mode, Quality, SensorKey } from '@/types/api'

export type TwinComponentId =
  | 'planta' | 'sustrato' | 'tanque' | 'ultrasonico' | 'bomba' | 'manguera' | 'dht11' | 'ldr'
  | 'iluminacion' | 'leds' | 'buzzer' | 'esp32' | 'caja'
  | 'rele' | 'base' | 'bandeja' | 'columna'

export type TwinState = 'activo' | 'inactivo' | 'desconocido'

export interface TwinInfo {
  id: TwinComponentId
  name: string
  role: string
  state: TwinState
  /** Texto del estado/valor listo para mostrar. */
  summary: string
  value: string | null
  quality: Quality | 'SIN_DATO' | null
  gpio: string
  /** Nota contextual o de diagnóstico. */
  note: string
  /** Si el componente es sólo contexto físico sin telemetría propia. */
  passive: boolean
}

/** Lecturas numéricas REPORTADAS (para indicadores visuales relativos). Todas `null` si no hay telemetría vigente. */
export interface TwinReadings {
  soilPct: number | null
  distanceCm: number | null
  tempC: number | null
  airHumPct: number | null
  lightPct: number | null
  emergency: boolean
  pumpMode: Mode | null
  lightMode: Mode | null
}

export interface TwinModel {
  /** `true` si hay telemetría vigente: de lo contrario todo es «desconocido». */
  live: boolean
  /** El dispositivo (o el laboratorio) es SIMULADO: no representa hardware real. */
  simulated: boolean
  readings: TwinReadings
  reason: string | null
  tank: { distanceCm: number | null; zone: DistanceStatus }
  led: 'VERDE' | 'AMARILLO' | 'ROJO' | null
  pumpOn: boolean
  lightOn: boolean
  buzzerOn: boolean
  online: boolean
  lastUpdate: string | null
  components: Record<TwinComponentId, TwinInfo>
}

const ZONE_TEXT: Record<DistanceStatus, string> = {
  SEGURO: 'Zona segura (2 a menos de 4 cm)', ADVERTENCIA: 'Zona intermedia (4–5 cm): bomba bloqueada',
  EMERGENCIA: 'Emergencia (más de 5 cm): bomba apagada y buzzer', INVALIDA: 'Sin lectura válida: tratada como emergencia',
}

const fmt = (v: number, d = 1) => v.toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d })

export function buildTwinModel(status: DeviceStatus | undefined, inventory: InventoryItem[] | undefined): TwinModel {
  const t = status?.telemetry ?? null
  let reason: string | null = null
  if (!status) reason = 'Sin información del dispositivo'
  else if (!t) reason = 'Aún no se ha recibido telemetría'
  else if (status.connection === 'OFFLINE') reason = 'Dispositivo desconectado'
  else if (status.connection === 'UNKNOWN') reason = 'Conexión desconocida'
  else if (status.stale) reason = 'Datos desactualizados'
  const live = reason === null && t !== null

  const gpioOf = (cls: InventoryItem['clase'], comp: string): string => {
    const g = inventory?.find((i) => i.clase === cls && i.componente === comp)?.gpio
    return g == null ? 'Sin asignar' : `GPIO ${g}`
  }
  const q = (k: SensorKey): Quality | 'SIN_DATO' | null => (live ? (status?.sensor_status[k] ?? t?.calidad[k] ?? 'SIN_DATO') : null)
  const on = (v: boolean | undefined): TwinState => (!live ? 'desconocido' : v ? 'activo' : 'inactivo')
  const val = (v: number | null | undefined, unit: string, d = 1): string | null => (!live ? null : v == null ? 'Sin lectura válida' : `${fmt(v, d)} ${unit}`)

  const zone = classifyDistance(t?.distancia_tanque_cm)
  const pumpOn = live && !!t?.bomba
  const lightOn = live && !!t?.iluminacion
  const buzzerOn = live && !!t?.buzzer
  const led = live ? (t?.indicador ?? null) : null
  const unknownTxt = reason ?? 'Desconocido'

  const mk = (i: Omit<TwinInfo, 'summary' | 'quality' | 'value' | 'gpio' | 'passive'> & Partial<TwinInfo>): TwinInfo => ({
    summary: '', quality: null, value: null, gpio: 'No aplica', passive: false, ...i,
  })
  const stateText = (s: TwinState, a: string, b: string) => (s === 'desconocido' ? `Desconocido · ${unknownTxt}` : s === 'activo' ? a : b)

  const bombaState = on(t?.bomba)
  const luzState = on(t?.iluminacion)
  const buzState = on(t?.buzzer)
  const components = {
    planta: mk({ id: 'planta', name: 'Planta (representación conceptual)', role: 'Representa conceptualmente una matera con una planta sobre la bandeja. No es la especie real ni se evalúa su salud biológica.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
      note: 'La humedad del suelo es un indicador relativo del sensor, no una evaluación de la planta.' }),
    sustrato: mk({ id: 'sustrato', name: 'Sensor de humedad del suelo (resistivo)', role: 'Mide la humedad relativa del sustrato a partir de un ADC de 12 bits.', state: live ? 'activo' : 'desconocido',
      summary: live ? `Humedad relativa: ${val(t?.humedad_suelo, '%') ?? ''}` : `Desconocido · ${unknownTxt}`, value: val(t?.humedad_suelo, '%'), quality: q('suelo'), gpio: gpioOf('sensor', 'suelo'),
      note: 'Porcentaje relativo calibrado desde el ADC; no es humedad volumétrica certificada.' }),
    tanque: mk({ id: 'tanque', name: 'Tanque de agua', role: 'Caja impresa con tapa que almacena el agua de riego; el HC-SR04 va sobre su tapa. Se representa por zonas cualitativas, sin porcentaje de llenado.', state: live ? (zone === 'SEGURO' ? 'activo' : 'inactivo') : 'desconocido',
      summary: live ? ZONE_TEXT[zone] : `Desconocido · ${unknownTxt}`, value: val(t?.distancia_tanque_cm, 'cm'), quality: q('distancia'), passive: true,
      note: 'No hay calibración geométrica del tanque: la distancia del sensor al agua no equivale a un volumen ni a un porcentaje.' }),
    ultrasonico: mk({ id: 'ultrasonico', name: 'Sensor ultrasónico HC-SR04', role: 'Mide la distancia del sensor a la superficie del agua.', state: live ? (zone === 'INVALIDA' ? 'inactivo' : 'activo') : 'desconocido',
      summary: live ? (t?.distancia_tanque_cm == null ? 'Sin lectura válida' : `Distancia: ${val(t.distancia_tanque_cm, 'cm')}`) : `Desconocido · ${unknownTxt}`, value: val(t?.distancia_tanque_cm, 'cm'), quality: q('distancia'), gpio: gpioOf('sensor', 'distancia'),
      note: 'Válido de 2 a 400 cm. Menos de 4 cm: seguro · 4–5 cm: bomba bloqueada · más de 5 cm o inválido: emergencia.' }),
    bomba: mk({ id: 'bomba', name: 'Bomba sumergible 12 V', role: 'Impulsa el agua desde el tanque (va dentro de él, por eso no se ve en el montaje) hacia la planta. Caudal nominal 240 L/h (dato del fabricante, no medido).', state: bombaState,
      summary: stateText(bombaState, 'Encendida (reportada)', 'Apagada (reportada)'), gpio: gpioOf('actuador', 'bomba'),
      note: 'El firmware aplica siempre sus protecciones: máx. 30 s continuos, reposo de 5 s y bloqueo por nivel de tanque.' }),
    manguera: mk({ id: 'manguera', name: 'Manguera de riego', role: 'Conduce el agua desde la tapa del tanque, por el brazo de la columna, hasta la matera.', state: bombaState,
      summary: stateText(bombaState, 'Flujo representado: la bomba reporta estar encendida', 'Sin flujo representado'), passive: true,
      note: 'La animación indica funcionamiento reportado de la bomba; no es una medición de caudal.' }),
    dht11: mk({ id: 'dht11', name: 'Sensor DHT11', role: 'Temperatura y humedad del aire ambiente (resolución limitada).', state: live ? 'activo' : 'desconocido',
      summary: live ? `${val(t?.temperatura_ambiente, '°C', 0) ?? 'N/D'} · ${val(t?.humedad_ambiente, '%', 0) ?? 'N/D'}` : `Desconocido · ${unknownTxt}`, value: live ? `${val(t?.temperatura_ambiente, '°C', 0) ?? 'N/D'} · ${val(t?.humedad_ambiente, '%', 0) ?? 'N/D'}` : null,
      quality: q('temperatura'), gpio: gpioOf('sensor', 'temperatura'), note: 'Mide el ambiente donde está montado; no representa el exterior.' }),
    ldr: mk({ id: 'ldr', name: 'Fotorresistencia (LDR)', role: 'Luminosidad relativa del ambiente.', state: live ? 'activo' : 'desconocido',
      summary: live ? `Luz relativa: ${val(t?.iluminacion_pct, '%') ?? 'N/D'}` : `Desconocido · ${unknownTxt}`, value: val(t?.iluminacion_pct, '%'), quality: q('luz'), gpio: gpioOf('sensor', 'luz'),
      note: 'Porcentaje relativo: no son lux ni radiación PAR. Es independiente de los indicadores del tanque.' }),
    iluminacion: mk({ id: 'iluminacion', name: 'Iluminación de apoyo', role: 'Ilumina la planta cuando la luz relativa es igual o inferior al umbral (modo automático).', state: luzState,
      summary: stateText(luzState, 'Encendida (reportada)', 'Apagada (reportada)'), gpio: gpioOf('actuador', 'iluminacion'),
      note: t?.modo_iluminacion ? `Modo reportado: ${t.modo_iluminacion}` : 'Modo no reportado' }),
    leds: mk({ id: 'leds', name: 'Indicadores LED (verde · amarillo · rojo)', role: 'Tres LED en la tapa de la caja de circuitos: muestran el nivel del tanque según la distancia del ultrasónico.', state: live ? 'activo' : 'desconocido',
      summary: live ? `LED ${led ?? 'no reportado'}` : `Desconocido · ${unknownTxt}`, passive: false, note: 'Verde: 2 a <4 cm · Amarillo: 4–5 cm · Rojo: >5 cm o lectura inválida. No dependen de la fotorresistencia.' }),
    buzzer: mk({ id: 'buzzer', name: 'Buzzer activo', role: 'Alarma sonora de emergencia del tanque, en la tapa de la caja de circuitos.', state: buzState,
      summary: stateText(buzState, 'Sonando (reportado)', 'Silenciado (reportado)'), gpio: gpioOf('actuador', 'buzzer'), note: 'Se activa con emergencia de tanque o lectura de distancia inválida.' }),
    esp32: mk({ id: 'esp32', name: 'ESP32 DevKit', role: 'Microcontrolador: lee sensores, aplica las protecciones y se comunica con la aplicación.', state: status?.connection === 'ONLINE' && live ? 'activo' : 'desconocido',
      summary: status ? `Conexión: ${status.connection}${status.stale ? ' · datos desactualizados' : ''}` : 'Sin información', passive: true,
      note: status?.simulated ? 'Dispositivo SIMULADO: no es el hardware real.' : 'No se reportan RSSI, batería ni otras métricas de red.' }),
    caja: mk({ id: 'caja', name: 'Caja de circuitos', role: 'Caja impresa con tapa que aloja la ESP32 y el cableado; los LED y el buzzer van en su tapa. El módulo de relés de dos canales se conecta por fuera.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
      note: 'Elemento físico de contexto. La ESP32 se dibuja «dentro» de la caja con un contorno punteado.' }),
  } as Record<TwinComponentId, TwinInfo>

  components.rele = mk({ id: 'rele', name: 'Módulo de relés (2 canales)', role: 'Módulo de dos relés que conmuta las cargas de potencia (bomba e iluminación) con las salidas de la ESP32. Va junto a la caja de circuitos, fuera de ella.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
    note: 'Elemento físico de contexto: el cableado exacto de sus canales no está confirmado en las fotografías. Los GPIO de mando son los de la bomba y la iluminación.' })
  components.base = mk({ id: 'base', name: 'Base (placa impresa en 3D)', role: 'Placa rectangular gris claro que soporta todo el montaje; bajo las dos cajas traseras va una placa negra más pequeña.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
    note: 'Pieza estructural. Proporciones conceptuales: no son dimensiones medidas.' })
  components.bandeja = mk({ id: 'bandeja', name: 'Bandeja de la matera', role: 'Bandeja abierta de paredes bajas, con un listón interior, que recibe la matera con la planta; el DHT11 se fija a su borde derecho.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
    note: 'Pieza estructural. Proporciones conceptuales: no son dimensiones medidas.' })
  components.columna = mk({ id: 'columna', name: 'Columna y brazo superior', role: 'Columna gris con la esquina superior curva que pasa a un brazo horizontal con una ranura, proyectado sobre la bandeja. Sostiene la iluminación y guía la manguera.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
    note: 'Pieza estructural. En su soporte hay una pieza con un orificio redondo y cables con cinta: ahí se sitúa, de forma aproximada, la fotorresistencia.' })

  return {
    live, simulated: status?.simulated ?? false,
    readings: {
      soilPct: live ? (t?.humedad_suelo ?? null) : null, distanceCm: live ? (t?.distancia_tanque_cm ?? null) : null,
      tempC: live ? (t?.temperatura_ambiente ?? null) : null, airHumPct: live ? (t?.humedad_ambiente ?? null) : null,
      lightPct: live ? (t?.iluminacion_pct ?? null) : null, emergency: live && !!t?.emergencia,
      pumpMode: live ? (t?.modo_bomba ?? null) : null, lightMode: live ? (t?.modo_iluminacion ?? null) : null,
    },
    reason, tank: { distanceCm: t?.distancia_tanque_cm ?? null, zone }, led, pumpOn, lightOn, buzzerOn,
    online: status?.connection === 'ONLINE' && live, lastUpdate: status?.last_reference_at ?? status?.last_measurement_at ?? null, components,
  }
}
