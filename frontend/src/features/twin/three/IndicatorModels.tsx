/** Tapa de la caja de circuitos: tres LED en fila (rojo al fondo, amarillo, verde al frente) y buzzer negro cilíndrico.
 *  Solo se enciende el LED REPORTADO; con estado desconocido el conjunto se atenúa con trama (no «apagado»). */
import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import { type Mesh, type MeshBasicMaterial, type MeshStandardMaterial, type PointLight } from 'three'
import { LED_COLORS, type LedColor } from '../twinVisuals'
import { BUZZER_POS, LED_POS } from './layout'
import { useScene } from './sceneContext'

const LED_MAT = { ROJO: 'ledRed', AMARILLO: 'ledYellow', VERDE: 'ledGreen' } as const
const LED_HEX = { ROJO: '#ff3b2a', AMARILLO: '#ffc21a', VERDE: '#27e05a' } as const

export function LedsModel() {
  const { mats, vis } = useScene()
  const halos = useRef<Partial<Record<LedColor, Mesh | null>>>({})
  const light = useRef<PointLight>(null)
  // la emisión sigue el estado REPORTADO; con estado desconocido ningún LED emite
  for (const k of LED_COLORS) (mats[LED_MAT[k]] as MeshStandardMaterial).emissiveIntensity = vis.led[k] === 'on' ? 2.4 : 0
  useFrame((s) => {
    const active = vis.ledActive
    if (light.current) {
      light.current.intensity = active ? 2.2 + Math.sin(s.clock.elapsedTime * 3) * 0.2 : 0
      if (active) light.current.color.set(LED_HEX[active])
    }
    for (const k of LED_COLORS) {
      const h = halos.current[k]
      if (h) (h.material as MeshBasicMaterial).opacity = vis.led[k] === 'on' ? 0.22 + Math.sin(s.clock.elapsedTime * 3) * 0.06 : 0
    }
    if (active) s.invalidate()
  })
  return (
    <group>
      {LED_COLORS.map((k) => {
        const [x, y, z] = LED_POS[k]
        return (
          <group key={k} position={[x, y, z]}>
            <mesh position={[0, 0.07, 0]} material={mats.black} castShadow><cylinderGeometry args={[0.36, 0.38, 0.14, 20]} /></mesh>
            <mesh position={[0, 0.24, 0]} material={mats[LED_MAT[k]]} data-led={k}><cylinderGeometry args={[0.24, 0.24, 0.24, 20]} /></mesh>
            <mesh position={[0, 0.36, 0]} material={mats[LED_MAT[k]]}><sphereGeometry args={[0.24, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2]} /></mesh>
            <mesh ref={(m) => { halos.current[k] = m }} position={[0, 0.3, 0]} userData={{ noVariant: true, noBounds: true }}>
              <sphereGeometry args={[0.62, 16, 12]} /><meshBasicMaterial color={LED_HEX[k]} transparent opacity={0} depthWrite={false} />
            </mesh>
          </group>
        )
      })}
      <pointLight ref={light} position={[-4.0, 3.6, -3.1]} intensity={0} distance={5} decay={2} />
    </group>
  )
}

export function BuzzerModel() {
  const { mats, vis } = useScene()
  const rings = useRef<Array<Mesh | null>>([])
  const on = vis.buzzer === 'on'
  useFrame((s) => {
    if (!on) return
    const t = s.clock.elapsedTime
    rings.current.forEach((m, i) => {
      if (!m) return
      const ph = (t * 1.6 + i / 3) % 1
      m.scale.setScalar(1 + ph * 1.5)
      ;(m.material as MeshBasicMaterial).opacity = (1 - ph) * 0.85
    })
    s.invalidate()
  })
  return (
    <group position={BUZZER_POS}>
      <mesh position={[0, 0.34, 0]} material={mats.blackGloss} castShadow><cylinderGeometry args={[0.6, 0.6, 0.68, 32]} /></mesh>
      <mesh position={[0, 0.69, 0]} material={mats.black}><cylinderGeometry args={[0.52, 0.55, 0.03, 32]} /></mesh>
      <mesh position={[0, 0.71, 0]} material={mats.metalDark}><cylinderGeometry args={[0.1, 0.1, 0.02, 12]} /></mesh>
      <mesh position={[0.32, 0.7, 0]} material={mats.white}><boxGeometry args={[0.1, 0.02, 0.04]} /></mesh>
      {on && [0, 1, 2].map((i) => (
        <mesh key={i} ref={(m) => { rings.current[i] = m }} position={[0, 1.0, 0]} rotation={[Math.PI / 2, 0, 0]} userData={{ noVariant: true, noBounds: true }}>
          <torusGeometry args={[0.55, 0.028, 6, 36]} /><meshBasicMaterial color="#ff3b2a" transparent opacity={0.8} depthWrite={false} />
        </mesh>
      ))}
    </group>
  )
}
