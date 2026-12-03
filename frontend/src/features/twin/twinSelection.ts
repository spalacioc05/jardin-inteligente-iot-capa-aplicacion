/** Selección COMPARTIDA del gemelo: un almacén diminuto (sin dependencias) que usan a la vez el visor 3D, el inspector,
 *  la lista accesible y las tarjetas de telemetría del Resumen. Al vivir fuera de React no obliga a re-montar el lienzo:
 *  cambiar la selección sólo vuelve a renderizar a quien se suscribe a ella.
 *
 *  `source` indica quién originó el cambio («tarjeta», «modelo», «lista»…): lo usa el Resumen para acercar la vista al
 *  gemelo sólo cuando la selección viene de una tarjeta. */
import { useCallback, useSyncExternalStore } from 'react'
import type { TwinComponentId } from './twinModel'

export type SelectionSource = 'tarjeta' | 'modelo' | 'lista' | 'inicial'
export interface TwinSelectionState { selected: TwinComponentId | null; source: SelectionSource; nonce: number }

let state: TwinSelectionState = { selected: null, source: 'inicial', nonce: 0 }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export const getTwinSelection = () => state
export function selectTwinComponent(id: TwinComponentId | null, source: SelectionSource = 'modelo') {
  state = { selected: id, source, nonce: state.nonce + 1 }
  emit()
}
/** Sólo para pruebas. */
export function resetTwinSelection() { state = { selected: null, source: 'inicial', nonce: 0 }; emit() }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function useTwinSelection() {
  const s = useSyncExternalStore(subscribe, getTwinSelection, getTwinSelection)
  const select = useCallback((id: TwinComponentId | null, source: SelectionSource = 'modelo') => selectTwinComponent(id, source), [])
  return { selected: s.selected, source: s.source, nonce: s.nonce, select }
}
