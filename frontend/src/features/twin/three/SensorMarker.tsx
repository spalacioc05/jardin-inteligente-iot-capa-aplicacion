/** Marcador de selección: marco con esquinas que sigue a la pieza elegida (también durante la vista explosionada). */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Box3, BoxGeometry, EdgesGeometry, type Group, type LineSegments, type Mesh, Vector3 } from 'three'
import { useScene } from './sceneContext'

const box = new Box3()
const part = new Box3()
const size = new Vector3()
const center = new Vector3()

export function SensorMarker() {
  const { selected, reduceMotion } = useScene()
  const scene = useThree((s) => s.scene)
  const lines = useRef<LineSegments>(null)
  const edges = useMemo(() => new EdgesGeometry(new BoxGeometry(1, 1, 1)), [])
  useEffect(() => () => edges.dispose(), [edges])

  useFrame((s) => {
    const l = lines.current
    if (!l) return
    const g = selected ? (scene.getObjectByName(`twin-${selected}`) as Group | undefined) : undefined
    if (!g) { l.visible = false; return }
    box.makeEmpty()
    g.updateWorldMatrix(true, true)
    g.traverse((o) => {
      const m = o as Mesh
      if (!m.isMesh || o.userData.noBounds || !m.visible) return
      let p: typeof o.parent = o.parent, skip = false
      while (p && p !== g) { if (p.userData.noBounds) skip = true; p = p.parent }
      if (skip) return
      part.setFromObject(m, true)
      box.union(part)
    })
    if (box.isEmpty()) { l.visible = false; return }
    box.getSize(size); box.getCenter(center)
    l.visible = true
    l.position.copy(center)
    l.scale.copy(size).addScalar(0.18)
    const t = s.clock.elapsedTime
    ;(l.material as import('three').LineBasicMaterial).opacity = reduceMotion ? 0.9 : 0.75 + Math.sin(t * 3.2) * 0.2
    if (!reduceMotion) s.invalidate()
  })
  return (
    <lineSegments ref={lines} geometry={edges} visible={false} renderOrder={20} userData={{ noBounds: true, noVariant: true }} raycast={() => null}>
      <lineBasicMaterial color="#22c55e" transparent opacity={0.9} depthTest={false} />
    </lineSegments>
  )
}
