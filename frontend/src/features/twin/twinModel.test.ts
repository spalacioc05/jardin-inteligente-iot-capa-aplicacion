import { describe, expect, it } from 'vitest'
import { buildTwinModel } from './twinModel'
import { status, telemetry } from '@/test/fixtures'
import type { DeviceStatus, InventoryItem } from '@/types/api'

const st = (o: Partial<DeviceStatus> = {}, t: Parameters<typeof telemetry>[0] = {}): DeviceStatus => ({ ...status({ connection: 'ONLINE', stale: false, ...o }), telemetry: telemetry(t) })

describe('gemelo digital · modelo', () => {
  it('con datos vigentes refleja el estado REPORTADO de los actuadores', () => {
    const m = buildTwinModel(st({}, { bomba: true, iluminacion: false, buzzer: true, indicador: 'ROJO' }), [])
    expect(m.live).toBe(true)
    expect(m.components.bomba.state).toBe('activo')
    expect(m.components.manguera.state).toBe('activo')
    expect(m.components.iluminacion.state).toBe('inactivo')
    expect(m.components.buzzer.state).toBe('activo')
    expect(m.led).toBe('ROJO')
    expect(m.pumpOn && m.buzzerOn && !m.lightOn).toBe(true)
  })

  it('sin telemetría, desconectado, desactualizado o desconocido ⇒ «desconocido», nunca «apagado»', () => {
    const cases: Array<[DeviceStatus, string]> = [
      [{ ...st(), telemetry: null }, 'Aún no se ha recibido telemetría'],
      [st({ connection: 'OFFLINE' }), 'Dispositivo desconectado'],
      [st({ stale: true }), 'Datos desactualizados'],
      [st({ connection: 'UNKNOWN' }), 'Conexión desconocida'],
    ]
    for (const [s, reason] of cases) {
      const m = buildTwinModel(s, [])
      expect(m.live, reason).toBe(false)
      expect(m.reason).toBe(reason)
      for (const id of ['bomba', 'iluminacion', 'buzzer', 'sustrato', 'ldr', 'dht11', 'leds'] as const) expect(m.components[id].state).toBe('desconocido')
      expect(m.pumpOn || m.lightOn || m.buzzerOn || m.online).toBe(false)
      expect(m.led).toBeNull()
      expect(m.components.bomba.summary).toMatch(/Desconocido/)
      expect(m.components.bomba.summary).not.toMatch(/Apagada/)
    }
    expect(buildTwinModel(undefined, undefined).live).toBe(false)
  })

  it('zonas cualitativas del tanque en los límites 2 · 3,99 · 4 · 5 · 5,01 · inválida (sin porcentaje de llenado)', () => {
    const zone = (d: number | null) => buildTwinModel(st({}, { distancia_tanque_cm: d }), []).tank.zone
    expect(zone(2)).toBe('SEGURO')
    expect(zone(3.99)).toBe('SEGURO')
    expect(zone(4)).toBe('ADVERTENCIA')
    expect(zone(5)).toBe('ADVERTENCIA')
    expect(zone(5.01)).toBe('EMERGENCIA')
    expect(zone(1.9)).toBe('INVALIDA')
    expect(zone(null)).toBe('INVALIDA')
    const tank = buildTwinModel(st({}, { distancia_tanque_cm: 3 }), []).components.tanque
    expect(JSON.stringify(tank)).not.toMatch(/\d\s?% (de )?llen|llenado:/i)
    expect(tank.note).toMatch(/No hay calibración geométrica/)
  })

  it('lectura inválida se muestra como tal, no como 0', () => {
    const m = buildTwinModel(st({}, { distancia_tanque_cm: null, humedad_suelo: null }), [])
    expect(m.components.ultrasonico.value).toBe('Sin lectura válida')
    expect(m.components.sustrato.value).toBe('Sin lectura válida')
    expect(m.components.ultrasonico.summary).toBe('Sin lectura válida')
  })

  it('el GPIO sólo aparece si el inventario lo declara', () => {
    const inv: InventoryItem[] = [{ clase: 'sensor', componente: 'suelo', tipo: 'suelo', unidad: 'PORCENTAJE', simbolo: '%', modelo: null, activo: true, gpio: 34, modo_gpio: null, funcion: null }]
    const m = buildTwinModel(st(), inv)
    expect(m.components.sustrato.gpio).toBe('GPIO 34')
    expect(m.components.ultrasonico.gpio).toBe('Sin asignar')
    expect(m.components.bomba.gpio).toBe('Sin asignar')
    expect(buildTwinModel(st(), undefined).components.sustrato.gpio).toBe('Sin asignar')
  })

  it('los componentes pasivos no inventan telemetría y el simulado se rotula', () => {
    const m = buildTwinModel(st({ simulated: true }), [])
    expect(m.components.planta.passive).toBe(true)
    expect(m.components.planta.note).toMatch(/no es la especie real|no .*evaluación de la planta/i)
    expect(m.components.caja.state).toBe('desconocido')
    expect(m.components.esp32.note).toMatch(/SIMULADO/)
  })
})
