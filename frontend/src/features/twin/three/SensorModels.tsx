/** Sensores del montaje: HC-SR04 (sobre la tapa del tanque), DHT11 (borde derecho de la bandeja), sensor resistivo de humedad del suelo
 *  (horquilla amarilla + módulo comparador azul) y fotorresistencia LDR con su módulo con potenciómetro (posición APROXIMADA). */
import { RoundedBox } from '@react-three/drei'
import { useMemo } from 'react'
import { CatmullRomCurve3, Color, TubeGeometry, Vector3 } from 'three'
import { COLUMN, DHT_POS, HC_POS, LDR_MODULE_POS, LDR_POS, PROBE_POS, CIRC, CIRC_LID_TOP } from './layout'
import { useScene } from './sceneContext'

type P3 = [number, number, number]
function Wire({ pts, r = 0.04, mat, seg = 48 }: { pts: P3[]; r?: number; mat: import('three').Material; seg?: number }) {
  const geo = useMemo(() => new TubeGeometry(new CatmullRomCurve3(pts.map((p) => new Vector3(...p))), seg, r, 6), [pts, r, seg])
  return <mesh geometry={geo} material={mat} castShadow userData={{ noBounds: true }} />
}

export function UltrasonicSensor() {
  const { mats } = useScene()
  const [x, y, z] = HC_POS
  const wires: Array<{ m: 'wireRed' | 'wireWhite' | 'wireGreen'; dz: number }> = [{ m: 'wireRed', dz: -0.18 }, { m: 'wireWhite', dz: 0 }, { m: 'wireGreen', dz: 0.18 }]
  return (
    <group>
      <group position={[x, y + 0.07, z]}>
        <RoundedBox args={[3.1, 0.12, 1.45]} radius={0.04} smoothness={2} material={mats.pcbBlue} castShadow receiveShadow />
        {[-0.82, 0.82].map((dx) => (
          <group key={dx} position={[dx, 0.06, 0]}>
            <mesh position={[0, 0.28, 0]} material={mats.metal} castShadow><cylinderGeometry args={[0.5, 0.5, 0.52, 32]} /></mesh>
            <mesh position={[0, 0.55, 0]} material={mats.metalDark}><cylinderGeometry args={[0.4, 0.4, 0.03, 32]} /></mesh>
            <mesh position={[0, 0.57, 0]} material={mats.black}><cylinderGeometry args={[0.28, 0.28, 0.02, 24]} /></mesh>
            <mesh position={[0, 0.575, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.metalDark}><torusGeometry args={[0.34, 0.012, 6, 28]} /></mesh>
          </group>
        ))}
        <mesh position={[0, 0.2, 0.05]} material={mats.metal}><cylinderGeometry args={[0.16, 0.16, 0.28, 16]} /></mesh>
        <mesh position={[0, 0.07, -0.5]} material={mats.blackGloss}><boxGeometry args={[0.5, 0.08, 0.2]} /></mesh>
        {/* cabecera de 4 pines hacia la caja de circuitos */}
        <mesh position={[-1.35, 0.14, 0]} material={mats.black}><boxGeometry args={[0.2, 0.16, 0.8]} /></mesh>
        {[-0.3, -0.1, 0.1, 0.3].map((dz) => <mesh key={dz} position={[-1.35, 0.26, dz]} material={mats.gold}><boxGeometry args={[0.05, 0.16, 0.05]} /></mesh>)}
      </group>
      {/* cables rojo, blanco y verde hasta la caja de circuitos */}
      {wires.map((w) => (
        <Wire key={w.m} mat={mats[w.m]} pts={[
          [x - 1.35, y + 0.38, z + w.dz * 1.2], [x - 1.9, y + 0.55, z + w.dz * 2], [x - 2.9, y + 0.4, z + 0.3 + w.dz * 2],
          [CIRC.x + CIRC.w / 2 + 1.0, CIRC_LID_TOP - 0.55, CIRC.z + 0.5 + w.dz], [CIRC.x + CIRC.w / 2 + 0.05, 1.5, CIRC.z + 0.5 + w.dz],
        ]} />
      ))}
    </group>
  )
}

export function Dht11Sensor() {
  const { mats, vis } = useScene()
  const bead = useMemo(() => new Color().setHSL(0.6 - (vis.temp ?? 0.4) * 0.58, 0.9, 0.55), [vis.temp])
  return (
    <group position={DHT_POS} rotation={[0, Math.PI / 2, 0]}>
      <RoundedBox args={[1.15, 1.5, 0.62]} radius={0.09} smoothness={3} material={mats.blue} castShadow receiveShadow />
      {/* rejilla frontal */}
      {[-0.42, -0.27, -0.12, 0.03, 0.18, 0.33, 0.48].map((y) => <mesh key={y} position={[0, y + 0.1, 0.311]} material={mats.grille}><boxGeometry args={[0.86, 0.07, 0.012]} /></mesh>)}
      <mesh position={[0.4, 0.62, 0.312]}><sphereGeometry args={[0.07, 12, 10]} /><meshStandardMaterial color={vis.temp === null ? '#7d8791' : bead} emissive={vis.temp === null ? '#000' : bead} emissiveIntensity={vis.temp === null ? 0 : 0.8} /></mesh>
      {/* tres pines */}
      {[-0.3, 0, 0.3].map((x) => <mesh key={x} position={[x, -0.95, 0]} material={mats.metal}><boxGeometry args={[0.06, 0.5, 0.05]} /></mesh>)}
      {/* pinza de sujeción al borde de la bandeja */}
      <RoundedBox args={[0.5, 0.26, 0.5]} radius={0.05} smoothness={2} position={[0, -0.78, -0.45]} material={mats.structureDark} castShadow />
    </group>
  )
}

export function SoilProbe() {
  const { mats } = useScene()
  const [x, y, z] = PROBE_POS
  return (
    <group>
      {/* horquilla amarilla de dos puntas, clavada en la matera */}
      <group position={[x, y, z]} rotation={[0.12, 0.3, 0.05]}>
        <RoundedBox args={[1.0, 0.8, 0.07]} radius={0.04} smoothness={2} position={[0, 1.4, 0]} material={mats.pcbYellow} castShadow />
        {[-0.28, 0.28].map((dx) => (
          <group key={dx} position={[dx, 0, 0]}>
            <mesh position={[0, 0.55, 0]} material={mats.pcbYellow} castShadow><boxGeometry args={[0.32, 1.7, 0.07]} /></mesh>
            <mesh position={[0, -0.34, 0]} rotation={[0, 0, Math.PI / 4]} material={mats.pcbYellow}><boxGeometry args={[0.22, 0.22, 0.07]} /></mesh>
          </group>
        ))}
        <mesh position={[0, 1.7, 0.045]} material={mats.black}><boxGeometry args={[0.5, 0.12, 0.012]} /></mesh>
        <mesh position={[0, 1.2, 0.045]} material={mats.gold}><boxGeometry args={[0.7, 0.03, 0.012]} /></mesh>
      </group>
      {/* módulo comparador azul con potenciómetro, sobre la bandeja */}
      <group position={[2.0, 0.25, 4.1]} rotation={[0, -0.2, 0]} userData={{ noBounds: true }}>
        <RoundedBox args={[1.7, 0.08, 1.0]} radius={0.03} smoothness={2} position={[0, 0.04, 0]} material={mats.pcbBlue} castShadow receiveShadow />
        <mesh position={[-0.45, 0.2, 0]} material={mats.blueDark} castShadow><boxGeometry args={[0.52, 0.26, 0.52]} /></mesh>
        <mesh position={[-0.45, 0.35, 0]} material={mats.white}><cylinderGeometry args={[0.1, 0.1, 0.05, 14]} /></mesh>
        <mesh position={[0.25, 0.12, -0.2]} material={mats.blackGloss}><boxGeometry args={[0.46, 0.1, 0.2]} /></mesh>
        <mesh position={[0.6, 0.1, 0.25]} material={mats.ledRed}><boxGeometry args={[0.1, 0.05, 0.08]} /></mesh>
        <mesh position={[0.6, 0.1, 0.05]} material={mats.ledGreen}><boxGeometry args={[0.1, 0.05, 0.08]} /></mesh>
        {[-0.3, -0.1, 0.1, 0.3].map((dz) => <mesh key={dz} position={[-0.78, 0.13, dz]} material={mats.gold}><boxGeometry args={[0.05, 0.1, 0.05]} /></mesh>)}
      </group>
      <Wire r={0.035} mat={mats.wireYellow} pts={[[x + 0.05, y + 2.3, z], [x + 0.3, y + 1.0, z + 0.9], [0.0, 2.0, 4.5], [1.1, 0.7, 4.5], [1.2, 0.4, 4.15]]} />
    </group>
  )
}

export function LdrSensor() {
  const { mats, vis } = useScene()
  const [x, y, z] = LDR_POS
  const glow = vis.ambientLight ?? 0
  return (
    <group>
      {/* soporte en la cara interior de la columna, con orificio redondo (posición aproximada) */}
      <RoundedBox args={[0.5, 1.9, 1.6]} radius={0.1} smoothness={3} position={[x, y, z]} material={mats.structureDark} castShadow receiveShadow />
      <mesh position={[x + 0.26, y + 0.1, z]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><torusGeometry args={[0.43, 0.07, 10, 28]} /></mesh>
      <mesh position={[x + 0.25, y + 0.1, z]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><circleGeometry args={[0.38, 24]} /></mesh>
      <mesh position={[x + 0.3, y + 0.1, z]} rotation={[0, 0, -Math.PI / 2]}>
        <cylinderGeometry args={[0.3, 0.3, 0.12, 24]} />
        <meshStandardMaterial color="#b9743b" emissive="#ffb060" emissiveIntensity={vis.live ? 0.15 + glow * 0.9 : 0} roughness={0.4} />
      </mesh>
      <mesh position={[x + 0.37, y + 0.1, z]} rotation={[0, 0, -Math.PI / 2]} material={mats.gold}><torusGeometry args={[0.16, 0.012, 6, 24]} /></mesh>
      {/* cables sujetos con cinta */}
      {[-0.12, 0.12].map((dz) => <Wire key={dz} r={0.035} mat={mats.wireBlack} pts={[[x + 0.28, y - 0.3, z + dz], [x + 0.3, y - 1.1, z + dz * 1.5], [COLUMN.x + COLUMN.w / 2 + 0.15, 2.2, COLUMN.z + 1.3 + dz], [LDR_MODULE_POS[0] + 0.3, 0.5, LDR_MODULE_POS[2] + dz]]} />)}
      {[-0.95, -0.55].map((dy, i) => <mesh key={dy} position={[x + 0.31 - i * 0.02, y + dy, z]} material={mats.tape}><boxGeometry args={[0.1, 0.18, 0.46]} /></mesh>)}
      {/* módulo azul con potenciómetro, suelto sobre la base */}
      <group position={LDR_MODULE_POS} rotation={[0, 0.35, 0]} userData={{ noBounds: true }}>
        <RoundedBox args={[1.5, 0.08, 1.0]} radius={0.03} smoothness={2} position={[0, 0.14, 0]} material={mats.pcbBlue} castShadow receiveShadow />
        <mesh position={[-0.3, 0.3, 0]} material={mats.blueDark} castShadow><boxGeometry args={[0.5, 0.26, 0.5]} /></mesh>
        <mesh position={[-0.3, 0.45, 0]} material={mats.white}><cylinderGeometry args={[0.1, 0.1, 0.05, 14]} /></mesh>
        <mesh position={[0.3, 0.22, 0]} material={mats.blackGloss}><boxGeometry args={[0.4, 0.1, 0.2]} /></mesh>
        <mesh position={[0.6, 0.2, 0.3]} material={mats.ledGreen}><boxGeometry args={[0.1, 0.05, 0.08]} /></mesh>
      </group>
    </group>
  )
}

