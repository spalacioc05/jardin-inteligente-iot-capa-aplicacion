/** Etiquetas del montaje: botones HTML accesibles en una capa superpuesta (un solo DOM, sin una raíz de React por etiqueta).
 *  `LabelProjector` (dentro del lienzo) proyecta cada ancla 3D a píxeles en cada fotograma y mueve el botón con `transform`. */
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { MutableRefObject } from 'react'
import { ORIGIN_TEXT, type TwinComponentId, type TwinModel } from '../twinModel'
import { deriveVisuals } from '../twinVisuals'
import { explodeOffset, PART_IDS, PARTS } from './registry'
import { useScene } from './sceneContext'

export type LabelRefs = MutableRefObject<Partial<Record<TwinComponentId | 'regla', HTMLElement | null>>>

const v = new Vector3()
const TOUCH_LABELS: readonly TwinComponentId[] = ['sustrato', 'ultrasonico', 'iluminacion']

export function LabelProjector({ refs, enabled }: { refs: LabelRefs; enabled: boolean }) {
  const { explodeRef, selected } = useScene()
  useFrame(({ camera, size }) => {
    if (!enabled) return
    for (const id of [...PART_IDS, 'regla'] as const) {
      const el = refs.current[id]
      if (!el) continue
      const anchor = id === 'regla' ? ([6.05, 3.95, -3.5] as const) : PARTS[id].anchor
      const off = id === 'regla' ? [0, 0, 0] : explodeOffset(id, explodeRef.current)
      v.set(anchor[0] + off[0], anchor[1] + off[1], anchor[2] + off[2]).project(camera)
      const behind = v.z > 1 || v.z < -1
      el.style.display = behind ? 'none' : ''
      el.style.transform = `translate3d(${Math.round((v.x * 0.5 + 0.5) * size.width)}px,${Math.round((-v.y * 0.5 + 0.5) * size.height)}px,0) translate(-50%,-100%)`
      el.style.zIndex = id === selected ? '5' : String(Math.max(1, Math.round(4 - v.z * 3)))
    }
  })
  return null
}

/** Piezas cuya etiqueta solo se muestra si están elegidas o bajo el cursor (estructura) o si están ocultas dentro de una carcasa. */
export const labelVisible = (id: TwinComponentId, ctx: { selected: TwinComponentId | null; hovered: TwinComponentId | null; ghost: boolean; exploded: boolean }): boolean => {
  if (ctx.selected === id || ctx.hovered === id) return true
  if (id === 'base' || id === 'bandeja' || id === 'columna') return false
  if (PARTS[id].inside) return ctx.ghost || ctx.exploded
  return true
}

export function LabelLayer({ model, selected, hovered, ghost, exploded, refs, onSelect, visible, concise }: { model: TwinModel; selected: TwinComponentId | null; hovered: TwinComponentId | null; ghost: boolean; exploded: boolean; refs: LabelRefs; onSelect: (id: TwinComponentId) => void; visible: boolean; concise: boolean }) {
  const vis = deriveVisuals(model)
  if (!visible) return null
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" data-testid="twin3d-labels-layer">
      {PART_IDS.filter((id) => labelVisible(id, { selected, hovered, ghost, exploded })
        && (!concise || id === selected || TOUCH_LABELS.includes(id))).map((id) => {
        const info = model.components[id]
        const spec = PARTS[id]
        const unknown = vis.unknownIds.includes(id)
        const reading = info.value && vis.live ? info.value : unknown ? 'Desconocido' : null
        return (
          <button
            key={id}
            ref={(el) => { refs.current[id] = el }}
            type="button"
            className="twin3d-label pointer-events-auto absolute left-0 top-0"
            data-testid={`twin3d-label-${id}`}
            data-selected={selected === id}
            data-state={info.state}
            data-origin={info.origin ?? undefined}
            aria-pressed={selected === id}
            aria-label={`${info.name}: ${info.summary}${info.origin ? ` · Dato ${ORIGIN_TEXT[info.origin].label.toLowerCase()}` : ''}${spec.approximate ? ' · posición aproximada' : ''}`}
            onClick={() => onSelect(id)}
          >
            <span className="twin3d-label-name">{spec.short}</span>
            {reading && !info.passive && <span className="twin3d-label-value">{reading}</span>}
            {info.origin && <span className="twin-origin twin3d-label-origin" data-origin={info.origin} data-testid={`twin3d-origin-${id}`}>{ORIGIN_TEXT[info.origin].short}</span>}
          </button>
        )
      })}
      <span ref={(el) => { refs.current.regla = el }} className="twin3d-ruler-label absolute left-0 top-0" aria-hidden>Zonas (cualitativas)</span>
    </div>
  )
}
