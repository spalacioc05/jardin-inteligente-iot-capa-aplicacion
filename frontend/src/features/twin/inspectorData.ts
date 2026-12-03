/** Datos del panel de inspección (lógica pura): relación componente ↔ variable, eventos relacionados, configuración relevante
 *  y ficha técnica. Si un dato no existe se devuelve `null` y la interfaz dice «Sin dato»: nunca se inventa. */
import type { ConfigValues, EventType, GardenEvent, InventoryItem, SensorKey, VariableKey } from '@/types/api'
import type { TwinComponentId } from './twinModel'

/** Variables de telemetría cuyo histórico explica el componente. */
export const SERIES_FOR: Partial<Record<TwinComponentId, VariableKey[]>> = {
  sustrato: ['humedad_suelo'],
  ultrasonico: ['distancia_tanque_cm'],
  tanque: ['distancia_tanque_cm'],
  dht11: ['temperatura_ambiente', 'humedad_ambiente'],
  ldr: ['iluminacion_pct'],
  iluminacion: ['iluminacion_pct'],
}

/** Clave del inventario (clase + componente) de los componentes con sensor o actuador declarado. */
export const INVENTORY_KEY: Partial<Record<TwinComponentId, { clase: InventoryItem['clase']; componente: string }>> = {
  sustrato: { clase: 'sensor', componente: 'suelo' }, ultrasonico: { clase: 'sensor', componente: 'distancia' },
  dht11: { clase: 'sensor', componente: 'temperatura' }, ldr: { clase: 'sensor', componente: 'luz' },
  bomba: { clase: 'actuador', componente: 'bomba' }, iluminacion: { clase: 'actuador', componente: 'iluminacion' }, buzzer: { clase: 'actuador', componente: 'buzzer' },
}

const TANK: EventType[] = ['TANK_EMERGENCY', 'TANK_WARNING', 'TANK_NORMAL']
const SENSOR_EVENTS: EventType[] = ['SENSOR_FAILURE', 'SENSOR_RECOVERED']
const SENSOR_OF: Partial<Record<TwinComponentId, SensorKey[]>> = { sustrato: ['suelo'], ultrasonico: ['distancia'], dht11: ['temperatura', 'humedad_aire'], ldr: ['luz'] }
const ACTUATOR_OF: Partial<Record<TwinComponentId, string>> = { bomba: 'bomba', manguera: 'bomba', iluminacion: 'iluminacion' }

/** Tipos de evento que se relacionan con cada componente (sin filtrar por sensor/actuador). */
const TYPES: Partial<Record<TwinComponentId, EventType[]>> = {
  tanque: TANK, ultrasonico: [...TANK, ...SENSOR_EVENTS], leds: TANK, buzzer: ['TANK_EMERGENCY', 'SAFETY_BLOCK'],
  bomba: ['PUMP_START', 'PUMP_STOP', 'SAFETY_BLOCK', 'SAFETY_INCONSISTENCY', 'MODE_CHANGE', 'COMMAND_REJECTED'],
  manguera: ['PUMP_START', 'PUMP_STOP'],
  iluminacion: ['LIGHT_ON', 'LIGHT_OFF', 'MODE_CHANGE', 'COMMAND_REJECTED'],
  sustrato: SENSOR_EVENTS, dht11: SENSOR_EVENTS, ldr: SENSOR_EVENTS,
  esp32: ['DEVICE_OFFLINE', 'DEVICE_ONLINE', 'CONFIG_CHANGE', 'CONFIG_APPLIED', 'SYSTEM'],
}

/** Eventos del dispositivo relacionados con un componente (más recientes primero, hasta `max`). */
export function relatedEvents(id: TwinComponentId, events: readonly GardenEvent[] | undefined, max = 4): GardenEvent[] {
  const types = TYPES[id]
  if (!types || !events) return []
  const sensors = SENSOR_OF[id]
  const actuator = ACTUATOR_OF[id]
  return events
    .filter((e) => {
      if (!types.includes(e.type)) return false
      if (SENSOR_EVENTS.includes(e.type)) return !!sensors && sensors.includes(e.details.sensor as SensorKey)
      if (e.type === 'MODE_CHANGE') return !!actuator && e.details.actuador === actuator
      return true
    })
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
    .slice(0, max)
}

export interface ConfigLine { label: string; value: string }

/** Parámetros de configuración vigentes que condicionan al componente. `[]` si no hay ninguno propio. */
export function relevantConfig(id: TwinComponentId, cfg: ConfigValues | null | undefined): ConfigLine[] {
  const none = (): ConfigLine[] => []
  if (!cfg) return none()
  switch (id) {
    case 'sustrato': return [{ label: 'Umbral de riego automático', value: `${cfg.umbral_humedad_suelo_pct} %` }]
    case 'bomba': return [{ label: 'Umbral de humedad del suelo', value: `${cfg.umbral_humedad_suelo_pct} %` }, { label: 'Duración del riego manual', value: `${cfg.duracion_manual_s} s` }]
    case 'ldr': case 'iluminacion': return [{ label: 'Umbral de luz (iluminación automática)', value: `${cfg.umbral_iluminacion_pct} %` }]
    case 'esp32': return [{ label: 'Intervalo de telemetría', value: `${cfg.intervalo_telemetria_s} s` }]
    default: return none()
  }
}

/** Reglas fijas del firmware (no configurables desde la aplicación) que afectan al componente. */
export const FIXED_RULES: Partial<Record<TwinComponentId, string>> = {
  ultrasonico: 'Zonas del tanque: 2 a menos de 4 cm segura · 4–5 cm bomba bloqueada · más de 5 cm o inválida, emergencia.',
  tanque: 'Zonas del tanque: 2 a menos de 4 cm segura · 4–5 cm bomba bloqueada · más de 5 cm o inválida, emergencia.',
  leds: 'Verde: 2 a menos de 4 cm · Amarillo: 4–5 cm · Rojo: más de 5 cm o lectura inválida.',
  bomba: 'Protecciones del firmware: máx. 30 s continuos, reposo de 5 s y bloqueo por nivel de tanque.',
  buzzer: 'Suena con emergencia de tanque o lectura de distancia inválida.',
}

/** Información técnica documentada del componente. Los valores de fabricante son típicos y no están calibrados en este montaje. */
export const TECH_INFO: Partial<Record<TwinComponentId, string[]>> = {
  esp32: ['Microcontrolador de doble núcleo con Wi-Fi y Bluetooth; lógica de 3,3 V.', 'Alojada dentro de la caja de circuitos (ubicación aproximada).'],
  ultrasonico: ['HC-SR04: dos transductores (emisor y receptor), 5 V.', 'Rango útil de 2 a 400 cm (dato típico del fabricante).'],
  dht11: ['Sensor digital de temperatura y humedad del aire.', 'Resolución de 1 °C y 1 % (dato típico del fabricante).'],
  ldr: ['Fotorresistencia con módulo comparador y potenciómetro.', 'Lectura analógica relativa: no son lux.', 'Ubicación aproximada: no confirmada en las fotografías.'],
  sustrato: ['Sonda resistiva de dos puntas (horquilla amarilla) con módulo comparador azul.', 'ADC de 12 bits; porcentaje relativo, no humedad volumétrica.'],
  bomba: ['Bomba sumergible de 12 V dentro de la caja del tanque.', 'Caudal nominal 240 L/h (dato del fabricante, no medido).'],
  rele: ['Módulo de 2 canales de relé, junto a la caja de circuitos.', 'Cableado de los canales no confirmado en las fotografías.'],
  leds: ['Tres LED en fila sobre la tapa: rojo al fondo, amarillo y verde al frente.'],
  buzzer: ['Buzzer activo negro cilíndrico sobre la tapa de la caja de circuitos.'],
  iluminacion: ['Panel de luz verde intensa bajo la placa superior del brazo (en la fotografía real baña de verde la columna y la planta).', 'Ubicación aproximada: no confirmada en las fotografías.'],
  caja: ['Caja gris impresa en 3D con tapa. Contiene la ESP32 y el cableado; en las fotografías está abierta.'],
  tanque: ['Caja gris impresa en 3D con tapa; el HC-SR04 va en la tapa y la bomba, dentro.'],
  manguera: ['Manguera transparente: sale del orificio de la tapa del tanque, sube, se curva y pasa por el brazo hasta la matera.'],
  planta: ['Matera gris con estrías horizontales (impresa en 3D), cónica, sobre la bandeja abierta.', 'Planta rastrera de tallos que suben y se arquean, con hojas pequeñas, carnosas y cóncavas, verdes con matiz morado.', 'Identificación tentativa: Callisia (Tradescantia) navicularis, pendiente de confirmación. No es cactus ni roseta.'],
  base: ['Placa gris clara impresa en 3D; bajo las dos cajas traseras, una placa negra más pequeña.'],
  bandeja: ['Bandeja abierta de paredes bajas con un listón interior; el DHT11 se fija a su borde derecho.'],
  columna: ['Columna gris con esquina superior curva que pasa a un brazo horizontal con una ranura longitudinal.'],
}

/** Aviso permanente sobre las proporciones del modelo. */
export const CONCEPTUAL_NOTE = 'Modelo 3D conceptual: proporciones plausibles, no dimensiones medidas del montaje.'
