/** Bomba sumergible: va DENTRO de la caja del tanque (se ve con carcasas transparentes o en la vista explosionada).
 *  La turbina solo gira cuando la bomba REPORTA estar encendida; no es una medición de caudal. */
import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { Group } from 'three'
import { PUMP_POS } from './layout'
import { useScene } from './sceneContext'

export function IrrigationPump() {
  const { mats, vis } = useScene()
  const fan = useRef<Group>(null)
  const on = vis.pump === 'on'
  useFrame((s, dt) => {
    if (!on || !fan.current) return
    fan.current.rotation.x += Math.min(dt, 0.05) * 18
    s.invalidate()
  })
  return (
    <group position={PUMP_POS}>
      <mesh rotation={[0, 0, Math.PI / 2]} material={mats.blueDark} castShadow><cylinderGeometry args={[0.6, 0.6, 1.5, 32]} /></mesh>
      <mesh position={[0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><cylinderGeometry args={[0.52, 0.6, 0.08, 32]} /></mesh>
      <mesh position={[-0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><cylinderGeometry args={[0.55, 0.55, 0.12, 32]} /></mesh>
      {/* rejilla de entrada y turbina visible */}
      {[-0.25, -0.1, 0.05, 0.2].map((y) => <mesh key={y} position={[0.8, y, 0]} material={mats.metalDark}><boxGeometry args={[0.04, 0.05, 0.7]} /></mesh>)}
      <group ref={fan} position={[-0.86, 0, 0]}>
        {[0, 1, 2, 3].map((i) => <mesh key={i} rotation={[(i * Math.PI) / 2, 0, 0]} position={[0, 0, 0]} material={on ? mats.water : mats.metal}><boxGeometry args={[0.04, 0.46, 0.14]} /></mesh>)}
      </group>
      {/* boquilla de salida hacia la manguera */}
      <mesh position={[0.2, 0.74, 0]} material={mats.black} castShadow><cylinderGeometry args={[0.15, 0.19, 0.4, 16]} /></mesh>
      <mesh position={[-0.2, 0.05, 0.62]} rotation={[0.4, 0, 0]} material={mats.black}><cylinderGeometry args={[0.07, 0.07, 0.6, 10]} /></mesh>
      <RoundedBox args={[0.5, 0.12, 0.7]} radius={0.04} smoothness={2} position={[0, -0.6, 0]} material={mats.black} />
    </group>
  )
}
