import { describe, expect, it } from 'vitest'
import { telemetry } from '@/test/fixtures'
import { classifyDistance, gardenHealth, pumpBlockers } from './rules'

describe('classifyDistance (espejo del firmware)', () => {
  it.each([
    [2, 'SEGURO'], [3.99, 'SEGURO'], [4, 'ADVERTENCIA'], [5, 'ADVERTENCIA'], [5.01, 'EMERGENCIA'], [400, 'EMERGENCIA'],
    [1.99, 'INVALIDA'], [400.1, 'INVALIDA'], [null, 'INVALIDA'], [Number.NaN, 'INVALIDA'],
  ] as const)('%s cm → %s', (d, expected) => expect(classifyDistance(d)).toBe(expected))
})

describe('pumpBlockers', () => {
  it('sin bloqueos con tanque seguro y suelo seco', () => {
    expect(pumpBlockers(telemetry({ humedad_suelo: 20 }), 50)).toEqual([])
  })
  it('bloquea con tanque en advertencia (≥ 4 cm)', () => {
    expect(pumpBlockers(telemetry({ distancia_tanque_cm: 4.2, humedad_suelo: 20 }), 50)).toContain('NIVEL_TANQUE_INSUFICIENTE')
  })
  it('bloquea en emergencia y con ultrasónico inválido', () => {
    expect(pumpBlockers(telemetry({ distancia_tanque_cm: 6 }), 50)).toContain('EMERGENCIA_TANQUE')
    expect(pumpBlockers(telemetry({ distancia_tanque_cm: null }), 50)).toContain('SENSOR_DISTANCIA_INVALIDO')
  })
  it('una humedad inválida (null) nunca se trata como 0 % de humedad', () => {
    const b = pumpBlockers(telemetry({ humedad_suelo: null }), 50)
    expect(b).toContain('SENSOR_SUELO_INVALIDO')
    expect(b).not.toContain('SUELO_HUMEDO')
  })
  it('suelo húmedo y reposo obligatorio', () => {
    const b = pumpBlockers(telemetry({ humedad_suelo: 60, bloqueo_tiempo: true }), 50)
    expect(b).toEqual(expect.arrayContaining(['SUELO_HUMEDO', 'REPOSO_OBLIGATORIO']))
  })
  it('orden manual: modo automático y bomba ya activa', () => {
    const b = pumpBlockers(telemetry({ humedad_suelo: 20, modo_bomba: 'AUTO', bomba: true }), 50, { manual: true, online: true })
    expect(b).toEqual(expect.arrayContaining(['MODO_AUTOMATICO_ACTIVO', 'BOMBA_YA_ACTIVA']))
  })
  it('desconectado o sin estado', () => {
    expect(pumpBlockers(null, 50)).toEqual(['ESTADO_DESCONOCIDO'])
    expect(pumpBlockers(telemetry(), 50, { manual: true, online: false })).toEqual(['DISPOSITIVO_DESCONECTADO'])
  })
})

describe('gardenHealth', () => {
  it('niveles', () => {
    expect(gardenHealth('OFFLINE', telemetry(), 50).level).toBe('offline')
    expect(gardenHealth('ONLINE', null, 50).level).toBe('unknown')
    expect(gardenHealth('ONLINE', telemetry({ distancia_tanque_cm: 7 }), 50).level).toBe('emergency')
    expect(gardenHealth('ONLINE', telemetry({ distancia_tanque_cm: 4.5 }), 50).level).toBe('attention')
    expect(gardenHealth('ONLINE', telemetry({ humedad_suelo: 80 }), 50).level).toBe('healthy')
  })
})
