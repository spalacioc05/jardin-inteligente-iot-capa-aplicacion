import { describe, expect, it } from 'vitest'
import { command, telemetry } from '@/test/fixtures'
import { adapterCapabilityView, controlAvailability, deriveActuatorView, requestedLabel, runtimeCapability } from './controlState'

const NOW = Date.parse('2026-12-03T15:00:00Z')
const cmd = (o = {}) => command({ comando: 'RIEGO_MANUAL', estado_solicitado: 'ON', duracion_s: 10, created_at: '2026-12-03T14:59:50Z', expires_at: '2026-12-03T15:00:10Z', resolved_at: null, state: 'ENVIADO', ...o })

describe('deriveActuatorView', () => {
  it('sin telemetría el estado es Desconocido, nunca Apagada', () => {
    const v = deriveActuatorView('bomba', [], null, null, NOW)
    expect(v.confirmed).toEqual({ on: null, label: 'Desconocido', at: null })
    expect(v.phase).toBe('sin_orden')
    expect(v.summary).toMatch(/desconocido/)
  })
  it('una orden enviada no es una orden ejecutada: espera confirmación y la bomba sigue apagada', () => {
    const v = deriveActuatorView('bomba', [cmd()], telemetry({ bomba: false }), '2026-12-03T14:59:55Z', NOW)
    expect(v.phase).toBe('esperando_confirmacion')
    expect(v.requested).toMatchObject({ label: 'Regar 10 s', state: 'ENVIADO' })
    expect(v.confirmed.label).toBe('Apagada')
  })
  it('caducada sin confirmación', () => {
    const v = deriveActuatorView('bomba', [cmd({ expires_at: '2026-12-03T14:59:59Z' })], telemetry(), null, NOW)
    expect(v.phase).toBe('expirada')
  })
  it('confirmada y el dispositivo reporta encendido', () => {
    const v = deriveActuatorView('iluminacion', [cmd({ comando: 'ILUMINACION_MANUAL', duracion_s: null, state: 'CONFIRMADO', resolved_at: '2026-12-03T14:59:52Z' })], telemetry({ iluminacion: true }), 'x', NOW)
    expect(v.phase).toBe('confirmada')
    expect(v.confirmed.label).toBe('Encendida')
  })
  it('confirmada pero el reporte actual difiere (luz): se declara la diferencia', () => {
    const v = deriveActuatorView('iluminacion', [cmd({ comando: 'ILUMINACION_MANUAL', duracion_s: null, state: 'CONFIRMADO', resolved_at: '2026-12-03T14:59:52Z' })], telemetry({ iluminacion: false }), 'x', NOW)
    expect(v.phase).toBe('diferencia')
    expect(v.summary).toMatch(/pudo cambiar después/)
  })
  it('un riego con duración que ya terminó no es una diferencia', () => {
    const v = deriveActuatorView('bomba', [cmd({ state: 'CONFIRMADO', resolved_at: '2026-12-03T14:50:00Z' })], telemetry({ bomba: false }), 'x', NOW)
    expect(v.phase).toBe('confirmada')
  })
  it('rechazada / expirada / fallida y se usa la orden más reciente de ese actuador', () => {
    const old = cmd({ id: 'old', state: 'CONFIRMADO', created_at: '2026-12-03T10:00:00Z', resolved_at: '2026-12-03T10:00:01Z' })
    const other = cmd({ id: 'otra', comando: 'ILUMINACION_MANUAL', created_at: '2026-12-03T14:59:59Z' })
    expect(deriveActuatorView('bomba', [old, other, cmd({ state: 'RECHAZADO', reason: 'SUELO_HUMEDO' })], telemetry(), null, NOW)).toMatchObject({ phase: 'rechazada', requested: { reason: 'SUELO_HUMEDO' } })
    expect(deriveActuatorView('bomba', [cmd({ state: 'EXPIRADO' })], telemetry(), null, NOW).phase).toBe('expirada')
    expect(deriveActuatorView('bomba', [cmd({ state: 'FALLIDO' })], telemetry(), null, NOW).phase).toBe('fallida')
  })
  it('rotula las órdenes', () => {
    expect(requestedLabel({ comando: 'RIEGO_MANUAL', estado_solicitado: 'OFF', duracion_s: null })).toBe('Detener la bomba')
    expect(requestedLabel({ comando: 'ILUMINACION_MANUAL', estado_solicitado: 'ON', duracion_s: null })).toBe('Encender la luz')
  })
})

describe('controlAvailability', () => {
  it('acumula todos los motivos sin duplicados', () => {
    expect(controlAvailability({ canControl: true, online: true })).toEqual({ allowed: true, reasons: [] })
    const a = controlAvailability({ canControl: false, online: false, blockers: ['DISPOSITIVO_DESCONECTADO', 'SUELO_HUMEDO'], extra: ['LUZ_EN_AUTOMATICO'] })
    expect(a.allowed).toBe(false)
    expect(a.reasons).toEqual(['SIN_PERMISO', 'DISPOSITIVO_DESCONECTADO', 'SUELO_HUMEDO', 'LUZ_EN_AUTOMATICO'])
  })
})

describe('adapterCapabilityView', () => {
  it('RainMaker no soporta cambiar el modo ni confirma la ejecución', () => {
    const v = adapterCapabilityView('rainmaker', false, 'local')
    expect(v.supports('RIEGO_MANUAL')).toBe(true)
    expect(v.supports('MODO_BOMBA')).toBe(false)
    expect(v.capability.confirmation).toMatch(/no confirma la ejecución/)
    expect(v.warning).toMatch(/sin validación con hardware real/)
  })
  it('simulado: aviso de que no actúa sobre el hardware; sin adaptador no hay órdenes', () => {
    expect(adapterCapabilityView('simulator', true, 'local').warning).toMatch(/SIMULADO/)
    const none = adapterCapabilityView('none', false, 'local')
    expect(none.supports('RIEGO_MANUAL')).toBe(false)
    expect(none.warning).toMatch(/no se pueden enviar órdenes/)
  })
  it('USB serial: sólo lectura, ninguna orden soportada y advertencia explícita', () => {
    const v = adapterCapabilityView('serial_usb', false, 'local')
    for (const c of ['RIEGO_MANUAL', 'ILUMINACION_MANUAL', 'MODO_BOMBA', 'MODO_ILUMINACION'] as const) expect(v.supports(c)).toBe(false)
    expect(v.warning).toMatch(/sólo lectura/)
    expect(v.capability.confirmation).toMatch(/no recibe órdenes/)
  })
  it('USB serial bidireccional: sólo se habilita lo que el firmware declaró en `caps`', () => {
    const rt = runtimeCapability({ read_only: false, details: { protocol: { capabilities: { cmds: ['MODO_BOMBA', 'RIEGO_MANUAL'] } } } })
    const v = adapterCapabilityView('serial_usb', false, 'local', rt)
    expect(v.supports('RIEGO_MANUAL')).toBe(true)
    expect(v.supports('MODO_BOMBA')).toBe(true)
    expect(v.supports('ILUMINACION_MANUAL')).toBe(false)
    expect(v.capability.confirmation).toMatch(/UUID/)
  })
  it('USB serial con órdenes no habilitadas (read_only) sigue siendo de sólo lectura aunque el firmware las declare', () => {
    const rt = runtimeCapability({ read_only: true, details: { protocol: { capabilities: { cmds: ['RIEGO_MANUAL'] } } } })
    expect(adapterCapabilityView('serial_usb', false, 'local', rt).supports('RIEGO_MANUAL')).toBe(false)
  })
  it('en modo nube advierte que la app no entrega la orden por sí misma', () => {
    expect(adapterCapabilityView('mqtt', false, 'cloud').warning).toMatch(/Modo nube/)
  })
})
