/** Transiciones suaves de cámara: vistas predefinidas y enfoque de una pieza. Cualquier interacción del usuario las cancela. */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { MathUtils, Vector3 } from 'three'
import type { TwinComponentId } from '../twinModel'
import { DEFAULT_VIEW, fitFactor, focusPose, scalePose, VIEWS, type CameraPose, type ViewId } from './cameraViews'

export type CameraCommand = { kind: 'view'; id: ViewId; nonce: number; /** alejamiento extra (p. ej. vista explosionada) */ zoomOut?: number } | { kind: 'focus'; id: TwinComponentId; explode: number; nonce: number }

interface Controls { target: Vector3; update: () => void; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void }

export function CameraController({ command, onUserMove }: { command: CameraCommand | null; onUserMove: () => void }) {
  const { camera, controls, invalidate, size } = useThree()
  const fit = fitFactor(size.width / Math.max(size.height, 1))
  const fitRef = useRef(fit)
  fitRef.current = fit
  const goal = useRef<{ pos: Vector3; target: Vector3 } | null>(null)
  const c = controls as unknown as Controls | null

  useEffect(() => {
    if (!command || !c) return
    let pose: CameraPose
    if (command.kind === 'view') pose = scalePose(VIEWS[command.id], fitRef.current * (command.zoomOut ?? 1))
    else pose = focusPose(command.id, [camera.position.x, camera.position.y, camera.position.z], [c.target.x, c.target.y, c.target.z], command.explode)
    goal.current = { pos: new Vector3(...pose.position), target: new Vector3(...pose.target) }
    invalidate()
  }, [command, c, camera, invalidate])

  // encuadre inicial adaptado a la relación de aspecto del visor (sin animación)
  const initialised = useRef(false)
  useEffect(() => {
    if (!c || initialised.current || size.width < 10) return
    initialised.current = true
    const p = scalePose(VIEWS[DEFAULT_VIEW], fitRef.current)
    camera.position.set(...p.position)
    c.target.set(...p.target)
    c.update()
    invalidate()
  }, [c, camera, size.width, invalidate])

  useEffect(() => {
    if (!c) return
    const start = () => { goal.current = null; onUserMove() }
    c.addEventListener('start', start)
    return () => c.removeEventListener('start', start)
  }, [c, onUserMove])

  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  useFrame((_, dt) => {
    const g = goal.current
    if (!g || !c) return
    const k = reduce ? 200 : 5.2
    const d = Math.min(dt, 0.05)
    camera.position.set(MathUtils.damp(camera.position.x, g.pos.x, k, d), MathUtils.damp(camera.position.y, g.pos.y, k, d), MathUtils.damp(camera.position.z, g.pos.z, k, d))
    c.target.set(MathUtils.damp(c.target.x, g.target.x, k, d), MathUtils.damp(c.target.y, g.target.y, k, d), MathUtils.damp(c.target.z, g.target.z, k, d))
    c.update()
    if (camera.position.distanceTo(g.pos) < 0.02 && c.target.distanceTo(g.target) < 0.02) {
      camera.position.copy(g.pos); c.target.copy(g.target); c.update(); goal.current = null
    }
    invalidate()
  })
  return null
}
