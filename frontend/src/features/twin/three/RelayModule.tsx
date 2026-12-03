/** Módulo de 2 relés (azul con relés azules y LED rojos), fuera de la caja de circuitos. */
import { RoundedBox } from '@react-three/drei'
import { useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { RELAY_POS } from './layout'
import { useScene } from './sceneContext'

function labelTexture(text: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64
  const g = c.getContext('2d')
  if (g) { g.fillStyle = 'rgba(255,255,255,0.92)'; g.font = 'bold 30px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 34) }
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace
  return t
}

export function RelayModule() {
  const { mats } = useScene()
  const label = useMemo(() => labelTexture('2 RELAY MODULE'), [])
  return (
    <group position={RELAY_POS}>
      <RoundedBox args={[2.5, 0.09, 1.4]} radius={0.03} smoothness={2} position={[0, 0.16, 0]} material={mats.pcbBlue} castShadow receiveShadow />
      {[-0.62, 0.62].map((x) => (
        <group key={x} position={[x, 0.55, -0.12]}>
          <RoundedBox args={[0.95, 0.68, 0.72]} radius={0.06} smoothness={2} material={mats.blue} castShadow />
          <mesh position={[0, 0.35, 0]} material={mats.blueDark}><boxGeometry args={[0.7, 0.02, 0.5]} /></mesh>
        </group>
      ))}
      {/* bornes de tornillo y LED rojos */}
      {[-0.62, 0.62].map((x) => (
        <group key={`t${x}`} position={[x, 0.32, 0.52]}>
          <RoundedBox args={[0.95, 0.34, 0.3]} radius={0.03} smoothness={1} material={mats.blueDark} castShadow />
          {[-0.28, 0, 0.28].map((dx) => <mesh key={dx} position={[dx, 0.18, 0]} material={mats.metal}><cylinderGeometry args={[0.07, 0.07, 0.03, 10]} /></mesh>)}
        </group>
      ))}
      {[-0.3, 0.3].map((x) => <mesh key={x} position={[x, 0.24, 0.12]} material={mats.ledRed}><boxGeometry args={[0.1, 0.07, 0.07]} /></mesh>)}
      <mesh position={[0, 0.24, -0.58]} material={mats.blackGloss}><boxGeometry args={[0.5, 0.1, 0.22]} /></mesh>
      <mesh position={[0, 0.215, 0.3]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[1.5, 0.38]} /><meshBasicMaterial map={label} transparent depthWrite={false} /></mesh>
      <mesh position={[1.0, 0.27, -0.55]} material={mats.black}><boxGeometry args={[0.55, 0.2, 0.18]} /></mesh>
    </group>
  )
}
