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

  it('procedencia por pieza: REAL, SIMULADO, INFERIDO, DESCONOCIDO y DESCONECTADO (texto, no sólo color)', () => {
    const real = buildTwinModel(st({ simulated: false, adapter: 'serial_usb' }), [])
    expect(real.components.sustrato.origin).toBe('REAL')
    expect(real.components.bomba.origin).toBe('REAL')
    expect(real.components.leds.origin).toBe('REAL')
    // deducidos de otro dato reportado
    expect(real.components.tanque.origin).toBe('INFERIDO')
    expect(real.components.manguera.origin).toBe('INFERIDO')
    expect(real.components.esp32.origin).toBe('INFERIDO')
    // piezas puramente físicas: sin procedencia
    for (const id of ['base', 'bandeja', 'columna', 'caja', 'rele', 'planta'] as const) expect(real.components[id].origin).toBeNull()
    const sim = buildTwinModel(st({ simulated: true }), [])
    expect(sim.components.sustrato.origin).toBe('SIMULADO')
    expect(sim.components.bomba.origin).toBe('SIMULADO')
    // sin dato vigente
    const off = buildTwinModel(st({ connection: 'OFFLINE' }), [])
    for (const id of ['sustrato', 'bomba', 'iluminacion', 'buzzer', 'leds', 'ldr', 'dht11', 'ultrasonico', 'tanque', 'manguera']) expect(off.components[id as 'bomba'].origin, id).toBe('DESCONECTADO')
    const unk = buildTwinModel({ ...st(), telemetry: null }, [])
    expect(unk.components.bomba.origin).toBe('DESCONOCIDO')
    expect(buildTwinModel(st({ stale: true }), []).components.sustrato.origin).toBe('DESCONOCIDO')
    expect(buildTwinModel(undefined, undefined).components.sustrato.origin).toBe('DESCONOCIDO')
  })

  it('una lectura nula con el dispositivo en línea deja la pieza DESCONOCIDA (atenuada), nunca «activa» ni «apagada»', () => {
    const m = buildTwinModel(st({}, { humedad_suelo: null, distancia_tanque_cm: null, iluminacion_pct: null, temperatura_ambiente: null, humedad_ambiente: null, indicador: null }), [])
    for (const id of ['sustrato', 'ultrasonico', 'ldr', 'dht11', 'leds'] as const) {
      expect(m.components[id].state, id).toBe('desconocido')
      expect(m.components[id].origin, id).toBe('DESCONOCIDO')
    }
    // los actuadores booleanos sí se reportan
    expect(m.components.bomba.origin).toBe('SIMULADO')
    // una sola variable del DHT11 basta para que siga activo
    expect(buildTwinModel(st({}, { temperatura_ambiente: null }), []).components.dht11.state).toBe('activo')
  })

  it('sólo lectura (USB serial), bloqueo por tiempo y posiciones aproximadas', () => {
    expect(buildTwinModel(st({ adapter: 'serial_usb', simulated: false }), []).readOnly).toBe(true)
    expect(buildTwinModel(st({ adapter: 'mqtt' }), []).readOnly).toBe(false)
    const m = buildTwinModel(st({}, { bomba: false, bloqueo_tiempo: true }), [])
    expect(m.pumpLockout).toBe(true)
    expect(m.components.bomba.note).toMatch(/Bloqueo por tiempo reportado/)
    expect(m.components.bomba.note).toMatch(/no se mide caudal/)
    expect(buildTwinModel(st({}, { bloqueo_tiempo: true }), []).pumpLockout).toBe(true)
    expect(buildTwinModel(st({ connection: 'OFFLINE' }, { bloqueo_tiempo: true }), []).pumpLockout).toBe(false)
    for (const id of ['ldr', 'iluminacion', 'planta', 'bomba', 'esp32'] as const) expect(m.components[id].approximate, id).toBe(true)
    expect(m.components.sustrato.approximate).toBe(false)
  })

  it('la ficha de la planta dice «identificación tentativa» y no la presenta como cactus ni roseta', () => {
    const p = buildTwinModel(st(), []).components.planta
    expect(p.name).toMatch(/identificación tentativa/i)
    expect(p.role).toMatch(/Callisia|Tradescantia/)
    expect(p.role).toMatch(/pendiente de confirmación/)
    expect(p.role).toMatch(/estrías/)
    expect(p.note).toMatch(/estilizada, no una reconstrucción botánica exacta/i)
    expect(`${p.name} ${p.role}`).not.toMatch(/cactus|roseta de hojas grandes/i)
  })
})
