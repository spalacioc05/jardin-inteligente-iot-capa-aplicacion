import { describe, expect, it } from 'vitest'
import { event } from '@/test/fixtures'
import { ackKey, deriveNotifications, loadAcknowledged, saveAcknowledged, unacknowledgedOpen } from './notifications'

const T0 = Date.parse('2026-12-02T10:00:00Z')
const at = (s: number) => new Date(T0 + s * 1000).toISOString()

describe('deriveNotifications', () => {
  it('una condición sin recuperación queda ABIERTA; con recuperación posterior, RESUELTA con su instante', () => {
    const list = deriveNotifications([
      event({ id: 'a', type: 'TANK_EMERGENCY', occurred_at: at(10) }),
      event({ id: 'b', type: 'TANK_NORMAL', severity: 'info', occurred_at: at(50) }),
      event({ id: 'c', type: 'DEVICE_OFFLINE', severity: 'warning', occurred_at: at(60) }),
    ], true)
    expect(list.map((n) => [n.id, n.state])).toEqual([['c', 'abierta'], ['a', 'resuelta']])
    expect(list.find((n) => n.id === 'a')!.resolvedAt).toBe(T0 + 50_000)
  })

  it('una recuperación ANTERIOR a la alerta no la cierra', () => {
    const list = deriveNotifications([
      event({ id: 'r', type: 'TANK_NORMAL', severity: 'info', occurred_at: at(5) }),
      event({ id: 'a', type: 'TANK_EMERGENCY', occurred_at: at(10) }),
    ], true)
    expect(list).toHaveLength(1)
    expect(list[0]!.state).toBe('abierta')
  })

  it('el sensor recuperado sólo cierra el fallo del mismo sensor', () => {
    const list = deriveNotifications([
      event({ id: 'f1', type: 'SENSOR_FAILURE', occurred_at: at(1), details: { sensor: 'distancia' } }),
      event({ id: 'f2', type: 'SENSOR_FAILURE', occurred_at: at(2), details: { sensor: 'suelo' } }),
      event({ id: 'r', type: 'SENSOR_RECOVERED', severity: 'info', occurred_at: at(9), details: { sensor: 'suelo' } }),
    ], true)
    expect(Object.fromEntries(list.map((n) => [n.id, n.state]))).toEqual({ f1: 'abierta', f2: 'resuelta' })
  })

  it('los avisos puntuales no tienen cierre; los eventos corrientes no generan notificación', () => {
    const list = deriveNotifications([
      event({ id: 'x', type: 'COMMAND_REJECTED', severity: 'warning', occurred_at: at(1) }),
      event({ id: 'y', type: 'PUMP_START', severity: 'info', occurred_at: at(2) }),
      event({ id: 'z', type: 'LIGHT_ON', severity: 'info', occurred_at: at(3) }),
    ], true)
    expect(list.map((n) => [n.id, n.state])).toEqual([['x', 'informativa']])
  })

  it('no mezcla orígenes y descarta fechas inválidas', () => {
    const list = deriveNotifications([
      event({ id: 'sim', type: 'TANK_EMERGENCY', simulated: true, occurred_at: at(1) }),
      event({ id: 'real', type: 'TANK_EMERGENCY', simulated: false, occurred_at: at(2) }),
      event({ id: 'bad', type: 'TANK_EMERGENCY', occurred_at: 'x' }),
    ], false)
    expect(list.map((n) => n.id)).toEqual(['real'])
  })
})

describe('reconocimiento ≠ resolución', () => {
  const list = deriveNotifications([
    event({ id: 'a', type: 'TANK_EMERGENCY', occurred_at: at(1) }),
    event({ id: 'b', type: 'DEVICE_OFFLINE', severity: 'warning', occurred_at: at(2) }),
  ], true)

  it('reconocer deja de contarla como pendiente pero NO la cierra', () => {
    expect(unacknowledgedOpen(list, new Set()).map((n) => n.id)).toEqual(['b', 'a'])
    const after = unacknowledgedOpen(list, new Set(['a']))
    expect(after.map((n) => n.id)).toEqual(['b'])
    expect(list.find((n) => n.id === 'a')!.state).toBe('abierta') // sigue abierta
  })

  it('persiste sólo identificadores presentes y tolera datos corruptos', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    saveAcknowledged('d1', new Set(['a', 'viejo']), new Set(['a', 'b']), storage)
    expect(JSON.parse(store.get(ackKey('d1'))!)).toEqual(['a'])
    expect([...loadAcknowledged('d1', storage)]).toEqual(['a'])
    store.set(ackKey('d2'), '{no es json')
    expect(loadAcknowledged('d2', storage).size).toBe(0)
    store.set(ackKey('d3'), JSON.stringify([1, 'ok', null]))
    expect([...loadAcknowledged('d3', storage)]).toEqual(['ok'])
  })
})
