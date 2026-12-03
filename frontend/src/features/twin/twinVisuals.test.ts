import { describe, expect, it } from 'vitest'
import { buildTwinModel } from './twinModel'
import { deriveVisuals, soilColor, tankMarker, twinDataAttributes } from './twinVisuals'
import { status, telemetry } from '@/test/fixtures'
import type { DeviceStatus } from '@/types/api'

const st = (o: Partial<DeviceStatus> = {}, t: Parameters<typeof telemetry>[0] = {}): DeviceStatus => ({ ...status({ connection: 'ONLINE', stale: false, ...o }), telemetry: telemetry(t) })
const vis = (s: DeviceStatus) => deriveVisuals(buildTwinModel(s, []))

describe('gemelo 3D · estados visuales', () => {
  it('con datos vigentes solo se enciende el LED reportado y los actuadores siguen su estado REPORTADO', () => {
    const v = vis(st({}, { bomba: true, iluminacion: true, buzzer: false, indicador: 'AMARILLO', distancia_tanque_cm: 4.5 }))
    expect(v.live).toBe(true)
    expect(v.led).toEqual({ VERDE: 'off', AMARILLO: 'on', ROJO: 'off' })
    expect(v.ledActive).toBe('AMARILLO')
    expect([v.pump, v.light, v.buzzer]).toEqual(['on', 'on', 'off'])
    expect(v.wifi).toBe(true)
    expect(v.tank.zone).toBe('ADVERTENCIA')
  })

  it('sin telemetría vigente TODO es «desconocido», nunca «apagado»', () => {
    for (const s of [st({ connection: 'OFFLINE' }), st({ stale: true }), st({ connection: 'UNKNOWN' }), { ...st(), telemetry: null }]) {
      const v = vis(s)
      expect(v.live).toBe(false)
      expect([v.pump, v.light, v.buzzer]).toEqual(['unknown', 'unknown', 'unknown'])
      expect(Object.values(v.led)).toEqual(['unknown', 'unknown', 'unknown'])
      expect(v.ledActive).toBeNull()
      expect(v.wifi).toBe(false)
      expect(v.emergency).toBe(false)
      expect(v.soil).toBeNull()
      expect(v.tank.marker).toBeNull()
      expect(v.unknownIds).toEqual(expect.arrayContaining(['bomba', 'iluminacion', 'leds', 'buzzer', 'sustrato', 'ldr', 'dht11', 'ultrasonico', 'esp32', 'manguera']))
      // las piezas puramente físicas no se «atenúan»: no tienen estado que ignorar
      expect(v.unknownIds).not.toContain('caja')
      expect(v.unknownIds).not.toContain('base')
      expect(v.unknownIds).not.toContain('planta')
    }
  })

  it('con datos vigentes no hay piezas desconocidas con estado propio', () => {
    expect(vis(st()).unknownIds).toEqual([])
  })

  it('emergencia: LED rojo + buzzer se reconocen como emergencia', () => {
    const v = vis(st({}, { indicador: 'ROJO', buzzer: true, emergencia: true, distancia_tanque_cm: 8 }))
    expect(v.emergency).toBe(true)
    expect(v.led.ROJO).toBe('on')
    expect(v.buzzer).toBe('on')
    expect(vis(st({}, { indicador: 'VERDE', emergencia: false })).emergency).toBe(false)
  })

  it('el marcador del tanque es CUALITATIVO por zonas (2–4, 4–5, >5 cm) y monótono; sin lectura no hay marcador', () => {
    const at = (d: number | null, live = true) => tankMarker(d, live)
    expect(at(2)).toBe(0)
    expect(at(3.99)!).toBeLessThan(at(4)!)
    expect(at(4)!).toBeCloseTo(0.42)
    expect(at(5)!).toBeCloseTo(0.62)
    expect(at(5.01)!).toBeGreaterThan(at(5)!)
    expect(at(30)).toBe(1)
    expect(at(1.5)).toBe(1) // fuera de rango por debajo: lectura inválida, tratada como emergencia
    expect(at(null)).toBeNull()
    expect(at(3, false)).toBeNull()
  })

  it('humedad del suelo, luz y temperatura son indicadores RELATIVOS acotados a 0–1', () => {
    const v = vis(st({}, { humedad_suelo: 140, iluminacion_pct: -5, temperatura_ambiente: 25 }))
    expect(v.soil).toBe(1)
    expect(v.ambientLight).toBe(0)
    expect(v.temp).toBeCloseTo(0.5)
    expect(vis(st({}, { humedad_suelo: null })).soil).toBeNull()
  })

  it('el color de la tierra se oscurece al aumentar la humedad relativa y sin dato es neutro', () => {
    const lum = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16)
    expect(lum(soilColor(0))).toBeGreaterThan(lum(soilColor(0.5)))
    expect(lum(soilColor(0.5))).toBeGreaterThan(lum(soilColor(1)))
    expect(soilColor(null)).toBe('#7d7468')
  })

  it('expone atributos data-* para observar el visor sin WebGL', () => {
    const a = twinDataAttributes(vis(st({}, { bomba: true, iluminacion: true, indicador: 'VERDE', buzzer: false })))
    expect(a).toMatchObject({ 'data-live': 'true', 'data-pump-on': 'true', 'data-light-on': 'true', 'data-led': 'VERDE', 'data-buzzer': 'false', 'data-wifi': 'true', 'data-unknown': '' })
    const u = twinDataAttributes(vis(st({ connection: 'OFFLINE' })))
    expect(u).toMatchObject({ 'data-live': 'false', 'data-pump-on': 'false', 'data-pump': 'unknown', 'data-led': 'DESCONOCIDO', 'data-light': 'unknown' })
    expect(u['data-unknown']).toContain('bomba')
  })
})
