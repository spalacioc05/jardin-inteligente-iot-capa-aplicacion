/** Iluminación de apoyo: tira/panel de luz bajo el brazo (posición APROXIMADA, no confirmada en las fotos).
 *  En el montaje real la luz es VERDE intensa y baña de verde la columna, la matera y la parte alta de la planta.
 *  Con el estado REPORTADO «encendida»: emisión alta + foco y luz puntual verdes + halo + haz suave, con fundido de ~300 ms
 *  (y un leve parpadeo al encender, salvo `prefers-reduced-motion`). Apagada: sin resplandor. Desconocida: atenuada con trama. */
import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, Object3D, type Mesh, type MeshBasicMaterial, type MeshStandardMaterial, type PointLight, type SpotLight } from 'three'
import { POT, SOIL_Y, STRIP } from './layout'
import { useScene } from './sceneContext'
import { glowTexture } from './textures'

const CX = (STRIP.x0 + STRIP.x1) / 2
const LEN = STRIP.x1 - STRIP.x0
export const LIGHT_GREEN = '#19ff3c'

export function LightingSystem() {
  const { mats, vis, reduceMotion } = useScene()
  const spot = useRef<SpotLight>(null)
  const fill = useRef<PointLight>(null)
  const cone = useRef<Mesh>(null)
  const halo = useRef<Mesh>(null)
  const glow = useMemo(() => glowTexture(), [])
  useEffect(() => () => glow.dispose(), [glow])
  const target = useMemo(() => { const o = new Object3D(); o.position.set(POT.x, SOIL_Y + 0.8, POT.z); return o }, [])
  const on = vis.light === 'on'
  const k = useRef(0) // 0..1 suavizado (fundido ~300 ms)
  const since = useRef(0)
  const prevOn = useRef(false)
  const coneH = STRIP.y - SOIL_Y

  useEffect(() => { if (spot.current) spot.current.target = target }, [target])
  useFrame((s, dt) => {
    const t = s.clock.elapsedTime
    if (on && !prevOn.current) since.current = t
    prevOn.current = on
    const goal = on ? 1 : 0
    const d = Math.min(dt, 0.05)
    k.current += (goal - k.current) * (reduceMotion ? 1 : Math.min(1, d * 9))
    if (Math.abs(goal - k.current) < 0.005) k.current = goal
    // leve parpadeo en el encendido (0,6 s), sin él con movimiento reducido
    const flick = !reduceMotion && on && t - since.current < 0.6 ? 0.78 + 0.22 * Math.sin((t - since.current) * 46) : 1
    const e = k.current * flick
    if (spot.current) spot.current.intensity = 520 * e
    if (fill.current) fill.current.intensity = 70 * e
    ;(mats.lamp as MeshStandardMaterial).emissiveIntensity = 6 * e
    if (cone.current) { cone.current.visible = k.current > 0.01; (cone.current.material as MeshBasicMaterial).opacity = 0.2 * e }
    if (halo.current) { halo.current.visible = k.current > 0.01; (halo.current.material as MeshBasicMaterial).opacity = 0.85 * e }
    if (k.current !== goal || (on && t - since.current < 0.7)) s.invalidate()
  })

  return (
    <group>
      {/* carcasa de la tira, soportes al brazo y panel difusor */}
      <RoundedBox args={[LEN + 0.2, 0.16, STRIP.w + 0.2]} radius={0.06} smoothness={3} position={[CX, STRIP.y + 0.02, STRIP.z]} material={mats.structureDark} castShadow />
      <RoundedBox args={[LEN, 0.05, STRIP.w]} radius={0.02} smoothness={2} position={[CX, STRIP.y - 0.07, STRIP.z]} material={mats.lamp} />
      {[STRIP.x0 + 0.3, STRIP.x1 - 0.3].map((x) => <mesh key={x} position={[x, STRIP.y + 0.18, STRIP.z]} material={mats.black}><boxGeometry args={[0.18, 0.22, 0.4]} /></mesh>)}
      {/* halo verde bajo la tira y haz de luz (solo encendida) */}
      <mesh ref={halo} position={[CX, STRIP.y - 0.2, STRIP.z]} rotation={[-Math.PI / 2, 0, 0]} visible={false} userData={{ noBounds: true, noVariant: true }} renderOrder={4}>
        <planeGeometry args={[LEN * 2.1, STRIP.w * 4.2]} />
        <meshBasicMaterial map={glow} color={LIGHT_GREEN} transparent opacity={0} depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <mesh ref={cone} position={[CX, STRIP.y - 0.07 - coneH / 2, STRIP.z]} scale={[1.25, 1, 0.85]} visible={false} userData={{ noBounds: true, noVariant: true }} renderOrder={3}>
        <coneGeometry args={[1.9, coneH, 36, 1, true]} />
        <meshBasicMaterial color={LIGHT_GREEN} transparent opacity={0} depthWrite={false} />
      </mesh>
      <spotLight ref={spot} position={[CX, STRIP.y - 0.1, STRIP.z]} color={LIGHT_GREEN} intensity={0} angle={0.85} penumbra={0.9} decay={2} distance={0} />
      {/* luz de relleno verde: tiñe la columna, la matera y las hojas cercanas */}
      <pointLight ref={fill} position={[CX - 0.4, STRIP.y - 0.8, STRIP.z + 0.6]} color={LIGHT_GREEN} intensity={0} distance={13} decay={2} />
      <primitive object={target} />
    </group>
  )
}
