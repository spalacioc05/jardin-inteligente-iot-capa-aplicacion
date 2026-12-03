/** Iluminación de apoyo: tira/panel de luz bajo el brazo (posición APROXIMADA, no confirmada en las fotos).
 *  Con el estado REPORTADO «encendida» emite luz cálida real (SpotLight + emisión) sobre la planta; con estado desconocido
 *  se atenúa con trama (no se dibuja «apagada»). */
import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Object3D, type Mesh, type MeshBasicMaterial, type MeshStandardMaterial, type SpotLight } from 'three'
import { POT, SOIL_Y, STRIP } from './layout'
import { useScene } from './sceneContext'

const CX = (STRIP.x0 + STRIP.x1) / 2
const LEN = STRIP.x1 - STRIP.x0

export function LightingSystem() {
  const { mats, vis } = useScene()
  const spot = useRef<SpotLight>(null)
  const cone = useRef<Mesh>(null)
  const target = useMemo(() => { const o = new Object3D(); o.position.set(POT.x, SOIL_Y + 0.8, POT.z); return o }, [])
  const on = vis.light === 'on'
  const k = useRef(0) // 0..1 suavizado
  const coneH = STRIP.y - SOIL_Y

  useEffect(() => { if (spot.current) spot.current.target = target }, [target])
  useFrame((s, dt) => {
    const goal = on ? 1 : 0
    const prev = k.current
    k.current += (goal - prev) * Math.min(1, Math.min(dt, 0.05) * 7)
    if (Math.abs(goal - k.current) < 0.005) k.current = goal
    if (spot.current) spot.current.intensity = 140 * k.current
    ;(mats.lamp as MeshStandardMaterial).emissiveIntensity = 2.6 * k.current
    if (cone.current) { cone.current.visible = k.current > 0.01; (cone.current.material as MeshBasicMaterial).opacity = 0.1 * k.current * (0.92 + 0.08 * Math.sin(s.clock.elapsedTime * 2)) }
    if (k.current !== goal || on) s.invalidate()
  })

  return (
    <group>
      {/* carcasa de la tira, soportes al brazo y panel difusor */}
      <RoundedBox args={[LEN + 0.2, 0.16, STRIP.w + 0.2]} radius={0.06} smoothness={3} position={[CX, STRIP.y + 0.02, STRIP.z]} material={mats.structureDark} castShadow />
      <RoundedBox args={[LEN, 0.05, STRIP.w]} radius={0.02} smoothness={2} position={[CX, STRIP.y - 0.07, STRIP.z]} material={mats.lamp} />
      {[STRIP.x0 + 0.3, STRIP.x1 - 0.3].map((x) => <mesh key={x} position={[x, STRIP.y + 0.18, STRIP.z]} material={mats.black}><boxGeometry args={[0.18, 0.22, 0.4]} /></mesh>)}
      {/* haz de luz visible (solo encendida) */}
      <mesh ref={cone} position={[CX, STRIP.y - 0.07 - coneH / 2, STRIP.z]} scale={[1.25, 1, 0.85]} visible={false} userData={{ noBounds: true, noVariant: true }} renderOrder={3}>
        <coneGeometry args={[1.9, coneH, 36, 1, true]} />
        <meshBasicMaterial color="#ffc76b" transparent opacity={0} depthWrite={false} />
      </mesh>
      <spotLight ref={spot} position={[CX, STRIP.y - 0.1, STRIP.z]} color="#ffc98a" intensity={0} angle={0.62} penumbra={0.8} decay={2} distance={0} />
      <primitive object={target} />
    </group>
  )
}
