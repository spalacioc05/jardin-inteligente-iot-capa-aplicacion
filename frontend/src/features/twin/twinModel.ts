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

/** Procedencia de lo que muestra cada pieza. Se ve en la escena y en la ficha (color + texto, nunca sólo color):
 *  · REAL: lo reporta el dispositivo físico · SIMULADO: lo reporta un simulador (no es hardware real)
 *  · INFERIDO: se deduce de otro dato reportado (no se mide directamente)
 *  · DESCONOCIDO: no hay dato vigente o la lectura es inválida · DESCONECTADO: el dispositivo no está conectado. */
export type TwinOrigin = 'REAL' | 'SIMULADO' | 'INFERIDO' | 'DESCONOCIDO' | 'DESCONECTADO'
export const ORIGIN_ORDER: readonly TwinOrigin[] = ['REAL', 'SIMULADO', 'INFERIDO', 'DESCONOCIDO', 'DESCONECTADO'] as const
export const ORIGIN_TEXT: Record<TwinOrigin, { label: string; short: string; description: string }> = {
  REAL: { label: 'Real', short: 'REAL', description: 'Dato reportado por el dispositivo físico.' },
  SIMULADO: { label: 'Simulado', short: 'SIM', description: 'Dato de un simulador: no es el hardware real.' },
  INFERIDO: { label: 'Inferido', short: 'INF', description: 'Se deduce de otro dato reportado; no se mide directamente.' },
  DESCONOCIDO: { label: 'Desconocido', short: 'DESC.', description: 'Sin dato vigente o lectura inválida: no se sabe el estado (no es «apagado»).' },
  DESCONECTADO: { label: 'Desconectado', short: 'OFF', description: 'El dispositivo no está conectado: se muestra el último estado conocido atenuado, no uno nuevo.' },
}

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
  /** Procedencia del estado mostrado; `null` en piezas puramente físicas (sin estado). */
  origin: TwinOrigin | null
  /** La posición de la pieza en el montaje no está confirmada en las fotografías. */
  approximate: boolean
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
  /** Bloqueo por tiempo de la bomba REPORTADO (reposo obligatorio). */
  pumpLockout: boolean
  lightOn: boolean
  buzzerOn: boolean
  online: boolean
  /** Fuente de datos de sólo lectura (USB serial): el gemelo no ofrece ninguna actuación. */
  readOnly: boolean
  adapter: string | null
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
  const simulated = status?.simulated ?? false
  const disconnected = status?.connection === 'OFFLINE'

  const gpioOf = (cls: InventoryItem['clase'], comp: string): string => {
    const g = inventory?.find((i) => i.clase === cls && i.componente === comp)?.gpio
    return g == null ? 'Sin asignar' : `GPIO ${g}`
  }
  const q = (k: SensorKey): Quality | 'SIN_DATO' | null => (live ? (status?.sensor_status[k] ?? t?.calidad[k] ?? 'SIN_DATO') : null)
  const on = (v: boolean | undefined): TwinState => (!live ? 'desconocido' : v ? 'activo' : 'inactivo')
  const val = (v: number | null | undefined, unit: string, d = 1): string | null => (!live ? null : v == null ? 'Sin lectura válida' : `${fmt(v, d)} ${unit}`)
  /** Un sensor con lectura nula (inválida) se muestra desconocido, no «activo» ni «apagado». */
  const sensorState = (...vs: Array<number | null | undefined>): TwinState => (live && vs.some((v) => v != null) ? 'activo' : 'desconocido')
  /** Procedencia: sin dato vigente manda «desconectado» / «desconocido»; si no, real o simulado (o inferido si se deduce). */
  const originOf = (kind: 'reported' | 'inferred' | 'none', hasValue = true): TwinOrigin | null => {
    if (kind === 'none') return null
    if (!live) return disconnected ? 'DESCONECTADO' : 'DESCONOCIDO'
    if (!hasValue) return 'DESCONOCIDO'
    if (kind === 'inferred') return 'INFERIDO'
    return simulated ? 'SIMULADO' : 'REAL'
  }

  const zone = classifyDistance(t?.distancia_tanque_cm)
  const pumpOn = live && !!t?.bomba
  const lightOn = live && !!t?.iluminacion
  const buzzerOn = live && !!t?.buzzer
  const led = live ? (t?.indicador ?? null) : null
  const unknownTxt = reason ?? 'Desconocido'

  const mk = (i: Omit<TwinInfo, 'summary' | 'quality' | 'value' | 'gpio' | 'passive' | 'origin' | 'approximate'> & Partial<TwinInfo>): TwinInfo => ({
    summary: '', quality: null, value: null, gpio: 'No aplica', passive: false, origin: null, approximate: false, ...i,
  })
  const stateText = (s: TwinState, a: string, b: string) => (s === 'desconocido' ? `Desconocido · ${unknownTxt}` : s === 'activo' ? a : b)

  const bombaState = on(t?.bomba)
  const luzState = on(t?.iluminacion)
  const buzState = on(t?.buzzer)
  const soilState = sensorState(t?.humedad_suelo)
  const distState: TwinState = live && t?.distancia_tanque_cm != null && zone !== 'INVALIDA' ? 'activo' : 'desconocido'
  const dhtState = sensorState(t?.temperatura_ambiente, t?.humedad_ambiente)
  const ldrState = sensorState(t?.iluminacion_pct)
  const components = {
    planta: mk({ id: 'planta', name: 'Matera gris y planta (identificación tentativa)', role: 'Matera gris con estrías horizontales y una planta rastrera de tallos con hojas pequeñas, carnosas y curvadas, verdes y moradas. Identificación tentativa: Callisia (Tradescantia) navicularis, pendiente de confirmación.', state: 'desconocido', summary: 'Sin telemetría propia', passive: true,
      note: 'Representación estilizada, no una reconstrucción botánica exacta. La humedad del suelo es un indicador relativo del sensor, no una evaluación de la planta (ni de su salud ni de su crecimiento). La posición de la matera es aproximada.', approximate: true }),
    sustrato: mk({ id: 'sustrato', name: 'Sensor de humedad del suelo (resistivo)', role: 'Mide la humedad relativa del sustrato a partir de un ADC de 12 bits.', state: soilState, origin: originOf('reported', t?.humedad_suelo != null),
      summary: live ? `Humedad relativa: ${val(t?.humedad_suelo, '%') ?? ''}` : `Desconocido · ${unknownTxt}`, value: val(t?.humedad_suelo, '%'), quality: q('suelo'), gpio: gpioOf('sensor', 'suelo'),
      note: 'Porcentaje relativo calibrado desde el ADC; no es humedad volumétrica certificada.' }),
    tanque: mk({ id: 'tanque', name: 'Tanque de agua', role: 'Caja impresa con tapa que almacena el agua de riego; el HC-SR04 va sobre su tapa. Se representa por zonas cualitativas, sin porcentaje de llenado.', state: live ? (zone === 'SEGURO' ? 'activo' : 'inactivo') : 'desconocido', origin: originOf('inferred', distState === 'activo'),
      summary: live ? ZONE_TEXT[zone] : `Desconocido · ${unknownTxt}`, value: val(t?.distancia_tanque_cm, 'cm'), quality: q('distancia'), passive: true,
      note: 'No hay calibración geométrica del tanque: la distancia del sensor al agua no equivale a un volumen ni a un porcentaje. La zona se infiere de la distancia reportada.' }),
    ultrasonico: mk({ id: 'ultrasonico', name: 'Sensor ultrasónico HC-SR04', role: 'Mide la distancia del sensor a la superficie del agua.', state: distState, origin: originOf('reported', distState === 'activo'),
      summary: live ? (t?.distancia_tanque_cm == null ? 'Sin lectura válida' : `Distancia: ${val(t.distancia_tanque_cm, 'cm')}`) : `Desconocido · ${unknownTxt}`, value: val(t?.distancia_tanque_cm, 'cm'), quality: q('distancia'), gpio: gpioOf('sensor', 'distancia'),
      note: 'Válido de 2 a 400 cm. Menos de 4 cm: seguro · 4–5 cm: bomba bloqueada · más de 5 cm o inválido: emergencia. La distancia no es un porcentaje de llenado.' }),
    bomba: mk({ id: 'bomba', name: 'Bomba sumergible 12 V', role: 'Impulsa el agua desde el tanque (va dentro de él, por eso no se ve en el montaje) hacia la planta. Caudal nominal 240 L/h (dato del fabricante, no medido).', state: bombaState, origin: originOf('reported'),
      summary: stateText(bombaState, 'Encendida (reportada)', 'Apagada (reportada)'), gpio: gpioOf('actuador', 'bomba'), approximate: true,
      note: `${live && t?.bloqueo_tiempo ? 'Bloqueo por tiempo reportado: reposo obligatorio tras la última parada. ' : ''}El firmware aplica siempre sus protecciones: máx. 30 s continuos, reposo de 5 s y bloqueo por nivel de tanque. Sólo se muestra el estado ON/OFF reportado: no se mide caudal ni volumen.` }),
    manguera: mk({ id: 'manguera', name: 'Manguera de riego', role: 'Conduce el agua desde la tapa del tanque, por el brazo de la columna, hasta la matera.', state: bombaState, origin: originOf('inferred'),
      summary: stateText(bombaState, 'Trayecto resaltado: la bomba reporta estar encendida', 'Sin resaltar: la bomba reporta estar apagada'), passive: true,
      note: 'El resaltado se infiere del estado ON/OFF reportado de la bomba; no es una medición de caudal ni muestra agua en movimiento.' }),
    dht11: mk({ id: 'dht11', name: 'Sensor DHT11', role: 'Temperatura y humedad del aire ambiente (resolución limitada).', state: dhtState, origin: originOf('reported', dhtState === 'activo'),
      summary: live ? `${val(t?.temperatura_ambiente, '°C', 0) ?? 'N/D'} · ${val(t?.humedad_ambiente, '%', 0) ?? 'N/D'}` : `Desconocido · ${unknownTxt}`, value: live ? `${val(t?.temperatura_ambiente, '°C', 0) ?? 'N/D'} · ${val(t?.humedad_ambiente, '%', 0) ?? 'N/D'}` : null,
      quality: q('temperatura'), gpio: gpioOf('sensor', 'temperatura'), note: 'Mide el ambiente donde está montado; no representa el exterior.' }),
    ldr: mk({ id: 'ldr', name: 'Fotorresistencia (LDR)', role: 'Luminosidad relativa del ambiente.', state: ldrState, origin: originOf('reported', ldrState === 'activo'), approximate: true,
      summary: live ? `Luz relativa: ${val(t?.iluminacion_pct, '%') ?? 'N/D'}` : `Desconocido · ${unknownTxt}`, value: val(t?.iluminacion_pct, '%'), quality: q('luz'), gpio: gpioOf('sensor', 'luz'),
      note: 'Porcentaje relativo: no son lux ni radiación PAR. Es independiente de los indicadores del tanque. Posición aproximada.' }),
    iluminacion: mk({ id: 'iluminacion', name: 'Iluminación de apoyo', role: 'Ilumina la planta cuando la luz relativa es igual o inferior al umbral (modo automático).', state: luzState, origin: originOf('reported'), approximate: true,
      summary: stateText(luzState, 'Encendida (reportada)', 'Apagada (reportada)'), gpio: gpioOf('actuador', 'iluminacion'),
      note: t?.modo_iluminacion ? `Modo reportado: ${t.modo_iluminacion}. Posición aproximada.` : 'Modo no reportado por este dispositivo. Posición aproximada.' }),
    leds: mk({ id: 'leds', name: 'Indicadores LED (verde · amarillo · rojo)', role: 'Tres LED en la tapa de la caja de circuitos: muestran el nivel del tanque según la distancia del ultrasónico.', state: live && led ? 'activo' : 'desconocido', origin: originOf('reported', led !== null),
      summary: live ? `LED ${led ?? 'no reportado'}` : `Desconocido · ${unknownTxt}`, passive: false, note: 'Verde: 2 a <4 cm · Amarillo: 4–5 cm · Rojo: >5 cm o lectura inválida. No dependen de la fotorresistencia.' }),
    buzzer: mk({ id: 'buzzer', name: 'Buzzer activo', role: 'Alarma sonora de emergencia del tanque, en la tapa de la caja de circuitos.', state: buzState, origin: originOf('reported'),
      summary: stateText(buzState, 'Sonando (reportado)', 'Silenciado (reportado)'), gpio: gpioOf('actuador', 'buzzer'), note: 'Se activa con emergencia de tanque o lectura de distancia inválida.' }),
    esp32: mk({ id: 'esp32', name: 'ESP32 DevKit', role: 'Microcontrolador: lee sensores, aplica las protecciones y se comunica con la aplicación.', state: status?.connection === 'ONLINE' && live ? 'activo' : 'desconocido', origin: originOf('inferred'), approximate: true,
      summary: status ? `Conexión: ${status.connection}${status.stale ? ' · datos desactualizados' : ''}` : 'Sin información', passive: true,
      note: status?.simulated ? 'Dispositivo SIMULADO: no es el hardware real.' : 'La conexión se infiere de la recepción de datos. No se reportan RSSI, batería ni otras métricas de red. Posición aproximada (dentro de la caja).' }),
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
    live, simulated, readOnly: status?.adapter === 'serial_usb', adapter: status?.adapter ?? null,
    readings: {
      soilPct: live ? (t?.humedad_suelo ?? null) : null, distanceCm: live ? (t?.distancia_tanque_cm ?? null) : null,
      tempC: live ? (t?.temperatura_ambiente ?? null) : null, airHumPct: live ? (t?.humedad_ambiente ?? null) : null,
      lightPct: live ? (t?.iluminacion_pct ?? null) : null, emergency: live && !!t?.emergencia,
      pumpMode: live ? (t?.modo_bomba ?? null) : null, lightMode: live ? (t?.modo_iluminacion ?? null) : null,
    },
    reason, tank: { distanceCm: t?.distancia_tanque_cm ?? null, zone }, led, pumpOn, pumpLockout: live && !!t?.bloqueo_tiempo, lightOn, buzzerOn,
    online: status?.connection === 'ONLINE' && live, lastUpdate: status?.last_reference_at ?? status?.last_measurement_at ?? null, components,
  }
}
