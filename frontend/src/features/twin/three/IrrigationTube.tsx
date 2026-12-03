/** Manguera transparente: sale de la bomba (dentro del tanque), atraviesa el orificio de la tapa, sube, se curva y pasa por el brazo hasta la matera.
 *  Con la bomba REPORTADA encendida se resalta el trayecto con un contorno verde estático: NO hay agua en movimiento ni caudal (no se mide). */
import { useEffect, useMemo } from 'react'
import { CatmullRomCurve3, TubeGeometry, Vector3 } from 'three'
import { ARM, ARM_BOTTOM } from './layout'
import { useScene } from './sceneContext'

/** Trazado de la manguera (coordenadas de mundo): punto de partida en la bomba, orificio de la tapa, ascenso, arco sobre el brazo y caída por la ranura. */
export const HOSE_POINTS: Array<[number, number, number]> = [
  [3.6, 2.2, -3.1], [3.9, 2.9, -3.0], [4.6, 3.45, -2.6], [4.6, 4.7, -2.3], [4.3, 6.6, -1.2], [3.4, 8.2, 0.9],
  [2.4, 8.6, 2.5], [1.3, 8.5, 2.7], [0.55, 8.2, 2.7], [0.5, 7.3, 2.7], [0.55, 5.4, 2.7], [0.5, 3.6, 2.7], [0.35, 2.8, 2.7], [0.0, 2.42, 2.7],
]

export function IrrigationTube() {
  const { mats, vis } = useScene()
  const curve = useMemo(() => new CatmullRomCurve3(HOSE_POINTS.map((p) => new Vector3(...p)), false, 'catmullrom', 0.5), [])
  const hose = useMemo(() => new TubeGeometry(curve, 220, 0.14, 12), [curve])
  const outline = useMemo(() => new TubeGeometry(curve, 220, 0.2, 10), [curve])
  const on = vis.pump === 'on'
  useEffect(() => () => { hose.dispose(); outline.dispose() }, [hose, outline])

  const clipAt = (x: number) => [x, ARM.top + 0.06, ARM.z] as const
  return (
    <group>
      <mesh geometry={hose} material={mats.hose} renderOrder={2} />
      {on && (
        <mesh geometry={outline} userData={{ noVariant: true, noBounds: true }} renderOrder={1}>
          <meshStandardMaterial color="#4ade80" emissive="#4ade80" emissiveIntensity={0.9} transparent opacity={0.32} depthWrite={false} />
        </mesh>
      )}
      {/* abrazaderas que sujetan la manguera sobre el brazo */}
      {[2.0, 1.0].map((x) => (
        <mesh key={x} position={clipAt(x)} rotation={[0, 0, 0]} material={mats.structureDark} castShadow>
          <boxGeometry args={[0.28, 0.5, 0.5]} />
        </mesh>
      ))}
      <mesh position={[0.0, 2.34, 2.7]} material={mats.black}><cylinderGeometry args={[0.17, 0.15, 0.18, 14]} /></mesh>
      <mesh position={[0.52, ARM_BOTTOM + 0.25, ARM.z]} material={mats.structureDark}><boxGeometry args={[0.4, 0.2, 0.6]} /></mesh>
    </group>
  )
}
