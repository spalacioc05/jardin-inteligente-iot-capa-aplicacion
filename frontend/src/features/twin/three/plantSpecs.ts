/** Especificaciones PURAS (sin WebGL) de las plantas estilizadas del gemelo: tallos y hojas por familia.
 *  Son representaciones estilizadas, no reconstrucciones botánicas exactas. Deterministas (semilla fija).
 *  Origen local: la superficie del sustrato en el centro de la matera; +Y arriba. */
import type { PlantFamily } from '../plantFamily'
import { rng } from './textures'
import type { V3 } from './layout'

/** Tipo de hoja → qué geometría usa el visor. */
export type LeafKind = 'barquita' | 'lanza' | 'ancha' | 'ovalo' | 'monticulo'
export interface StemSpec { points: V3[]; radius: number }
export interface LeafSpec {
  kind: LeafKind
  pos: V3
  /** Giro alrededor de Y (rad) y cabeceo hacia fuera (rad). */
  yaw: number
  pitch: number
  scale: number
  /** 0 = verde · 1 = morado (se mezcla en el color de instancia). */
  purple: number
}
export interface PlantSpec { family: PlantFamily; stems: StemSpec[]; leaves: LeafSpec[]; kinds: LeafKind[]; /** radio máximo alcanzado (comprobar que cabe en la bandeja) */ reach: number; height: number }

/** Punto de una curva de Hermite cúbica simple entre puntos (Catmull-Rom uniforme). */
function catmull(p: V3[], t: number): V3 {
  const n = p.length - 1
  const f = Math.min(Math.max(t, 0), 1) * n
  const i = Math.min(Math.floor(f), n - 1)
  const u = f - i
  const g = (k: number) => p[Math.min(Math.max(k, 0), n)]!
  const a = g(i - 1), b = g(i), c = g(i + 1), d = g(i + 2)
  const q = (j: 0 | 1 | 2) => 0.5 * (2 * b[j] + (-a[j] + c[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (-a[j] + 3 * b[j] - 3 * c[j] + d[j]) * u * u * u)
  return [q(0), q(1), q(2)]
}

function finish(family: PlantFamily, stems: StemSpec[], leaves: LeafSpec[]): PlantSpec {
  let reach = 0, height = 0
  for (const s of stems) for (const p of s.points) { reach = Math.max(reach, Math.hypot(p[0], p[2])); height = Math.max(height, p[1]) }
  for (const l of leaves) { reach = Math.max(reach, Math.hypot(l.pos[0], l.pos[2])); height = Math.max(height, l.pos[1]) }
  return { family, stems, leaves, kinds: [...new Set(leaves.map((l) => l.kind))], reach, height }
}

/** Rastrera: masa de tallos que suben, se arquean fuera de la matera y dejan caer algún tallo sobre el borde.
 *  Hojas pequeñas, carnosas y cóncavas (en forma de barquita), verdes con matiz morado. */
function rastrera(potR: number): PlantSpec {
  const r = rng(11)
  const stems: StemSpec[] = [], leaves: LeafSpec[] = []
  const N = 34
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + r() * 0.5
    const drape = i % 5 === 0 // algunos tallos caen sobre el borde de la matera
    const rise = drape ? 0.5 + r() * 0.5 : 0.7 + r() * 0.9
    const out = drape ? potR + 0.5 + r() * 0.4 : 0.35 + r() * (potR * 0.8)
    const c = (k: number) => [Math.cos(a) * k, Math.sin(a) * k] as const
    const pts: V3[] = drape
      ? [[0, 0, 0], [c(0.2)[0], rise * 0.7, c(0.2)[1]], [c(potR * 0.85)[0], rise, c(potR * 0.85)[1]], [c(out)[0], rise * 0.35, c(out)[1]], [c(out + 0.15)[0], -0.5 - r() * 0.5, c(out + 0.15)[1]]]
      : [[0, 0, 0], [c(0.1 + r() * 0.2)[0], rise * 0.55, c(0.1 + r() * 0.2)[1]], [c(out * 0.6)[0], rise, c(out * 0.6)[1]], [c(out)[0], rise * 0.78 + r() * 0.15, c(out)[1]]]
    stems.push({ points: pts, radius: 0.04 })
    const nLeaf = 13 + Math.floor(r() * 5)
    for (let k = 1; k <= nLeaf; k++) {
      const t = k / (nLeaf + 0.5)
      const p = catmull(pts, t)
      const side = k % 2 ? 1 : -1
      leaves.push({ kind: 'barquita', pos: [p[0], p[1], p[2]], yaw: a + side * (0.9 + r() * 0.8), pitch: 0.95 + r() * 0.5, scale: (1 - t * 0.3) * (1.05 + r() * 0.5), purple: Math.min(1, 0.15 + r() * 0.75) })
    }
  }
  return finish('rastrera', stems, leaves)
}

/** Roseta: anillos concéntricos de hojas gruesas y puntiagudas. */
function roseta(): PlantSpec {
  const r = rng(3)
  const leaves: LeafSpec[] = []
  const rings = [{ n: 14, pitch: 1.15, s: 1.0, y: 0.1 }, { n: 10, pitch: 0.85, s: 0.85, y: 0.25 }, { n: 7, pitch: 0.55, s: 0.65, y: 0.4 }, { n: 4, pitch: 0.25, s: 0.45, y: 0.5 }]
  rings.forEach((ring, ri) => { for (let i = 0; i < ring.n; i++) leaves.push({ kind: 'lanza', pos: [0, ring.y, 0], yaw: (i / ring.n) * Math.PI * 2 + ri * 0.4 + r() * 0.1, pitch: ring.pitch, scale: ring.s * (0.9 + r() * 0.2), purple: 0.1 + ri * 0.05 }) })
  return finish('suculenta_roseta', [], leaves)
}

/** Hoja gruesa: unos pocos tallos cortos y robustos con pares de hojas ovaladas y carnosas. */
function hojaGruesa(): PlantSpec {
  const r = rng(5)
  const stems: StemSpec[] = [], leaves: LeafSpec[] = []
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4, d = i === 0 ? 0 : 0.45
    const x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.9 + r() * 0.7
    stems.push({ points: [[x, 0, z], [x + Math.cos(a) * 0.1, h * 0.5, z + Math.sin(a) * 0.1], [x + Math.cos(a) * 0.15, h, z + Math.sin(a) * 0.15]], radius: 0.07 })
    for (let k = 1; k <= 4; k++) for (const side of [0, Math.PI]) leaves.push({ kind: 'ovalo', pos: [x, (h * k) / 4.2, z], yaw: a + side + k * 0.9, pitch: 0.6 - k * 0.08, scale: 1 - k * 0.1, purple: 0 })
  }
  return finish('suculenta_hoja_gruesa', stems, leaves)
}

/** Interior: pocos tallos erguidos con hojas anchas y ovaladas. */
function interior(): PlantSpec {
  const r = rng(9)
  const stems: StemSpec[] = [], leaves: LeafSpec[] = []
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, d = 0.3 + r() * 0.3, h = 1.5 + r() * 1.2
    const pts: V3[] = [[0, 0, 0], [Math.cos(a) * d * 0.5, h * 0.5, Math.sin(a) * d * 0.5], [Math.cos(a) * d, h, Math.sin(a) * d]]
    stems.push({ points: pts, radius: 0.05 })
    for (let k = 2; k <= 5; k++) { const p = catmull(pts, k / 5.2); leaves.push({ kind: 'ancha', pos: [p[0], p[1], p[2]], yaw: a + k * 2.1, pitch: 0.5 + r() * 0.3, scale: 0.9 + r() * 0.3, purple: 0 }) }
  }
  return finish('interior', stems, leaves)
}

/** Desconocida: un montículo neutro; no sugiere ninguna especie. */
function desconocida(): PlantSpec {
  const leaves: LeafSpec[] = [{ kind: 'monticulo', pos: [0, 0.35, 0], yaw: 0, pitch: 0, scale: 1, purple: 0 }]
  return finish('desconocida', [], leaves)
}

export function buildPlant(family: PlantFamily, potTopRadius = 1.15): PlantSpec {
  switch (family) {
    case 'rastrera': return rastrera(potTopRadius)
    case 'suculenta_roseta': return roseta()
    case 'suculenta_hoja_gruesa': return hojaGruesa()
    case 'interior': return interior()
    default: return desconocida()
  }
}
