/** Caja del tanque: carcasa gris con tapa y bordes redondeados, orificio redondo para la manguera y regla CUALITATIVA de zonas
 *  (2–4 cm · 4–5 cm · >5 cm). No hay calibración geométrica: la regla NO es un porcentaje de llenado ni un volumen. */
import { RoundedBox } from '@react-three/drei'
import { TANK, TANK_LID_TOP, HOSE_HOLE } from './layout'
import { useScene } from './sceneContext'

const RULER_H = 3.2
const RULER_X = TANK.x + TANK.w / 2 + 1.35
const ZONES = [
  { name: '2–4 cm', frac: 0.42, color: '#22c55e', zone: 'SEGURO' },
  { name: '4–5 cm', frac: 0.2, color: '#f59e0b', zone: 'ADVERTENCIA' },
  { name: '> 5 cm', frac: 0.38, color: '#ef4444', zone: 'EMERGENCIA' },
] as const

export function WaterTank() {
  const { mats, vis } = useScene()
  const { w, d, bodyH, lidH, y0 } = TANK
  const unknown = vis.tank.unknown
  let top = y0 + RULER_H
  return (
    <group>
      <RoundedBox args={[w, bodyH, d]} radius={0.28} smoothness={4} position={[TANK.x, y0 + bodyH / 2, TANK.z]} material={mats.shell} castShadow receiveShadow />
      <RoundedBox args={[w + 0.18, lidH, d + 0.18]} radius={0.2} smoothness={4} position={[TANK.x, y0 + bodyH + lidH / 2, TANK.z]} material={mats.shellLid} castShadow receiveShadow />
      {/* orificio redondo con arandela para la manguera */}
      <mesh position={[HOSE_HOLE[0], TANK_LID_TOP + 0.005, HOSE_HOLE[2]]} material={mats.black}><cylinderGeometry args={[0.34, 0.34, 0.03, 24]} /></mesh>
      <mesh position={[HOSE_HOLE[0], TANK_LID_TOP + 0.04, HOSE_HOLE[2]]} rotation={[Math.PI / 2, 0, 0]} material={mats.black}><torusGeometry args={[0.28, 0.06, 8, 24]} /></mesh>
      {/* pasacables hacia la caja de circuitos */}
      <mesh position={[TANK.x - w / 2 - 0.02, y0 + 2.0, TANK.z + 0.4]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><cylinderGeometry args={[0.18, 0.18, 0.06, 14]} /></mesh>
      {/* regla cualitativa de zonas (verde arriba = distancia corta = nivel seguro) */}
      <group position={[RULER_X, 0, TANK.z - 0.4]}>
        <mesh position={[0, y0 + RULER_H / 2, -0.12]} material={mats.black}><boxGeometry args={[0.44, RULER_H + 0.1, 0.06]} /></mesh>
        {ZONES.map((z) => {
          const h = z.frac * RULER_H
          const y = top - h / 2
          top -= h
          return (
            <mesh key={z.zone} position={[0, y, 0]} userData={{ noVariant: true }}>
              <boxGeometry args={[0.3, h - 0.03, 0.12]} />
              <meshStandardMaterial color={z.color} roughness={0.5} emissive={z.color} emissiveIntensity={unknown ? 0 : vis.tank.zone === z.zone ? 0.7 : 0.12} transparent opacity={unknown ? 0.28 : 1} />
            </mesh>
          )
        })}
        {vis.tank.marker !== null && (
          <group position={[-0.34, y0 + RULER_H * (1 - vis.tank.marker), 0.02]} userData={{ marker: true }}>
            <mesh rotation={[0, 0, -Math.PI / 2]} userData={{ noVariant: true }}><coneGeometry args={[0.2, 0.4, 3]} /><meshStandardMaterial color="#f4f6f8" emissive="#ffffff" emissiveIntensity={0.25} roughness={0.3} /></mesh>
          </group>
        )}
      </group>
    </group>
  )
}
