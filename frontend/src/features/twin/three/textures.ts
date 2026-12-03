/** Texturas procedurales ligeras (canvas 2D, sin archivos ni descargas). Deterministas: misma semilla ⇒ mismo resultado. */
import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from 'three'

/** PRNG pequeño (mulberry32) para que las texturas sean reproducibles. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function make(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb: boolean, repeat?: [number, number]): Texture {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d')
  if (g) draw(g, w, h)
  const t = new CanvasTexture(c)
  if (srgb) t.colorSpace = SRGBColorSpace
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.anisotropy = 4
  if (repeat) t.repeat.set(repeat[0], repeat[1])
  return t
}

/** Líneas de capa de una impresión 3D: relieve horizontal sutil (para `bumpMap`). */
export const layerLinesTexture = () => make(32, 128, (g, w, h) => {
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h)
  const step = 4
  for (let y = 0; y < h; y += step) { g.fillStyle = '#9a9a9a'; g.fillRect(0, y, w, 2) }
}, false, [1, 6])

/** Moteado de la terracota. */
export const terracottaTexture = () => make(128, 128, (g, w, h) => {
  const r = rng(7)
  g.fillStyle = '#c0683c'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 700; i++) {
    const v = r()
    g.fillStyle = v > 0.5 ? 'rgba(255,200,150,0.10)' : 'rgba(80,30,10,0.12)'
    g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 2)
  }
  // banda de degradado: el borde del labio queda un poco más claro
  const grad = g.createLinearGradient(0, 0, 0, h)
  grad.addColorStop(0, 'rgba(255,255,255,0.08)'); grad.addColorStop(1, 'rgba(0,0,0,0.10)')
  g.fillStyle = grad; g.fillRect(0, 0, w, h)
}, true, [3, 1])

/** Ruido de la tierra (se tiñe con `color` según la humedad relativa). */
export const soilTexture = () => make(128, 128, (g, w, h) => {
  const r = rng(21)
  g.fillStyle = '#c9c9c9'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 1400; i++) {
    const v = 90 + Math.floor(r() * 150)
    g.fillStyle = `rgb(${v},${v},${v})`
    g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3)
  }
}, true, [2, 2])

/** Placa de circuito con pistas ortogonales, vías y serigrafía (para `map`). */
export function pcbTexture(base: string, trace: string, seed = 3): Texture {
  return make(256, 256, (g, w, h) => {
    const r = rng(seed)
    g.fillStyle = base; g.fillRect(0, 0, w, h)
    g.strokeStyle = trace; g.lineWidth = 1.6; g.lineCap = 'round'; g.lineJoin = 'round'
    for (let i = 0; i < 46; i++) {
      let x = Math.floor(r() * 32) * 8, y = Math.floor(r() * 32) * 8
      g.beginPath(); g.moveTo(x, y)
      const segs = 2 + Math.floor(r() * 3)
      for (let s = 0; s < segs; s++) {
        const dx = (Math.floor(r() * 6) - 2) * 8, dy = (Math.floor(r() * 6) - 2) * 8
        if (r() > 0.5) x += dx; else y += dy
        g.lineTo(x, y)
        if (r() > 0.6) { x += dx ? 0 : 10; g.lineTo(x, y + 10); y += 10 }
      }
      g.stroke()
      g.fillStyle = trace; g.beginPath(); g.arc(x, y, 2.2, 0, Math.PI * 2); g.fill()
    }
    g.fillStyle = 'rgba(255,255,255,0.16)'
    for (let i = 0; i < 26; i++) g.fillRect(r() * w, r() * h, 6 + r() * 10, 1.4)
  }, true)
}

/** Trama diagonal (para `alphaMap`): estado DESCONOCIDO = pieza con rayado, nunca «apagada». */
export const hatchTexture = () => make(64, 64, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h)
  g.strokeStyle = '#fff'; g.lineWidth = 9
  for (let k = -h; k < w + h; k += 22) { g.beginPath(); g.moveTo(k, h); g.lineTo(k + h, 0); g.stroke() }
}, false, [2, 2])

/** Hoja con nervadura central y nervios secundarios (para `map`). */
export const leafTexture = () => make(128, 256, (g, w, h) => {
  const grad = g.createLinearGradient(0, 0, w, 0)
  grad.addColorStop(0, '#3f8f3f'); grad.addColorStop(0.5, '#58ad4d'); grad.addColorStop(1, '#3f8f3f')
  g.fillStyle = grad; g.fillRect(0, 0, w, h)
  g.strokeStyle = 'rgba(210,240,180,0.55)'; g.lineWidth = 3
  g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke()
  g.lineWidth = 1.4; g.strokeStyle = 'rgba(210,240,180,0.35)'
  for (let y = 14; y < h; y += 18) {
    g.beginPath(); g.moveTo(w / 2, y); g.lineTo(6, y - 30); g.moveTo(w / 2, y); g.lineTo(w - 6, y - 30); g.stroke()
  }
}, true)

/** Resplandor radial blanco → transparente (se tiñe con el color del material): halo de la iluminación. */
export const glowTexture = () => make(128, 128, (g, w, h) => {
  const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,0.45)'); grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.clearRect(0, 0, w, h); g.fillStyle = grad; g.fillRect(0, 0, w, h)
}, true)
