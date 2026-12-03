/** Vistas de cámara predefinidas y enfoque sobre una pieza (lógica pura, sin WebGL). */
import type { TwinComponentId } from '../twinModel'
import { PARTS, explodeOffset } from './registry'
import type { V3 } from './layout'

export type ViewId = 'iso' | 'front' | 'top' | 'side'
export interface CameraPose { position: V3; target: V3 }

export const VIEW_LABEL: Record<ViewId, string> = { iso: 'Isométrica', front: 'Frontal', top: 'Superior', side: 'Lateral' }
export const VIEW_IDS: ViewId[] = ['iso', 'front', 'top', 'side']
export const DEFAULT_VIEW: ViewId = 'iso'

const TARGET: V3 = [-0.3, 3.2, 0.4]
export const VIEWS: Record<ViewId, CameraPose> = {
  iso: { position: [13.5, 12.2, 17.5], target: TARGET },
  front: { position: [-0.3, 4.6, 25], target: TARGET },
  // pequeña componente z para no degenerar el vector «arriba»
  top: { position: [-0.3, 27, 1.4], target: [-0.3, 0, 0.6] },
  side: { position: [26, 4.6, 0.4], target: TARGET },
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])

/** Pose que encuadra una pieza manteniendo la dirección de observación actual. */
export function focusPose(id: TwinComponentId, currentPosition: V3, currentTarget: V3, explode = 0): CameraPose {
  const { focus } = PARTS[id]
  const off = explodeOffset(id, explode)
  const target: V3 = [focus.center[0] + off[0], focus.center[1] + off[1], focus.center[2] + off[2]]
  const dir = sub(currentPosition, currentTarget)
  const l = len(dir)
  const d: V3 = l < 1e-6 ? [0.6, 0.5, 0.62] : [dir[0] / l, dir[1] / l, dir[2] / l]
  // distancia mayor si la vista explosionada separa las piezas
  const dist = focus.distance * 1.35 * (1 + explode * 0.25)
  return { position: [target[0] + d[0] * dist, target[1] + d[1] * dist, target[2] + d[2] * dist], target }
}

/** Factor de alejamiento para que la escena quepa en visores estrechos (relación ancho/alto menor que la de referencia). */
export function fitFactor(aspect: number, reference = 1.8): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 1
  return Math.min(2.4, Math.max(1, reference / aspect))
}

/** Aleja la cámara de su objetivo un factor `k` conservando la dirección. */
export function scalePose(p: CameraPose, k: number): CameraPose {
  const d = sub(p.position, p.target)
  return { target: p.target, position: [p.target[0] + d[0] * k, p.target[1] + d[1] * k, p.target[2] + d[2] * k] }
}
