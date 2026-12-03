/** Matera gris con estrías horizontales (impresa en 3D, como en el montaje) y planta ESTILIZADA según su familia.
 *
 *  La planta actual (rastrera) es una masa de tallos que suben, se arquean fuera de la matera y dejan caer alguno sobre el borde,
 *  con hojas pequeñas, carnosas y cóncavas (barquitas), verdes con matiz morado. NO es cactus, roseta ni de hojas grandes.
 *  Identificación tentativa (Callisia / Tradescantia navicularis), pendiente de confirmar; la posición de la matera es aproximada.
 *  El tono de la tierra es un indicador RELATIVO de la humedad reportada, no una medición calibrada.
 *  Cualquier familia es una representación estilizada, no una reconstrucción botánica exacta. */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { CatmullRomCurve3, Color, Euler, type InstancedMesh, Matrix4, Quaternion, TubeGeometry, Vector3, type BufferGeometry, type MeshStandardMaterial } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { soilColor } from '../twinVisuals'
import { POT } from './layout'
import { boatLeafGeometry, bladeLeafGeometry, broadLeafGeometry, ridgedPotGeometry } from './shapes'
import { buildPlant, type LeafKind, type LeafSpec } from './plantSpecs'
import { useScene } from './sceneContext'

const GREEN = new Color('#4e9a44'), PURPLE = new Color('#8f4f9c'), tmp = new Color()
const eul = new Euler(), q = new Quaternion(), m4 = new Matrix4(), pos = new Vector3(), sc = new Vector3()

function Leaves({ leaves, geometry, material, tinted }: { leaves: LeafSpec[]; geometry: BufferGeometry; material: MeshStandardMaterial; tinted: boolean }) {
  const ref = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    leaves.forEach((l, i) => {
      eul.set(0, l.yaw, -l.pitch, 'YZX')
      q.setFromEuler(eul)
      m4.compose(pos.set(...l.pos), q, sc.set(l.scale, l.scale, l.scale))
      mesh.setMatrixAt(i, m4)
      if (tinted) { tmp.copy(GREEN).lerp(PURPLE, l.purple).multiplyScalar(0.88 + ((i * 37) % 10) / 45); mesh.setColorAt(i, tmp) }
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [leaves, tinted])
  return <instancedMesh ref={ref} args={[geometry, material, leaves.length]} castShadow receiveShadow frustumCulled={false} />
}

/** Hojas gruesas ovaladas (elipsoides) de la familia de hoja gruesa. */
function OvalLeaves({ leaves, material }: { leaves: LeafSpec[]; material: MeshStandardMaterial }) {
  const ref = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    leaves.forEach((l, i) => {
      eul.set(0, l.yaw, -l.pitch, 'YZX'); q.setFromEuler(eul)
      const off = new Vector3(0, 0.22 * l.scale, 0).applyQuaternion(q)
      m4.compose(pos.set(l.pos[0] + off.x, l.pos[1] + off.y, l.pos[2] + off.z), q, sc.set(0.2 * l.scale, 0.3 * l.scale, 0.13 * l.scale))
      mesh.setMatrixAt(i, m4)
    })
    mesh.instanceMatrix.needsUpdate = true
  }, [leaves])
  return <instancedMesh ref={ref} args={[undefined, undefined, leaves.length]} frustumCulled={false} castShadow material={material}><sphereGeometry args={[1, 14, 10]} /></instancedMesh>
}

export function PlantModel() {
  const { mats, vis, plantFamily } = useScene()
  const pot = useMemo(() => ridgedPotGeometry(POT.h, POT.rBottom, POT.rTop), [])
  const spec = useMemo(() => buildPlant(plantFamily, POT.rTop), [plantFamily])
  const stemGeo = useMemo(() => {
    if (!spec.stems.length) return null
    const parts = spec.stems.map((s) => new TubeGeometry(new CatmullRomCurve3(s.points.map((p) => new Vector3(...p))), 18, s.radius, 5))
    const g = mergeGeometries(parts)
    parts.forEach((p) => p.dispose())
    return g
  }, [spec])
  const geos = useMemo(() => ({ barquita: boatLeafGeometry(), lanza: bladeLeafGeometry(), ancha: broadLeafGeometry() }), [])
  useEffect(() => () => { pot.dispose(); geos.barquita.dispose(); geos.lanza.dispose(); geos.ancha.dispose() }, [pot, geos])
  useEffect(() => () => stemGeo?.dispose(), [stemGeo])
  // el tono de la tierra sigue la humedad relativa reportada (más húmeda = más oscura)
  ;(mats.soil as MeshStandardMaterial).color.set(soilColor(vis.live ? vis.soil : null))

  const byKind = (k: LeafKind) => spec.leaves.filter((l) => l.kind === k)
  return (
    <group position={[POT.x, POT.y0, POT.z]}>
      <mesh geometry={pot} material={mats.potGray} castShadow receiveShadow />
      {/* tierra */}
      <mesh position={[0, POT.h - 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.soil} receiveShadow><circleGeometry args={[POT.rTop - 0.05, 40]} /></mesh>
      <mesh position={[0, POT.h - 0.2 - 0.06, 0]} material={mats.soil}><cylinderGeometry args={[POT.rTop - 0.07, POT.rTop - 0.12, 0.12, 40]} /></mesh>
      <group position={[0, POT.h - 0.2, 0]} userData={{ plantFamily }}>
        {stemGeo && <mesh geometry={stemGeo} material={mats.stem} castShadow />}
        {spec.kinds.includes('barquita') && <Leaves leaves={byKind('barquita')} geometry={geos.barquita} material={mats.leafFleshy} tinted />}
        {spec.kinds.includes('lanza') && <Leaves leaves={byKind('lanza')} geometry={geos.lanza} material={mats.leafSucculent} tinted={false} />}
        {spec.kinds.includes('ancha') && <Leaves leaves={byKind('ancha')} geometry={geos.ancha} material={mats.leafInterior} tinted={false} />}
        {spec.kinds.includes('ovalo') && <OvalLeaves leaves={byKind('ovalo')} material={mats.leafSucculent} />}
        {spec.kinds.includes('monticulo') && (
          <mesh position={[0, 0.3, 0]} scale={[1.05, 0.6, 1.05]} material={mats.leafNeutral} castShadow><icosahedronGeometry args={[0.9, 1]} /></mesh>
        )}
      </group>
    </group>
  )
}
