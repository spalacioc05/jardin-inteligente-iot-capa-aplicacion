/** Contenedor de una pieza 3D con id estable: interacción (clic/tacto, pasar el cursor), resaltado, estado
 *  DESCONOCIDO con trama, desplazamiento de la vista explosionada y etiqueta accesible. */
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useRef, type ReactNode } from 'react'
import { Color, type Group, type Material, type Mesh, type MeshStandardMaterial, type Object3D, type Texture } from 'three'
import type { TwinComponentId } from '../twinModel'
import { PARTS } from './registry'
import { useScene } from './sceneContext'

type Highlight = 'none' | 'hover' | 'selected'
const HOVER = new Color('#8de7ab')
const SELECTED = new Color('#4ade80')
const GRAY = new Color('#8b929a')

/** Sustituye temporalmente los materiales de una pieza por variantes (resaltada / con trama de «desconocido»).
 *  Los materiales originales son compartidos, por eso se CLONAN: nunca se modifican. Devuelve la función que los restaura. */
export function applyVariant(root: Group, opts: { unknown: boolean; highlight: Highlight; hatch: Texture }): () => void {
  const swaps: Array<{ mesh: Mesh; original: Material | Material[]; clones: Material[] }> = []
  root.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh || mesh.userData.noVariant) return
    const original = mesh.material
    const list = Array.isArray(original) ? original : [original]
    const clones = list.map((m) => {
      const c = m.clone() as MeshStandardMaterial
      if (opts.unknown) {
        c.alphaMap = opts.hatch
        if (c.transparent) c.opacity *= 0.8
        else c.alphaTest = 0.5
        c.color.lerp(GRAY, 0.35)
        c.emissiveIntensity = 0
      }
      if (opts.highlight !== 'none' && c.emissive) {
        const lit = c.emissiveIntensity > 0.05
        if (lit) c.emissiveIntensity *= 1.25
        else { c.emissive.copy(opts.highlight === 'selected' ? SELECTED : HOVER); c.emissiveIntensity = opts.highlight === 'selected' ? 0.5 : 0.28 }
      }
      c.needsUpdate = true
      return c
    })
    mesh.material = Array.isArray(original) ? clones : clones[0]!
    swaps.push({ mesh, original, clones })
  })
  return () => { for (const s of swaps) { s.mesh.material = s.original; s.clones.forEach((c) => c.dispose()) } }
}

/** Id de la pieza a la que pertenece un objeto 3D (sube por los padres hasta un grupo `TwinPart`). */
export function twinIdOf(o: Object3D | null): TwinComponentId | null {
  for (let p: Object3D | null = o; p; p = p.parent) if (p.userData.twinId) return p.userData.twinId as TwinComponentId
  return null
}

export function TwinPart({ id, children }: { id: TwinComponentId; children: ReactNode }) {
  const ctx = useScene()
  const ref = useRef<Group>(null)
  const spec = PARTS[id]
  const { selected, hovered, vis, mats } = ctx
  const isSel = selected === id
  const highlight: Highlight = isSel ? 'selected' : hovered === id ? 'hover' : 'none'
  const unknown = vis.unknownIds.includes(id)
  // las propiedades visuales cambian materiales originales: se vuelven a clonar si cambian
  const visualKey = `${vis.pump}${vis.light}${vis.buzzer}${vis.ledActive}${vis.live}${vis.soil?.toFixed(2)}${vis.temp?.toFixed(1)}${vis.ambientLight?.toFixed(1)}${ctx.ghost}`

  useEffect(() => {
    const g = ref.current
    if (!g || (highlight === 'none' && !unknown)) return
    return applyVariant(g, { unknown, highlight, hatch: mats.hatch })
  }, [highlight, unknown, mats, visualKey])

  useFrame(() => {
    const g = ref.current
    if (!g) return
    const t = ctx.explodeRef.current
    g.position.set(spec.explode[0] * t, spec.explode[1] * t, spec.explode[2] * t)
  })

  /** Con carcasas transparentes, una carcasa deja pasar el clic a lo que hay detrás (ESP32, relé, bomba). */
  const passThrough = (e: ThreeEvent<PointerEvent | MouseEvent>) => !!spec.shell && ctx.ghost && e.intersections.some((i) => { const t = twinIdOf(i.object); return !!t && t !== id && !PARTS[t].shell })

  return (
    <group
      ref={ref}
      name={`twin-${id}`}
      userData={{ twinId: id }}
      onClick={(e) => { if (e.delta > 6 || passThrough(e)) return; e.stopPropagation(); ctx.onSelect(id) }}
      onPointerOver={(e) => { if (passThrough(e)) return; e.stopPropagation(); ctx.onHover(id); document.body.style.cursor = 'pointer' }}
      onPointerOut={() => { ctx.onHover(null); document.body.style.cursor = '' }}
    >
      {children}
    </group>
  )
}
