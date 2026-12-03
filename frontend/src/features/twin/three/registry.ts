/** Registro de piezas 3D: id estable → metadatos de escena (etiqueta, ancla, enfoque, desplazamiento de la vista
 *  explosionada y, opcionalmente, un modelo GLB que sustituya a la geometría procedural).
 *
 *  Es DATOS puros: se prueba sin WebGL. Para sustituir una pieza por un GLB real basta con añadir su ruta en
 *  `GLB_MODELS` (ver `GlbModel.tsx`): el componente prefiere el GLB y, si falla la carga, vuelve a la geometría procedural.
 */
import type { TwinComponentId } from '../twinModel'
import type { V3 } from './layout'

export interface PartSpec {
  id: TwinComponentId
  /** Etiqueta corta visible en la escena. */
  short: string
  /** Punto (mundo, sin explosión) donde se ancla la etiqueta. */
  anchor: V3
  /** Punto que se encuadra al seleccionar y distancia de la cámara. */
  focus: { center: V3; distance: number }
  /** Desplazamiento (unidades de escena) en la vista explosionada. */
  explode: V3
  /** Carcasa que se vuelve transparente en la vista de carcasas transparentes. */
  shell?: boolean
  /** Ubicación aproximada (no confirmada en las fotografías). */
  approximate?: boolean
  /** Dentro de una carcasa (solo se ve con carcasas transparentes o explosionada). */
  inside?: boolean
}

export const PARTS: Record<TwinComponentId, PartSpec> = {
  base: { id: 'base', short: 'Base', anchor: [-6.6, 0.15, 4.9], focus: { center: [0, 0.5, 0], distance: 21 }, explode: [0, -1.8, 0] },
  bandeja: { id: 'bandeja', short: 'Bandeja', anchor: [3.6, 1.1, 4.9], focus: { center: [0, 0.8, 2.7], distance: 12 }, explode: [0, 0.4, 2.4] },
  planta: { id: 'planta', short: 'Matera y planta (aprox.)', anchor: [-0.9, 4.7, 2.7], focus: { center: [-0.9, 2.8, 2.7], distance: 9 }, explode: [0, 3.6, 2.4], approximate: true },
  sustrato: { id: 'sustrato', short: 'Humedad del suelo', anchor: [-1.7, 3.9, 3.35], focus: { center: [-1.5, 2.4, 3.2], distance: 7 }, explode: [2.2, 3.8, 3.0] },
  tanque: { id: 'tanque', short: 'Caja del tanque', anchor: [3.0, 0.9, -1.35], focus: { center: [3, 1.8, -3.1], distance: 10 }, explode: [2.0, 1.0, -2.0], shell: true },
  ultrasonico: { id: 'ultrasonico', short: 'HC-SR04', anchor: [1.9, 4.5, -3.3], focus: { center: [1.9, 3.8, -3.2], distance: 7 }, explode: [2.0, 3.4, -2.0] },
  bomba: { id: 'bomba', short: 'Bomba (interior, aprox.)', anchor: [3.4, 1.5, -3.1], focus: { center: [3.4, 1.5, -3.1], distance: 8 }, explode: [3.0, 2.6, 0.8], inside: true, approximate: true },
  manguera: { id: 'manguera', short: 'Manguera', anchor: [4.4, 6.2, -2.1], focus: { center: [1.6, 6.0, -0.2], distance: 13 }, explode: [1.4, 2.4, -0.6] },
  dht11: { id: 'dht11', short: 'DHT11 (aprox.)', anchor: [5.05, 2.4, 2.7], focus: { center: [5, 1.4, 2.7], distance: 7 }, explode: [3.0, 0.8, 2.0], approximate: true },
  ldr: { id: 'ldr', short: 'LDR (aprox.)', anchor: [-5.3, 5.7, 2.7], focus: { center: [-5.4, 4.2, 3.2], distance: 8 }, explode: [-4.0, 1.6, 2.6], approximate: true },
  iluminacion: { id: 'iluminacion', short: 'Iluminación (aprox.)', anchor: [-1.4, 8.9, 2.7], focus: { center: [-1.0, 7.4, 2.7], distance: 10 }, explode: [-2.2, 3.0, 0.6], approximate: true },
  leds: { id: 'leds', short: 'LED', anchor: [-4.0, 3.5, -3.1], focus: { center: [-4.0, 3.0, -3.1], distance: 6 }, explode: [-2.2, 3.0, -2.0] },
  buzzer: { id: 'buzzer', short: 'Buzzer', anchor: [-1.8, 3.9, -3.1], focus: { center: [-1.8, 3.1, -3.1], distance: 6 }, explode: [-0.8, 3.2, -2.0] },
  esp32: { id: 'esp32', short: 'ESP32 (interior, aprox.)', anchor: [-2.8, 1.6, -3.1], focus: { center: [-2.8, 1.2, -3.1], distance: 7 }, explode: [-1.6, 4.4, -1.2], inside: true, approximate: true },
  caja: { id: 'caja', short: 'Caja de circuitos', anchor: [-5.2, 2.2, -3.1], focus: { center: [-2.8, 1.5, -3.1], distance: 9 }, explode: [-1.6, 1.0, -2.0], shell: true },
  rele: { id: 'rele', short: 'Módulo de relés', anchor: [-4.3, 0.9, -0.4], focus: { center: [-2.8, 0.6, -0.4], distance: 6 }, explode: [-3.4, 1.4, 1.0] },
  columna: { id: 'columna', short: 'Columna y brazo', anchor: [-6.2, 3.2, 3.9], focus: { center: [-4.5, 5.2, 2.7], distance: 14 }, explode: [-3.0, 0.6, 0.6] },
}

export const PART_IDS = Object.keys(PARTS) as TwinComponentId[]

/** Desplazamiento de una pieza para una explosión parcial `t` ∈ [0, 1]. */
export const explodeOffset = (id: TwinComponentId, t: number): V3 => {
  const [x, y, z] = PARTS[id].explode
  return [x * t, y * t, z * t]
}

/** Vía de sustitución por modelos GLB/GLTF reales: `id → ruta pública` (p. ej. `/models/esp32.glb`).
 *  Vacío a propósito: hoy no existen modelos externos y todo es geometría procedural. */
export const GLB_MODELS: Partial<Record<TwinComponentId, string>> = {}

/** Ruta del GLB de una pieza (si existe en el registro), respetando la base de despliegue de Vite. */
export function glbFor(id: TwinComponentId, registry: Partial<Record<TwinComponentId, string>> = GLB_MODELS, base = '/'): string | undefined {
  const p = registry[id]
  if (!p) return undefined
  return /^(https?:)?\/\//.test(p) ? p : `${base.replace(/\/$/, '')}/${p.replace(/^\//, '')}`
}
