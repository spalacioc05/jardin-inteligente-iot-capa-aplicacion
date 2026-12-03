/** Placa ESP32 DevKit detallada (conceptual): PCB con pistas, módulo metálico con antena impresa, USB, pines y botones. */
import { RoundedBox } from '@react-three/drei'
import { useEffect, useRef } from 'react'
import { Object3D, type InstancedMesh } from 'three'
import { ESP_POS } from './layout'
import { useScene } from './sceneContext'

const L = 3.7, W = 2.0, T = 0.07

function PinRow({ z, mat }: { z: number; mat: import('three').Material }) {
  const ref = useRef<InstancedMesh>(null)
  useEffect(() => {
    const m = ref.current
    if (!m) return
    const o = new Object3D()
    for (let i = 0; i < 19; i++) { o.position.set(-1.62 + i * 0.18, 0.2, z); o.updateMatrix(); m.setMatrixAt(i, o.matrix) }
    m.instanceMatrix.needsUpdate = true
  }, [z])
  return <instancedMesh ref={ref} args={[undefined, undefined, 19]} material={mat}><boxGeometry args={[0.05, 0.22, 0.05]} /></instancedMesh>
}

export function ESP32Model() {
  const { mats } = useScene()
  return (
    <group position={ESP_POS}>
      {/* soportes que separan la placa del fondo de la caja */}
      {([[-1.5, -0.7], [1.5, -0.7], [-1.5, 0.7], [1.5, 0.7]] as const).map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, -0.28, z]} material={mats.black} castShadow><cylinderGeometry args={[0.1, 0.1, 0.5, 10]} /></mesh>
      ))}
      <RoundedBox args={[L, T, W]} radius={0.03} smoothness={2} material={mats.pcbDark} castShadow receiveShadow />
      {/* módulo ESP-WROOM con blindaje metálico y antena impresa */}
      <RoundedBox args={[1.5, 0.2, 1.25]} radius={0.04} smoothness={2} position={[0.7, 0.13, 0]} material={mats.metal} castShadow />
      <mesh position={[0.7, 0.24, 0]} material={mats.metalDark}><boxGeometry args={[1.2, 0.01, 0.95]} /></mesh>
      <mesh position={[1.62, 0.07, 0]} material={mats.blackGloss}><boxGeometry args={[0.36, 0.04, 1.25]} /></mesh>
      {[-0.46, -0.27, -0.08, 0.11, 0.3, 0.49].map((z, i) => (
        <mesh key={z} position={[1.62, 0.1, z + (i % 2 ? 0.07 : 0)]} material={mats.gold}><boxGeometry args={[0.3, 0.012, 0.04]} /></mesh>
      ))}
      {/* micro-USB */}
      <mesh position={[-L / 2 + 0.22, 0.14, 0]} material={mats.metal} castShadow><boxGeometry args={[0.56, 0.2, 0.74]} /></mesh>
      <mesh position={[-L / 2 + 0.02, 0.14, 0]} material={mats.black}><boxGeometry args={[0.08, 0.1, 0.5]} /></mesh>
      {/* conversor USB-UART, regulador y botones EN / BOOT */}
      <mesh position={[-0.9, 0.08, -0.1]} material={mats.blackGloss}><boxGeometry args={[0.38, 0.08, 0.38]} /></mesh>
      <mesh position={[-1.2, 0.08, 0.5]} material={mats.blackGloss}><boxGeometry args={[0.34, 0.1, 0.28]} /></mesh>
      {[-0.45, 0.45].map((z) => (
        <group key={z} position={[-1.35, 0.1, z]}>
          <mesh material={mats.black}><boxGeometry args={[0.28, 0.1, 0.28]} /></mesh>
          <mesh position={[0, 0.07, 0]} material={mats.metalDark}><cylinderGeometry args={[0.07, 0.07, 0.06, 12]} /></mesh>
        </group>
      ))}
      <mesh position={[-0.35, 0.06, 0.55]} material={mats.ledRed}><boxGeometry args={[0.1, 0.04, 0.06]} /></mesh>
      {/* tiras de pines */}
      <RoundedBox args={[3.5, 0.14, 0.18]} radius={0.02} smoothness={1} position={[0, 0.1, -0.88]} material={mats.black} />
      <RoundedBox args={[3.5, 0.14, 0.18]} radius={0.02} smoothness={1} position={[0, 0.1, 0.88]} material={mats.black} />
      <PinRow z={-0.88} mat={mats.gold} />
      <PinRow z={0.88} mat={mats.gold} />
    </group>
  )
}
