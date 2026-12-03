import { createContext, useContext, type MutableRefObject } from 'react'
import type { TwinComponentId, TwinModel } from '../twinModel'
import type { TwinVisuals } from '../twinVisuals'
import type { PlantFamily } from '../plantFamily'
import type { Materials } from './materials'

export interface SceneCtx {
  model: TwinModel
  vis: TwinVisuals
  mats: Materials
  selected: TwinComponentId | null
  hovered: TwinComponentId | null
  onSelect: (id: TwinComponentId) => void
  onHover: (id: TwinComponentId | null) => void
  /** 0 = montado · 1 = explosionado (valor suavizado, se lee en cada fotograma). */
  explodeRef: MutableRefObject<number>
  /** 0 = carcasas opacas · 1 = transparentes. */
  ghostRef: MutableRefObject<number>
  /** `true` con carcasas transparentes: las carcasas no interceptan clics (se puede elegir lo que hay dentro). */
  ghost: boolean
  labels: boolean
  dark: boolean
  plantFamily: PlantFamily
  /** `prefers-reduced-motion`: sin parpadeos ni giros; los estados siguen visibles de forma estática. */
  reduceMotion: boolean
}

export const SceneContext = createContext<SceneCtx | null>(null)

export function useScene(): SceneCtx {
  const c = useContext(SceneContext)
  if (!c) throw new Error('useScene fuera de la escena del gemelo')
  return c
}
