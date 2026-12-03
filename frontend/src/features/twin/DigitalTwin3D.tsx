/** Gemelo digital 3D reutilizable (punto de entrada público).
 *
 *  · Carga DIFERIDA: three/r3f/drei viven en el chunk `three`, que solo se descarga al mostrar esta vista.
 *  · Alternativa automática al gemelo SVG, con aviso claro, si no hay WebGL, si la escena falla o si se pierde el contexto.
 *  · Recibe el mismo `TwinModel` que el SVG: no existe un segundo sistema de telemetría.
 *
 *  Uso (también en el laboratorio virtual):
 *    <DigitalTwin3D model={model} selected={sel} onSelect={setSel} simulatedLabel="SIMULADO" />
 */
import { Component, lazy, Suspense, useCallback, useState, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { DigitalTwin } from './DigitalTwin'
import type { PlantFamily } from './plantFamily'
import type { TwinComponentId, TwinModel } from './twinModel'
import { detectWebGL } from './webgl'

const TwinViewer3D = lazy(() => import('./three/TwinViewer3D'))

export interface DigitalTwin3DProps {
  model: TwinModel
  selected: TwinComponentId | null
  onSelect: (id: TwinComponentId) => void
  /** Rótulo permanente dentro del visor. Por defecto «SIMULADO» si `model.simulated`. */
  simulatedLabel?: string
  /** Enfoca la cámara al seleccionar (por defecto, sí). */
  autoFocus?: boolean
  className?: string
  /** Familia de planta que se dibuja (por defecto, 'rastrera'). Punto de integración: `useTwinPlantFamily()` en plantFamily.ts. */
  plantFamily?: PlantFamily
  /** Cambia en cada selección externa (tarjeta, lista…) para re-enfocar la cámara aunque la pieza ya estuviera elegida. */
  focusNonce?: number
  /** Visor más bajo (Resumen). */
  compact?: boolean
  /** Fuerza la alternativa SVG (p. ej. si el usuario eligió la vista 2D). */
  forceFallback?: boolean
}

class Boundary extends Component<{ onError: (e: Error) => void; fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override componentDidCatch(error: Error, _info: ErrorInfo) { this.props.onError(error) }
  override render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export function FallbackNotice({ reason, onRetry }: { reason: string; onRetry?: () => void }) {
  return (
    <div role="status" data-testid="twin3d-fallback" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn">
      <AlertTriangle className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{reason} Se muestra el esquema 2D del montaje, que refleja los mismos estados reportados.</span>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}><RotateCw className="size-3.5" aria-hidden />Reintentar 3D</Button>}
    </div>
  )
}

export function DigitalTwin3D({ model, selected, onSelect, simulatedLabel, autoFocus, className, forceFallback, plantFamily, focusNonce, compact }: DigitalTwin3DProps) {
  const [webgl] = useState(() => detectWebGL())
  const [failure, setFailure] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const lost = useCallback(() => setFailure('Se perdió el contexto gráfico (WebGL) del navegador.'), [])
  const failed = useCallback((e: Error) => setFailure(`No se pudo iniciar la escena 3D (${e.message || 'error desconocido'}).`), [])

  const svg = <DigitalTwin model={model} selected={selected} onSelect={onSelect} />
  if (forceFallback) return svg
  const reason = !webgl ? 'Este navegador o dispositivo no ofrece WebGL.' : failure
  if (reason) {
    return (
      <div data-testid="twin3d-fallback-wrap">
        <FallbackNotice reason={reason} onRetry={webgl ? () => { setFailure(null); setAttempt((a) => a + 1) } : undefined} />
        {svg}
      </div>
    )
  }
  return (
    <Boundary key={attempt} onError={failed} fallback={svg}>
      <Suspense fallback={<Skeleton className={compact ? 'h-[22rem] w-full sm:h-[28rem]' : 'h-[30rem] w-full'} />}>
        <TwinViewer3D model={model} selected={selected} onSelect={onSelect} simulatedLabel={simulatedLabel} autoFocus={autoFocus} className={className} onContextLost={lost} plantFamily={plantFamily} focusNonce={focusNonce} compact={compact} />
      </Suspense>
    </Boundary>
  )
}
