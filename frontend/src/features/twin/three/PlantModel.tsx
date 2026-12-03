/** Matera de terracota normal con una planta CONCEPTUAL de hojas orgánicas curvadas (la matera aún no aparece en las fotos).
 *  El tono de la tierra es un indicador RELATIVO de la humedad del suelo reportada, no una medición calibrada. */
import { useEffect, useMemo } from 'react'
import type { MeshStandardMaterial } from 'three'
import { soilColor } from '../twinVisuals'
import { POT } from './layout'
import { leafGeometry, potGeometry } from './shapes'
import { useScene } from './sceneContext'

interface LeafSpec { yaw: number; tilt: number; y: number; length: number; width: number; droop: number; twist?: number }
const GOLDEN = 2.399963
const LEAVES: LeafSpec[] = Array.from({ length: 11 }, (_, i) => {
  const h = i / 10
  return {
    yaw: i * GOLDEN + 0.5,
    tilt: 0.08 + h * 0.5 + (i % 3) * 0.05,
    y: 0.12 + h * 0.95,
    length: 1.2 + (1 - Math.abs(h - 0.35)) * 1.0 + (i % 2) * 0.2,
    width: 0.62 + (i % 3) * 0.12,
    droop: 0.75 + ((i * 37) % 10) / 14,
  }
})

export function PlantModel() {
  const { mats, vis } = useScene()
  const pot = useMemo(() => potGeometry(POT.h, POT.rBottom, POT.rTop), [])
  const leafGeos = useMemo(() => LEAVES.map((l) => leafGeometry({ length: l.length, width: l.width, droop: l.droop, fold: 0.3 })), [])
  useEffect(() => () => { pot.dispose(); leafGeos.forEach((g) => g.dispose()) }, [pot, leafGeos])
  // el tono de la tierra sigue la humedad relativa reportada (más húmeda = más oscura)
  ;(mats.soil as MeshStandardMaterial).color.set(soilColor(vis.live ? vis.soil : null))

  return (
    <group position={[POT.x, POT.y0, POT.z]}>
      <mesh geometry={pot} material={mats.terracotta} castShadow receiveShadow />
      {/* tierra */}
      <mesh position={[0, POT.h - 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.soil} receiveShadow><circleGeometry args={[POT.rTop - 0.05, 40]} /></mesh>
      <mesh position={[0, POT.h - 0.2 - 0.06, 0]} material={mats.soil}><cylinderGeometry args={[POT.rTop - 0.07, POT.rTop - 0.12, 0.12, 40]} /></mesh>
      {/* tallo y hojas */}
      <group position={[0, POT.h - 0.2, 0]}>
        <mesh position={[0, 0.55, 0]} material={mats.stem} castShadow><cylinderGeometry args={[0.05, 0.1, 1.1, 10]} /></mesh>
        {LEAVES.map((l, i) => (
          <group key={i} position={[0, l.y, 0]} rotation={[0, l.yaw, 0]}>
            <group rotation={[0, 0, -l.tilt]}>
              <mesh geometry={leafGeos[i]} material={mats.leaf} castShadow receiveShadow />
            </group>
          </group>
        ))}
      </group>
    </group>
  )
}
