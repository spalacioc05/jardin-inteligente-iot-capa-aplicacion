/** Escena 3D: luces, entorno procedural, sombras suaves, controles orbitales y el montaje. Vive DENTRO del `<Canvas>`. */
import { ContactShadows, OrbitControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { MOUSE, TOUCH } from 'three'
import type { PlantFamily } from '../plantFamily'
import type { TwinComponentId, TwinModel } from '../twinModel'
import { deriveVisuals } from '../twinVisuals'
import { CameraController, type CameraCommand } from './CameraController'
import { ExplodedView } from './ExplodedView'
import { GardenModel } from './GardenModel'
import { GROUND_Y } from './layout'
import { LabelProjector, type LabelRefs } from './LabelLayer'
import { createMaterials } from './materials'
import { ProceduralEnvironment } from './ProceduralEnvironment'
import { SceneContext, type SceneCtx } from './sceneContext'
import { SensorMarker } from './SensorMarker'
import { VIEWS, DEFAULT_VIEW } from './cameraViews'

export interface SceneProps {
  model: TwinModel
  selected: TwinComponentId | null
  hovered: TwinComponentId | null
  onSelect: (id: TwinComponentId) => void
  onHover: (id: TwinComponentId | null) => void
  exploded: boolean
  ghost: boolean
  labels: boolean
  dark: boolean
  command: CameraCommand | null
  onUserMove: () => void
  labelRefs: LabelRefs
  plantFamily: PlantFamily
  /** Permite girar/acercar con el gesto (en móvil se activa con un botón para no atrapar el scroll de la página). */
  interactive: boolean
}

export function Scene({ model, selected, hovered, onSelect, onHover, exploded, ghost, labels, dark, command, onUserMove, labelRefs, plantFamily, interactive }: SceneProps) {
  const mats = useMemo(() => createMaterials(), [])
  useEffect(() => () => mats.dispose(), [mats])
  const explodeRef = useRef(0)
  const ghostRef = useRef(0)
  const vis = useMemo(() => deriveVisuals(model), [model])
  const invalidate = useThree((s) => s.invalidate)
  const canvas = useThree((s) => s.gl.domElement)
  useEffect(() => {
    // OrbitControls fija touch-action al conectarse, aunque esté deshabilitado.
    canvas.style.touchAction = interactive ? 'none' : 'pan-y'
  }, [canvas, interactive])

  const reduceMotion = useMemo(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const ctx: SceneCtx = { model, vis, mats, selected, hovered, onSelect, onHover, explodeRef, ghostRef, ghost, labels, dark, plantFamily, reduceMotion }
  // cualquier cambio de estado se refleja en un fotograma (el bucle es «a demanda»)
  useEffect(() => { invalidate() }, [model, vis, selected, hovered, labels, ghost, dark, plantFamily, invalidate])
  const target = VIEWS[DEFAULT_VIEW].target

  return (
    <SceneContext.Provider value={ctx}>
      <ProceduralEnvironment dark={dark} />
      <hemisphereLight args={['#ffffff', dark ? '#2c3540' : '#aab4be', dark ? 0.3 : 0.4]} />
      <directionalLight position={[7, 13, 9]} intensity={dark ? 1.6 : 2.4} castShadow shadow-mapSize={[1024, 1024]} shadow-camera-left={-12} shadow-camera-right={12} shadow-camera-top={12} shadow-camera-bottom={-12} shadow-camera-near={1} shadow-camera-far={45} shadow-bias={-0.0004} shadow-normalBias={0.03} />
      <directionalLight position={[-9, 6, -6]} intensity={dark ? 0.5 : 0.7} color="#cfe0ff" />
      <GardenModel />
      <ContactShadows position={[0, GROUND_Y, 0]} scale={26} far={4} blur={2.6} opacity={dark ? 0.7 : 0.5} frames={1} resolution={512} color="#0b1511" />
      <ExplodedView exploded={exploded} ghost={ghost} />
      <SensorMarker />
      <LabelProjector refs={labelRefs} enabled={labels} />
      <CameraController command={command} onUserMove={onUserMove} />
      <OrbitControls
        makeDefault enabled={interactive} enableDamping dampingFactor={0.12} target={target as unknown as [number, number, number]}
        minDistance={5} maxDistance={48} maxPolarAngle={Math.PI * 0.62} screenSpacePanning
        mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }}
        touches={{ ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }}
        onChange={() => invalidate()}
      />
    </SceneContext.Provider>
  )
}
