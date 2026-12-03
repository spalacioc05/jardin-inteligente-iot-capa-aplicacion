import { describe, expect, it } from 'vitest'
import { event } from '@/test/fixtures'
import { FIXED_RULES, INVENTORY_KEY, relatedEvents, relevantConfig, SERIES_FOR, TECH_INFO } from './inspectorData'
import { PART_IDS } from './three/registry'

const ev = (o: Parameters<typeof event>[0]) => event({ id: String(Math.random()), ...o })
const cfg = { umbral_humedad_suelo_pct: 45, umbral_iluminacion_pct: 7, duracion_manual_s: 12, intervalo_telemetria_s: 6 }

describe('panel de inspección · datos', () => {
  it('relaciona los eventos con el componente correcto y los ordena del más reciente al más antiguo', () => {
    const events = [
      ev({ type: 'TANK_EMERGENCY', occurred_at: '2026-12-02T10:00:00Z' }),
      ev({ type: 'PUMP_START', occurred_at: '2026-12-02T10:05:00Z' }),
      ev({ type: 'TANK_NORMAL', occurred_at: '2026-12-02T10:10:00Z' }),
      ev({ type: 'LIGHT_ON', occurred_at: '2026-12-02T10:07:00Z' }),
    ]
    expect(relatedEvents('ultrasonico', events).map((e) => e.type)).toEqual(['TANK_NORMAL', 'TANK_EMERGENCY'])
    expect(relatedEvents('bomba', events).map((e) => e.type)).toEqual(['PUMP_START'])
    expect(relatedEvents('iluminacion', events).map((e) => e.type)).toEqual(['LIGHT_ON'])
    expect(relatedEvents('leds', events)).toHaveLength(2)
  })

  it('los fallos de sensor solo se asocian al sensor afectado', () => {
    const events = [
      ev({ type: 'SENSOR_FAILURE', details: { sensor: 'suelo' } }),
      ev({ type: 'SENSOR_FAILURE', details: { sensor: 'distancia' } }),
      ev({ type: 'SENSOR_RECOVERED', details: { sensor: 'temperatura' } }),
      ev({ type: 'SENSOR_FAILURE', details: {} }),
    ]
    expect(relatedEvents('sustrato', events)).toHaveLength(1)
    expect(relatedEvents('ultrasonico', events)).toHaveLength(1)
    expect(relatedEvents('dht11', events)).toHaveLength(1)
    expect(relatedEvents('ldr', events)).toHaveLength(0)
  })

  it('los cambios de modo se asocian al actuador indicado', () => {
    const events = [ev({ type: 'MODE_CHANGE', details: { actuador: 'bomba' } }), ev({ type: 'MODE_CHANGE', details: { actuador: 'iluminacion' } })]
    expect(relatedEvents('bomba', events)).toHaveLength(1)
    expect(relatedEvents('iluminacion', events)).toHaveLength(1)
    expect(relatedEvents('buzzer', events)).toHaveLength(0)
  })

  it('las piezas estructurales y sin datos no inventan alertas; respeta el máximo', () => {
    const events = Array.from({ length: 9 }, (_, i) => ev({ type: 'TANK_WARNING', occurred_at: `2026-12-02T10:0${i}:00Z` }))
    for (const id of ['base', 'bandeja', 'columna', 'planta', 'caja', 'rele'] as const) expect(relatedEvents(id, events)).toEqual([])
    expect(relatedEvents('tanque', events, 3)).toHaveLength(3)
    expect(relatedEvents('tanque', undefined)).toEqual([])
  })

  it('la configuración relevante sale de los valores vigentes y no se inventa si no existen', () => {
    expect(relevantConfig('sustrato', cfg)).toEqual([{ label: 'Umbral de riego automático', value: '45 %' }])
    expect(relevantConfig('bomba', cfg).map((l) => l.value)).toEqual(['45 %', '12 s'])
    expect(relevantConfig('ldr', cfg)[0]!.value).toBe('7 %')
    expect(relevantConfig('esp32', cfg)[0]!.value).toBe('6 s')
    expect(relevantConfig('base', cfg)).toEqual([])
    expect(relevantConfig('sustrato', null)).toEqual([])
  })

  it('toda variable de histórico asociada existe, y las piezas con telemetría tienen ficha técnica', () => {
    expect(SERIES_FOR.dht11).toEqual(['temperatura_ambiente', 'humedad_ambiente'])
    for (const id of PART_IDS) expect(TECH_INFO[id]?.length, id).toBeGreaterThan(0)
    expect(INVENTORY_KEY.bomba).toEqual({ clase: 'actuador', componente: 'bomba' })
    expect(FIXED_RULES.ultrasonico).toMatch(/2 a menos de 4 cm/)
  })
})
