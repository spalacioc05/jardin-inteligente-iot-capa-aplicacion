/** Piezas estructurales impresas en 3D: base (con placa negra), bandeja (con listón interior) y columna curva con brazo. */
import { RoundedBox } from '@react-three/drei'
import { useMemo } from 'react'
import { ARM, ARM_BOTTOM, BASE, COLUMN, PLATE, TRAY } from './layout'
import { bevelExtrude, columnProfile, roundedRect, slotPath } from './shapes'
import { useScene } from './sceneContext'
import { Matrix4 } from 'three'

const SHADOW = { castShadow: true, receiveShadow: true } as const

export function BaseModel() {
  const { mats } = useScene()
  return (
    <group>
      <RoundedBox args={[BASE.w, BASE.h, BASE.d]} radius={0.22} smoothness={4} position={[0, -BASE.h / 2, 0]} material={mats.structure} {...SHADOW} />
      {/* placa negra más pequeña bajo las dos cajas traseras */}
      <RoundedBox args={[PLATE.w, PLATE.h, PLATE.d]} radius={0.05} smoothness={3} position={[PLATE.x, PLATE.h / 2, PLATE.z]} material={mats.blackPlate} {...SHADOW} />
    </group>
  )
}

export function TrayModel() {
  const { mats } = useScene()
  const { w, d, wallH, floor, wall } = TRAY
  const y = wallH / 2
  return (
    <group position={[TRAY.x, 0, TRAY.z]}>
      <RoundedBox args={[w, floor, d]} radius={0.08} smoothness={3} position={[0, floor / 2, 0]} material={mats.structure} {...SHADOW} />
      <RoundedBox args={[w, wallH, wall]} radius={0.08} smoothness={3} position={[0, y, -d / 2 + wall / 2]} material={mats.structure} {...SHADOW} />
      <RoundedBox args={[w, wallH, wall]} radius={0.08} smoothness={3} position={[0, y, d / 2 - wall / 2]} material={mats.structure} {...SHADOW} />
      <RoundedBox args={[wall, wallH, d]} radius={0.08} smoothness={3} position={[-w / 2 + wall / 2, y, 0]} material={mats.structure} {...SHADOW} />
      <RoundedBox args={[wall, wallH, d]} radius={0.08} smoothness={3} position={[w / 2 - wall / 2, y, 0]} material={mats.structure} {...SHADOW} />
      {/* listón / riel interior */}
      <RoundedBox args={[w - 1.6, 0.4, 0.3]} radius={0.06} smoothness={3} position={[0, floor + 0.2, -d / 2 + wall + 0.55]} material={mats.structureDark} {...SHADOW} />
    </group>
  )
}

export function ColumnModel() {
  const { mats } = useScene()
  const reach = ARM.x0 - (COLUMN.x - COLUMN.w / 2)
  const profile = useMemo(() => bevelExtrude(columnProfile(reach), COLUMN.depth, 0.12), [reach])
  const armLen = ARM.x1 - ARM.x0
  const plate = useMemo(() => {
    const s = roundedRect(armLen, ARM.depth, 0.32)
    s.holes.push(slotPath(0.0, 0, armLen - 1.6, 0.5))
    const g = bevelExtrude(s, ARM.t, 0.06)
    // el plano de la placa es horizontal: el eje de extrusión pasa a ser el vertical
    g.applyMatrix4(new Matrix4().makeRotationX(-Math.PI / 2))
    return g
  }, [armLen])
  const x0 = COLUMN.x - COLUMN.w / 2
  return (
    <group>
      <mesh geometry={profile} material={mats.structure} position={[x0, 0, COLUMN.z]} {...SHADOW} />
      {/* brazo superior: placa plana con una ranura longitudinal */}
      <mesh geometry={plate} material={mats.structure} position={[(ARM.x0 + ARM.x1) / 2, ARM_BOTTOM + ARM.t / 2, ARM.z]} {...SHADOW} />
      {/* orificio redondo (entrada de cables) en la parte alta de la columna, como en la fotografía */}
      <mesh position={[COLUMN.x, 6.5, COLUMN.z + COLUMN.depth / 2 + 0.005]} rotation={[Math.PI / 2, 0, 0]} material={mats.black}><cylinderGeometry args={[0.24, 0.24, 0.03, 24]} /></mesh>
      {/* guías (rieles) sobre la placa superior y listón/tornillo metálico que sale hacia la izquierda */}
      {[-0.7, 0.7].map((dz) => (
        <mesh key={dz} position={[(ARM.x0 + ARM.x1) / 2 + 0.2, ARM.top + 0.05, ARM.z + dz]} material={mats.structureDark} castShadow><boxGeometry args={[armLen - 1.2, 0.1, 0.14]} /></mesh>
      ))}
      <mesh position={[COLUMN.x - COLUMN.w / 2 - 0.55, ARM.top - 0.3, ARM.z + 0.5]} rotation={[0, 0, Math.PI / 2]} material={mats.metal} castShadow><cylinderGeometry args={[0.08, 0.08, 1.1, 12]} /></mesh>
      <mesh position={[COLUMN.x - COLUMN.w / 2 - 1.12, ARM.top - 0.3, ARM.z + 0.5]} rotation={[0, 0, Math.PI / 2]} material={mats.metalDark}><cylinderGeometry args={[0.17, 0.17, 0.1, 6]} /></mesh>
      {/* base de la columna: pequeño pie redondeado */}
      <RoundedBox args={[COLUMN.w + 0.5, 0.35, COLUMN.depth + 0.4]} radius={0.1} smoothness={3} position={[COLUMN.x, 0.175, COLUMN.z]} material={mats.structureDark} {...SHADOW} />
    </group>
  )
}
