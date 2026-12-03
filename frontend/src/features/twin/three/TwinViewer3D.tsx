/** Visor 3D interactivo del gemelo digital (chunk `three`, se carga de forma diferida). Recibe el MISMO `TwinModel` que el gemelo SVG.
 *
 *  Contrato de observación (pruebas E2E): el contenedor expone `data-ready`, `data-view`, `data-exploded`, `data-ghost`,
 *  `data-labels`, `data-selected` y los estados visuales derivados (`data-light-on`, `data-pump-on`, `data-led`, `data-buzzer`…). */
import { Canvas, useFrame, useThree, type RootState } from '@react-three/fiber'
import { Box, Eye, EyeOff, Layers, Maximize2, Minimize2, RotateCcw, Tag, Unplug } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Vector3 } from 'three'
import { cn } from '@/lib/cn'
import { useTheme } from '@/hooks/useTheme'
import type { TwinComponentId, TwinModel } from '../twinModel'
import { deriveVisuals, twinDataAttributes } from '../twinVisuals'
import { useFullscreen } from '../useFullscreen'
import { DEFAULT_VIEW, VIEW_IDS, VIEW_LABEL, VIEWS, type ViewId } from './cameraViews'
import type { CameraCommand } from './CameraController'
import { explodeOffset, PARTS } from './registry'
import { LabelLayer, type LabelRefs } from './LabelLayer'
import { Scene } from './Scene'

export interface DigitalTwin3DViewerProps {
  model: TwinModel
  selected: TwinComponentId | null
  onSelect: (id: TwinComponentId) => void
  /** Rótulo permanente dentro del visor (p. ej. «SIMULADO»). Por defecto, «SIMULADO» si el modelo es simulado. */
  simulatedLabel?: string
  /** Enfoca la cámara en la pieza al seleccionarla (por defecto, sí). */
  autoFocus?: boolean
  className?: string
  /** Se invoca cuando el contexto WebGL se pierde (el contenedor pasa al gemelo SVG). */
  onContextLost?: () => void
  /** Se invoca tras el primer fotograma. */
  onReady?: () => void
}

/** Señal de «primer fotograma renderizado». */
function ReadySignal({ onReady }: { onReady: () => void }) {
  const done = useRef(false)
  useFrame(() => { if (!done.current) { done.current = true; onReady() } })
  return null
}
/** Entrega el estado de R3F al exterior (proyección de piezas para las pruebas). */
function StoreProbe({ onStore }: { onStore: (s: RootState) => void }) {
  const get = useThree((s) => s.get)
  useEffect(() => { onStore(get()) }, [get, onStore])
  return null
}

const BTN = 'inline-flex min-h-11 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors sm:min-h-9 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

function ToolButton({ label, short, icon, pressed, onClick, testId }: { label: string; short?: string; icon?: React.ReactNode; pressed?: boolean; onClick: () => void; testId: string }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} data-testid={testId} onClick={onClick}
      className={cn(BTN, pressed ? 'border-accent bg-ok-soft text-ink' : 'border-line bg-surface text-ink hover:bg-surface-2')}>
      {icon}<span>{short ?? label}</span>
    </button>
  )
}

export default function TwinViewer3D({ model, selected, onSelect, simulatedLabel, autoFocus = true, className, onContextLost, onReady }: DigitalTwin3DViewerProps) {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  const wrapRef = useRef<HTMLDivElement>(null)
  const fs = useFullscreen(wrapRef)
  const [ready, setReady] = useState(false)
  const [view, setView] = useState<ViewId | 'libre' | 'enfoque'>(DEFAULT_VIEW)
  const [exploded, setExploded] = useState(false)
  const [ghost, setGhost] = useState(false)
  const [labels, setLabels] = useState(true)
  const [hovered, setHovered] = useState<TwinComponentId | null>(null)
  const [command, setCommand] = useState<CameraCommand | null>(null)
  const [active, setActive] = useState(true)
  const nonce = useRef(0)
  const store = useRef<RootState | null>(null)
  const labelRefs: LabelRefs = useRef({})
  const vis = useMemo(() => deriveVisuals(model), [model])
  const sim = simulatedLabel ?? (model.simulated ? 'SIMULADO' : undefined)

  // pausa el renderizado si la pestaña o el visor no están visibles
  useEffect(() => {
    const el = wrapRef.current
    let inView = true
    const upd = () => setActive(inView && !document.hidden)
    const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([e]) => { inView = e?.isIntersecting ?? true; upd() }) : null
    if (el) io?.observe(el)
    document.addEventListener('visibilitychange', upd)
    return () => { io?.disconnect(); document.removeEventListener('visibilitychange', upd) }
  }, [])
  useEffect(() => { if (active) store.current?.invalidate() }, [active])

  const goView = useCallback((id: ViewId) => { setView(id); setCommand({ kind: 'view', id, nonce: ++nonce.current }) }, [])
  const focus = useCallback((id: TwinComponentId, ex = exploded) => { setView('enfoque'); setCommand({ kind: 'focus', id, explode: ex ? 1 : 0, nonce: ++nonce.current }) }, [exploded])
  // la cámara sigue a la selección venga de donde venga (clic en la escena, etiqueta o lista accesible); no enfoca al montar
  const prevSelected = useRef(selected)
  useEffect(() => {
    if (selected && selected !== prevSelected.current && autoFocus) focus(selected)
    prevSelected.current = selected
  }, [selected, autoFocus, focus])
  const select = onSelect
  const reset = useCallback(() => { goView(DEFAULT_VIEW); setExploded(false); setGhost(false) }, [goView])
  // la vista explosionada aleja la cámara para que se vean todas las piezas separadas; al volver se recupera la isométrica
  const toggleExplode = useCallback(() => {
    const n = !exploded
    setExploded(n)
    setView(DEFAULT_VIEW)
    setCommand({ kind: 'view', id: DEFAULT_VIEW, zoomOut: n ? 1.32 : 1, nonce: ++nonce.current })
  }, [exploded])
  const markReady = useCallback(() => { setReady(true); onReady?.() }, [onReady])

  // gancho de prueba determinista: solo en desarrollo o con la marca explícita de pruebas (nunca en producción por defecto)
  useEffect(() => {
    const enabled = import.meta.env.DEV || localStorage.getItem('jardin.e2e') === '1'
    if (!enabled) return
    const api = {
      select, setView: goView, setExploded, setGhost, setLabels, reset,
      /** Coordenadas de pantalla (px del documento) del centro de una pieza: permite hacer clic real sobre el lienzo. */
      project(id: TwinComponentId) {
        const s = store.current, el = s?.gl.domElement
        if (!s || !el) return null
        const c = PARTS[id].focus.center
        const o = explodeOffset(id, (s.scene.userData.twin as { explode?: number } | undefined)?.explode ?? 0)
        const v = new Vector3(c[0] + o[0], c[1] + o[1], c[2] + o[2]).project(s.camera)
        const r = el.getBoundingClientRect()
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
      },
      /** Estado interno de la animación y de la cámara (valores reales, no los de la interfaz). */
      snapshot() {
        const s = store.current
        if (!s) return null
        const t = (s.scene.userData.twin ?? { explode: 0, ghost: 0 }) as { explode: number; ghost: number }
        return { explode: t.explode, ghost: t.ghost, camera: [s.camera.position.x, s.camera.position.y, s.camera.position.z] as const }
      },
      loseContext() { store.current?.gl.getContext().getExtension('WEBGL_lose_context')?.loseContext() },
    }
    ;(window as unknown as { __twin3d?: typeof api }).__twin3d = api
    return () => { delete (window as unknown as { __twin3d?: typeof api }).__twin3d }
  }, [select, goView, reset])

  const hoveredInfo = hovered ? model.components[hovered] : null
  const emergency = vis.emergency
  const data = twinDataAttributes(vis)

  return (
    <div
      ref={wrapRef}
      data-testid="twin3d"
      data-ready={ready}
      data-view={view}
      data-exploded={exploded}
      data-ghost={ghost}
      data-labels={labels}
      data-selected={selected ?? ''}
      data-theme-mode={theme}
      {...data}
      className={cn('twin3d relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface', fs.active && (fs.pseudo ? 'fixed inset-0 z-50 rounded-none' : 'rounded-none'), className)}
    >
      <div role="toolbar" aria-label="Controles de la vista 3D" className="flex items-center gap-1.5 overflow-x-auto border-b border-line bg-surface-2/60 p-2 sm:flex-wrap sm:overflow-visible">
        <div role="group" aria-label="Vistas de cámara" className="flex shrink-0 gap-1.5 sm:flex-wrap">
          {VIEW_IDS.map((id) => (
            <ToolButton key={id} label={`Vista ${VIEW_LABEL[id].toLowerCase()}`} short={VIEW_LABEL[id]} pressed={view === id} onClick={() => goView(id)} testId={`twin3d-view-${id}`} />
          ))}
          <ToolButton label="Restablecer cámara" short="Restablecer" icon={<RotateCcw className="size-3.5" aria-hidden />} onClick={reset} testId="twin3d-reset" />
        </div>
        <span aria-hidden className="mx-0.5 hidden h-6 w-px shrink-0 bg-line sm:block" />
        <div role="group" aria-label="Representación" className="flex shrink-0 gap-1.5 sm:flex-wrap">
          <ToolButton label="Vista explosionada" short="Explosionada" icon={<Layers className="size-3.5" aria-hidden />} pressed={exploded} onClick={toggleExplode} testId="twin3d-explode" />
          <ToolButton label="Carcasas transparentes" short="Transparentes" icon={ghost ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />} pressed={ghost} onClick={() => setGhost((v) => !v)} testId="twin3d-ghost" />
          <ToolButton label="Mostrar etiquetas" short="Etiquetas" icon={<Tag className="size-3.5" aria-hidden />} pressed={labels} onClick={() => setLabels((v) => !v)} testId="twin3d-labels" />
          <ToolButton label={fs.active ? 'Salir de pantalla completa' : 'Pantalla completa'} short={fs.active ? 'Salir' : 'Pantalla completa'} icon={fs.active ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />} pressed={fs.active} onClick={() => void fs.toggle()} testId="twin3d-fullscreen" />
        </div>
      </div>

      <div className={cn('relative', fs.active ? 'min-h-0 flex-1' : 'h-[26rem] sm:h-[34rem]')}>
        <Canvas
          frameloop={active ? 'demand' : 'never'}
          dpr={[1, 1.75]}
          shadows="percentage"
          camera={{ position: [...VIEWS.iso.position], fov: 32, near: 0.1, far: 220 }}
          gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
          style={{ touchAction: 'none', background: 'transparent' }}
          aria-label="Escena 3D del montaje del jardín. Use los botones o la lista de componentes para explorarla con el teclado."
          onCreated={({ gl }) => {
            gl.setClearColor(0x000000, 0)
            gl.toneMappingExposure = 0.92
            const el = gl.domElement
            el.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onContextLost?.() })
          }}
        >
          <ReadySignal onReady={markReady} />
          <StoreProbe onStore={(s) => { store.current = s }} />
          <Scene model={model} selected={selected} hovered={hovered} onSelect={select} onHover={setHovered} exploded={exploded} ghost={ghost} labels={labels} dark={dark} command={command} onUserMove={() => setView('libre')} labelRefs={labelRefs} />
        </Canvas>

        <LabelLayer model={model} selected={selected} hovered={hovered} ghost={ghost} exploded={exploded} refs={labelRefs} onSelect={select} visible={labels} />

        {/* rótulo permanente de origen simulado, DENTRO del visor */}
        {sim && (
          <div data-testid="twin3d-sim-badge" role="note" className="pointer-events-none absolute left-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-full border border-sim/50 bg-sim-soft px-2.5 py-1 text-xs font-semibold tracking-wide text-sim shadow-sm">
            <span aria-hidden className="size-1.5 rounded-full bg-sim" />{sim}
            <span className="hidden font-normal sm:inline">· no representa el hardware real</span>
          </div>
        )}
        {!vis.live && (
          <div data-testid="twin3d-unknown" role="status" className="pointer-events-none absolute right-2 top-2 z-10 inline-flex max-w-[60%] items-center gap-1.5 rounded-full border border-warn/50 bg-warn-soft px-2.5 py-1 text-xs font-medium text-warn shadow-sm">
            <Unplug className="size-3.5 shrink-0" aria-hidden /><span className="truncate">Estados desconocidos · {model.reason}</span>
          </div>
        )}
        {emergency && (
          <div data-testid="twin3d-emergency" role="alert" className="pointer-events-none absolute right-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-full border border-danger/60 bg-danger-soft px-2.5 py-1 text-xs font-semibold text-danger shadow-sm">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-danger" />Emergencia del tanque (reportada)
          </div>
        )}
        <div className="pointer-events-none absolute bottom-2 left-2 right-2 z-10 flex flex-wrap items-end justify-between gap-2 text-[11px] text-ink-2">
          <span data-testid="twin3d-hint" className="rounded-md bg-surface/80 px-2 py-1 backdrop-blur">
            {hoveredInfo ? <strong className="text-ink">{hoveredInfo.name}</strong> : <><Box className="mr-1 inline size-3" aria-hidden />Arrastre para girar · rueda o pellizco para acercar · clic o toque para seleccionar</>}
          </span>
          {!ready && <span className="rounded-md bg-surface/80 px-2 py-1">Cargando escena…</span>}
        </div>
      </div>
    </div>
  )
}
