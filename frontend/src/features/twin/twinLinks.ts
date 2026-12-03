/** Relación entre las tarjetas de telemetría del Resumen y las piezas del gemelo (datos puros). */
import type { VariableKey } from '@/types/api'
import type { TwinComponentId } from './twinModel'

export const VARIABLE_COMPONENT: Record<VariableKey, TwinComponentId> = {
  humedad_suelo: 'sustrato',
  distancia_tanque_cm: 'ultrasonico',
  temperatura_ambiente: 'dht11',
  humedad_ambiente: 'dht11',
  iluminacion_pct: 'ldr',
}
export const ACTUATOR_COMPONENT = { bomba: 'bomba', iluminacion: 'iluminacion', alarma: 'buzzer', led: 'leds' } as const satisfies Record<string, TwinComponentId>

/** Orden de la lista accesible de componentes (equivalente textual de la escena). */
export const COMPONENT_ORDER: TwinComponentId[] = ['planta', 'sustrato', 'tanque', 'ultrasonico', 'bomba', 'manguera', 'dht11', 'ldr', 'iluminacion', 'leds', 'buzzer', 'esp32', 'caja', 'rele', 'base', 'bandeja', 'columna']

export type CardKey = VariableKey | 'bomba' | 'iluminacion' | 'alarma' | 'led'
/** Tarjetas del Resumen que se resaltan cuando una pieza está seleccionada en el gemelo. */
export const COMPONENT_CARDS: Partial<Record<TwinComponentId, CardKey[]>> = {
  sustrato: ['humedad_suelo'], ultrasonico: ['distancia_tanque_cm'], tanque: ['distancia_tanque_cm'],
  dht11: ['temperatura_ambiente', 'humedad_ambiente'], ldr: ['iluminacion_pct'],
  bomba: ['bomba'], manguera: ['bomba'], iluminacion: ['iluminacion'], buzzer: ['alarma'], leds: ['led'],
}
export const isCardCurrent = (selected: TwinComponentId | null, card: CardKey): boolean => !!selected && !!COMPONENT_CARDS[selected]?.includes(card)
