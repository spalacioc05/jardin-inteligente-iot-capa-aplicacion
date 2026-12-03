import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { getTwinSelection, resetTwinSelection, selectTwinComponent, useTwinSelection } from './twinSelection'
import { COMPONENT_CARDS, isCardCurrent, VARIABLE_COMPONENT, COMPONENT_ORDER } from './twinLinks'
import { buildTwinModel } from './twinModel'
import { status } from '@/test/fixtures'
import { VARIABLE_KEYS } from '@/lib/format'

describe('selección compartida del gemelo', () => {
  beforeEach(() => resetTwinSelection())

  it('dos suscriptores ven la misma selección y su origen (tarjeta / modelo)', () => {
    const a = renderHook(() => useTwinSelection())
    const b = renderHook(() => useTwinSelection())
    expect(a.result.current.selected).toBeNull()
    act(() => a.result.current.select('bomba', 'tarjeta'))
    expect(b.result.current.selected).toBe('bomba')
    expect(b.result.current.source).toBe('tarjeta')
    act(() => b.result.current.select('ldr', 'modelo'))
    expect(a.result.current.selected).toBe('ldr')
    expect(a.result.current.source).toBe('modelo')
  })

  it('cada elección incrementa el nonce (permite re-enfocar la misma pieza)', () => {
    const { result } = renderHook(() => useTwinSelection())
    act(() => result.current.select('dht11'))
    const n1 = result.current.nonce
    act(() => result.current.select('dht11'))
    expect(result.current.nonce).toBe(n1 + 1)
    expect(result.current.selected).toBe('dht11')
  })

  it('el almacén se puede usar fuera de React', () => {
    selectTwinComponent('tanque', 'lista')
    expect(getTwinSelection()).toMatchObject({ selected: 'tanque', source: 'lista' })
  })
})

describe('tarjetas ↔ piezas', () => {
  it('toda variable del Resumen apunta a una pieza real del modelo y la pieza resalta su tarjeta', () => {
    const model = buildTwinModel(status(), [])
    for (const k of VARIABLE_KEYS) {
      const id = VARIABLE_COMPONENT[k]
      expect(model.components[id], k).toBeDefined()
      expect(isCardCurrent(id, k), k).toBe(true)
    }
    expect(isCardCurrent('bomba', 'bomba')).toBe(true)
    expect(isCardCurrent('manguera', 'bomba')).toBe(true)
    expect(isCardCurrent('bomba', 'iluminacion')).toBe(false)
    expect(isCardCurrent(null, 'bomba')).toBe(false)
    expect(Object.keys(COMPONENT_CARDS).every((id) => COMPONENT_ORDER.includes(id as never))).toBe(true)
  })
})
