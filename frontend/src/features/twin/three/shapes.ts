/** Geometrías programáticas reutilizables (funciones puras que devuelven `BufferGeometry`). */
import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, LatheGeometry, Path, Shape, Vector2 } from 'three'
import { COLUMN } from './layout'

/** Rectángulo redondeado en el plano XY, centrado en el origen. */
export function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape()
  const x = -w / 2, y = -h / 2
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r)
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y)
  return s
}

/** Ranura (rectángulo con extremos semicirculares) centrada en (cx, cy) como agujero de una forma. */
export function slotPath(cx: number, cy: number, len: number, width: number): Path {
  const p = new Path(), r = width / 2, x0 = cx - len / 2 + r, x1 = cx + len / 2 - r
  p.moveTo(x0, cy - r)
  p.lineTo(x1, cy - r)
  p.absarc(x1, cy, r, -Math.PI / 2, Math.PI / 2, false)
  p.lineTo(x0, cy + r)
  p.absarc(x0, cy, r, Math.PI / 2, (3 * Math.PI) / 2, false)
  return p
}

/** Perfil de la columna: tramo vertical que gira con una esquina superior curva hacia el brazo horizontal.
 *  Origen en la esquina inferior externa; el extremo del tramo curvo queda en x = `reach`. */
export function columnProfile(reach: number, height = COLUMN.h, width = COLUMN.w, armT = 0.5, outerR = 1.5): Shape {
  const s = new Shape()
  const hole = 0.35
  s.moveTo(0, 0)
  s.lineTo(width, 0)
  s.lineTo(width, height - armT - hole)
  s.quadraticCurveTo(width, height - armT, width + hole, height - armT) // esquina interior redondeada
  s.lineTo(reach, height - armT)
  s.lineTo(reach, height)
  s.lineTo(outerR, height)
  s.quadraticCurveTo(0, height, 0, height - outerR) // esquina exterior curva
  s.lineTo(0, 0)
  return s
}

/** Extrusión con bisel centrada en z (para que el grosor quede simétrico respecto al plano medio). */
export function bevelExtrude(shape: Shape, depth: number, bevel = 0.1): ExtrudeGeometry {
  const g = new ExtrudeGeometry(shape, { depth: Math.max(depth - 2 * bevel, 0.01), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 18 })
  g.translate(0, 0, -(depth - 2 * bevel) / 2)
  return g
}

/** Matera de terracota: cuerpo cónico con labio engrosado, de revolución. */
export function potGeometry(h: number, rBottom: number, rTop: number): LatheGeometry {
  const pts = [
    new Vector2(0.001, 0), new Vector2(rBottom - 0.06, 0), new Vector2(rBottom, 0.05),
    new Vector2(rTop - 0.12, h - 0.34), new Vector2(rTop + 0.02, h - 0.3), // transición al labio
    new Vector2(rTop + 0.2, h - 0.26), new Vector2(rTop + 0.22, h - 0.04), new Vector2(rTop + 0.16, h),
    new Vector2(rTop + 0.05, h), new Vector2(rTop - 0.04, h - 0.18), // borde interior
    new Vector2(rTop - 0.1, h - 0.3), new Vector2(0.001, h - 0.3),
  ]
  return new LatheGeometry(pts, 40)
}

export interface LeafOpts { length: number; width: number; droop: number; fold?: number; segments?: number }
/** Hoja orgánica: arco con perfil de anchura (punta y base afiladas) y pliegue por la nervadura central.
 *  Nace en el origen apuntando hacia +Y y se curva hacia +X. UV: u a lo ancho, v a lo largo. */
export function leafGeometry({ length, width, droop, fold = 0.35, segments = 14 }: LeafOpts): BufferGeometry {
  const rows = segments, cols = 6
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  const d = Math.abs(droop) < 1e-3 ? 1e-3 : droop
  for (let i = 0; i <= rows; i++) {
    const u = i / rows
    const phi = d * u
    const px = (length * (1 - Math.cos(phi))) / d
    const py = (length * Math.sin(phi)) / d
    const half = (width / 2) * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.75)), 0.85) * (1 - 0.2 * u)
    const nx = Math.cos(phi), ny = -Math.sin(phi)
    for (let j = 0; j <= cols; j++) {
      const v = (j / cols) * 2 - 1
      const off = -Math.abs(v) * fold * half
      pos.push(px + nx * off, py + ny * off, v * half)
      uv.push(j / cols, u)
    }
  }
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, e = c + 1
    idx.push(a, c, b, b, c, e)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Matera cónica con estrías horizontales finas (impresa en 3D), de revolución. `ridges` = número de estrías. */
export function ridgedPotGeometry(h: number, rBottom: number, rTop: number, ridges = 11): LatheGeometry {
  const pts: Vector2[] = [new Vector2(0.001, 0), new Vector2(rBottom - 0.08, 0), new Vector2(rBottom - 0.02, 0.04)]
  const bodyH = h - 0.16, steps = ridges * 6
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const r = rBottom + (rTop - rBottom) * u
    // cada estría es una pequeña acanaladura: perfil seno entre crestas
    pts.push(new Vector2(r + Math.sin(u * ridges * Math.PI * 2) * 0.028, 0.04 + bodyH * u))
  }
  pts.push(new Vector2(rTop + 0.07, h - 0.1), new Vector2(rTop + 0.05, h), new Vector2(rTop - 0.06, h), new Vector2(rTop - 0.1, h - 0.14), new Vector2(0.001, h - 0.14))
  return new LatheGeometry(pts, 48)
}

/** Hoja de barquita: pequeña, carnosa y cóncava (pliegue fuerte por la nervadura, punta curvada). */
export const boatLeafGeometry = () => leafGeometry({ length: 0.34, width: 0.2, droop: 1.3, fold: 1.1, segments: 7 })
/** Hoja gruesa puntiaguda de roseta. */
export const bladeLeafGeometry = () => leafGeometry({ length: 1.3, width: 0.42, droop: 0.5, fold: 0.7, segments: 8 })
/** Hoja ancha de interior. */
export const broadLeafGeometry = () => leafGeometry({ length: 1.0, width: 0.72, droop: 0.7, fold: 0.25, segments: 8 })
