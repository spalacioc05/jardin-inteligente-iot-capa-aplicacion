/** Animación suave de la vista explosionada y de las carcasas transparentes (sin dependencias de física). */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { MathUtils, type MeshStandardMaterial } from 'three'
import { SHELL_OPACITY } from './materials'
import { useScene } from './sceneContext'

export function ExplodedView({ exploded, ghost }: { exploded: boolean; ghost: boolean }) {
  const { explodeRef, ghostRef, mats } = useScene()
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => { invalidate() }, [exploded, ghost, invalidate])
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  useFrame((s, dt) => {
    const d = Math.min(dt, 0.25)
    const lam = reduce ? 200 : 4.5
    const e = MathUtils.damp(explodeRef.current, exploded ? 1 : 0, lam, d)
    const g = MathUtils.damp(ghostRef.current, ghost ? 1 : 0, lam * 1.1, d)
    explodeRef.current = Math.abs(e - (exploded ? 1 : 0)) < 0.002 ? (exploded ? 1 : 0) : e
    ghostRef.current = Math.abs(g - (ghost ? 1 : 0)) < 0.002 ? (ghost ? 1 : 0) : g
    const gh = ghostRef.current
    for (const m of [mats.shell, mats.shellLid] as MeshStandardMaterial[]) {
      const transparent = gh > 0.01
      m.opacity = 1 - (1 - SHELL_OPACITY) * gh
      if (m.transparent !== transparent) { m.transparent = transparent; m.needsUpdate = true }
      m.depthWrite = gh < 0.5
    }
    // lectura para las pruebas / depuración (sin coste: es un objeto plano)
    s.scene.userData.twin = { explode: explodeRef.current, ghost: ghostRef.current }
    if (explodeRef.current !== (exploded ? 1 : 0) || ghostRef.current !== (ghost ? 1 : 0)) s.invalidate()
  })
  return null
}
