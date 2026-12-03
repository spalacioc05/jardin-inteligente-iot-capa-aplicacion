/** Caja de circuitos: carcasa gris con tapa y bordes redondeados (CERRADA en modo normal). En su interior, visibles con las
 *  carcasas transparentes o en la vista explosionada: placa verde adaptadora y la maraña de cableado. Las ondas Wi-Fi solo
 *  aparecen con datos vigentes. */
import { RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { CatmullRomCurve3, Vector3, type Group, type Mesh, type MeshBasicMaterial } from 'three'
import { CIRC, CIRC_LID_TOP } from './layout'
import { useScene } from './sceneContext'

function Wire({ pts, r = 0.05, mat }: { pts: Array<[number, number, number]>; r?: number; mat: import('three').Material }) {
  const geo = useMemo(() => new CatmullRomCurve3(pts.map((p) => new Vector3(...p))), [pts])
  return <mesh material={mat}><tubeGeometry args={[geo, 36, r, 6]} /></mesh>
}

const TANGLE: Array<{ pts: Array<[number, number, number]>; m: 'wireRed' | 'wireWhite' | 'wireGreen' | 'wireBlack' | 'wireYellow' }> = [
  { m: 'wireRed', pts: [[-1.2, 0.7, 0.8], [-0.4, 0.5, 1.3], [0.6, 0.6, 0.9], [1.5, 0.45, 1.1]] },
  { m: 'wireWhite', pts: [[-1.0, 0.65, 0.5], [-0.2, 0.9, 1.45], [0.9, 0.45, 1.25], [1.8, 0.6, 0.6]] },
  { m: 'wireGreen', pts: [[-1.4, 0.6, -0.4], [-0.9, 1.0, -1.2], [0.3, 0.7, -1.5], [1.4, 0.5, -0.9]] },
  { m: 'wireBlack', pts: [[0.2, 0.7, -0.5], [0.8, 1.1, 0.3], [1.5, 0.8, 0.9], [2.0, 0.55, 0.2]] },
  { m: 'wireYellow', pts: [[-1.6, 0.55, 0.1], [-0.6, 0.85, 1.0], [0.4, 1.0, 1.4], [1.0, 0.5, 1.3]] },
  { m: 'wireRed', pts: [[0.0, 0.5, 1.2], [0.7, 0.85, 0.5], [1.4, 0.7, -0.5], [1.9, 0.5, -1.1]] },
]

function WifiWaves() {
  const { vis } = useScene()
  const arcs = useRef<Array<Mesh | null>>([])
  const group = useRef<Group>(null)
  useFrame((s) => {
    if (!vis.wifi) return
    const t = s.clock.elapsedTime
    arcs.current.forEach((m, i) => {
      if (!m) return
      const ph = (t * 0.9 + i * 0.33) % 1
      m.scale.setScalar(0.7 + ph * 0.7)
      ;(m.material as MeshBasicMaterial).opacity = Math.sin(ph * Math.PI) * 0.9
    })
    group.current?.lookAt(s.camera.position.x, group.current.position.y, s.camera.position.z)
    s.invalidate()
  })
  if (!vis.wifi) return null
  return (
    <group ref={group} position={[CIRC.x, CIRC_LID_TOP + 0.75, CIRC.z]} userData={{ noBounds: true }}>
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(m) => { arcs.current[i] = m }} rotation={[0, 0, Math.PI / 4]} userData={{ noVariant: true, noBounds: true }}>
          <torusGeometry args={[0.45 + i * 0.3, 0.035, 6, 24, Math.PI / 2]} />
          <meshBasicMaterial color="#22c55e" transparent opacity={0.6} depthWrite={false} />
        </mesh>
      ))}
      <mesh position={[0, -0.05, 0]} userData={{ noVariant: true, noBounds: true }}><sphereGeometry args={[0.07, 10, 10]} /><meshBasicMaterial color="#22c55e" /></mesh>
    </group>
  )
}

export function ElectronicsBox() {
  const { mats } = useScene()
  const { w, d, bodyH, lidH, y0 } = CIRC
  return (
    <group>
      <RoundedBox args={[w, bodyH, d]} radius={0.28} smoothness={4} position={[CIRC.x, y0 + bodyH / 2, CIRC.z]} material={mats.shell} castShadow receiveShadow />
      <RoundedBox args={[w + 0.18, lidH, d + 0.18]} radius={0.2} smoothness={4} position={[CIRC.x, y0 + bodyH + lidH / 2, CIRC.z]} material={mats.shellLid} castShadow receiveShadow />
      {/* pasacables laterales */}
      <mesh position={[CIRC.x + w / 2 + 0.02, y0 + 1.5, CIRC.z + 0.5]} rotation={[0, 0, Math.PI / 2]} material={mats.black}><cylinderGeometry args={[0.2, 0.2, 0.08, 14]} /></mesh>
      <mesh position={[CIRC.x - 0.9, y0 + 1.0, CIRC.z + d / 2 + 0.02]} rotation={[Math.PI / 2, 0, 0]} material={mats.black}><cylinderGeometry args={[0.2, 0.2, 0.08, 14]} /></mesh>
      {/* interior (solo se ve con carcasas transparentes / explosionada) */}
      <group position={[CIRC.x, y0, CIRC.z]}>
        <mesh position={[1.45, 0.3, -0.75]} material={mats.pcbGreen}><boxGeometry args={[1.0, 0.07, 1.1]} /></mesh>
        {[-0.3, 0, 0.3].map((dz) => <mesh key={dz} position={[1.8, 0.45, -0.75 + dz]} material={mats.blue}><boxGeometry args={[0.28, 0.2, 0.22]} /></mesh>)}
        <mesh position={[0, 0.03, 0]} material={mats.blackGloss}><boxGeometry args={[3.9, 0.05, 2.9]} /></mesh>
        {TANGLE.map((t, i) => <Wire key={i} pts={t.pts} mat={mats[t.m]} />)}
      </group>
      <WifiWaves />
    </group>
  )
}
