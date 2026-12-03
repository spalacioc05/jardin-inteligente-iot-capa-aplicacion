/** Bomba sumergible: va DENTRO de la caja del tanque (posición aproximada; se ve con carcasas transparentes o en la vista explosionada).
 *  Sólo muestra el estado REPORTADO: encendida (anillo verde + turbina girando, quieta con movimiento reducido), bloqueo por tiempo
 *  (anillo ámbar, bomba en reposo obligatorio) o apagada. No hay flujo de agua ni caudal: no se mide. */
import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { Group, Mesh, MeshStandardMaterial } from 'three'
import { PUMP_POS } from './layout'
import { useScene } from './sceneContext'

export function IrrigationPump() {
  const { mats, vis, reduceMotion } = useScene()
  const fan = useRef<Group>(null)
  const ring = useRef<Mesh>(null)
  const on = vis.pump === 'on'
  const locked = vis.lockout === 'on' && !on
  useFrame((s, dt) => {
    if (!on) return
    if (!reduceMotion && fan.current) fan.current.rotation.x += Math.min(dt, 0.05) * 14
    if (ring.current && !reduceMotion) (ring.current.material as MeshStandardMaterial).emissiveIntensity = 1.4 + Math.sin(s.clock.elapsedTime * 4) * 0.5
    if (!reduceMotion) s.invalidate()
  })
  return (
    <group position={PUMP_POS}>
      <mesh rotation={[0, 0, Math.PI / 2]} material={mats.blueDark} castShadow><cylinderGeometry args={[0.6, 0.6, 1.5, 32]} /></mesh>
      <mesh position={[0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><cylinderGeometry args={[0.52, 0.6, 0.08, 32]} /></mesh>
      <mesh position={[-0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><cylinderGeometry args={[0.55, 0.55, 0.12, 32]} /></mesh>
      {/* rejilla de entrada y turbina visible */}
      {[-0.25, -0.1, 0.05, 0.2].map((y) => <mesh key={y} position={[0.8, y, 0]} material={mats.metalDark}><boxGeometry args={[0.04, 0.05, 0.7]} /></mesh>)}
      <group ref={fan} position={[-0.86, 0, 0]}>
        {[0, 1, 2, 3].map((i) => <mesh key={i} rotation={[(i * Math.PI) / 2, 0, 0]} material={mats.metal}><boxGeometry args={[0.04, 0.46, 0.14]} /></mesh>)}
      </group>
      {/* boquilla de salida hacia la manguera */}
      <mesh position={[0.2, 0.74, 0]} material={mats.black} castShadow><cylinderGeometry args={[0.15, 0.19, 0.4, 16]} /></mesh>
      <mesh position={[-0.2, 0.05, 0.62]} rotation={[0.4, 0, 0]} material={mats.black}><cylinderGeometry args={[0.07, 0.07, 0.6, 10]} /></mesh>
      <RoundedBox args={[0.5, 0.12, 0.7]} radius={0.04} smoothness={2} position={[0, -0.6, 0]} material={mats.black} />
      {/* anillo de estado REPORTADO: verde = encendida · ámbar = bloqueo por tiempo */}
      {(on || locked) && (
        <mesh ref={ring} position={[0, 0, 0]} rotation={[0, Math.PI / 2, 0]} userData={{ noVariant: true, noBounds: true }}>
          <torusGeometry args={[0.82, 0.05, 10, 40]} />
          <meshStandardMaterial color={on ? '#4ade80' : '#f59e0b'} emissive={on ? '#4ade80' : '#f59e0b'} emissiveIntensity={on ? 1.6 : 1.1} />
        </mesh>
      )}
    </group>
  )
}
