/** Vía de sustitución por modelos GLB reales: si `GLB_MODELS` declara una ruta para la pieza, se usa ese modelo;
 *  si no existe o falla la carga, se mantiene la geometría procedural (hijos). Hoy el registro está vacío. */
import { Component, lazy, Suspense, type ReactNode } from 'react'
import type { TwinComponentId } from '../twinModel'
import { GLB_MODELS, glbFor } from './registry'

class Guard extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override render() { return this.state.failed ? this.props.fallback : this.props.children }
}

// el cargador de GLTF queda en un chunk aparte: con el registro vacío no se descarga nunca
const Loaded = lazy(() => import('./GlbLoaded'))

/** Prefiere el GLB de la pieza si está registrado; si no, renderiza `children` (la geometría procedural). */
export function GlbOrProcedural({ id, children, registry = GLB_MODELS }: { id: TwinComponentId; children: ReactNode; registry?: Partial<Record<TwinComponentId, string>> }) {
  const url = glbFor(id, registry, import.meta.env.BASE_URL)
  if (!url) return <>{children}</>
  return (
    <Guard fallback={children}>
      <Suspense fallback={children}><Loaded url={url} /></Suspense>
    </Guard>
  )
}
