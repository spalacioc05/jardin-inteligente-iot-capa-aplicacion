import { describe, expect, it } from 'vitest'
import { DEFAULT_VIEW, fitFactor, focusPose, scalePose, VIEW_IDS, VIEWS, type CameraPose } from './cameraViews'
import { PART_IDS, PARTS, explodeOffset } from './registry'

const dist = (p: CameraPose) => Math.hypot(p.position[0] - p.target[0], p.position[1] - p.target[1], p.position[2] - p.target[2])

describe('gemelo 3D · vistas de cámara', () => {
  it('define las cuatro vistas pedidas y la isométrica es la predeterminada', () => {
    expect(VIEW_IDS).toEqual(['iso', 'front', 'top', 'side'])
    expect(DEFAULT_VIEW).toBe('iso')
  })

  it('cada vista mira desde el lado correcto', () => {
    const rel = (id: keyof typeof VIEWS): [number, number, number] => { const { position: p, target: t } = VIEWS[id]; return [p[0] - t[0], p[1] - t[1], p[2] - t[2]] }
    const [fx, , fz] = rel('front'); expect(fz).toBeGreaterThan(Math.abs(fx) * 10)
    const [sx, , sz] = rel('side'); expect(sx).toBeGreaterThan(Math.abs(sz) * 10)
    const [, ty] = rel('top'); expect(ty).toBeGreaterThan(20)
    const [ix, iy, iz] = rel('iso'); expect(ix > 0 && iy > 0 && iz > 0).toBe(true)
    // la vista superior no es exactamente vertical (evita el vector «arriba» degenerado)
    expect(Math.abs(rel('top')[2])).toBeGreaterThan(0)
  })

  it('el enfoque de una pieza mantiene la dirección de observación y encuadra su centro', () => {
    const cur = VIEWS.iso
    for (const id of PART_IDS) {
      const p = focusPose(id, cur.position, cur.target)
      expect(p.target).toEqual([...PARTS[id].focus.center])
      const a = cur.position.map((v, i) => v - cur.target[i]!)
      const b = p.position.map((v, i) => v - p.target[i]!)
      const cos = (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / (Math.hypot(...a) * Math.hypot(...b))
      expect(cos, id).toBeCloseTo(1, 6)
      expect(dist(p), id).toBeGreaterThan(PARTS[id].focus.distance)
    }
  })

  it('con la vista explosionada el enfoque sigue a la pieza desplazada y se aleja un poco más', () => {
    const cur = VIEWS.front
    const n = focusPose('esp32', cur.position, cur.target, 0)
    const e = focusPose('esp32', cur.position, cur.target, 1)
    const off = explodeOffset('esp32', 1)
    expect(e.target[1]).toBeCloseTo(n.target[1] + off[1])
    expect(dist(e)).toBeGreaterThan(dist(n))
  })

  it('si la dirección actual es degenerada usa una dirección por defecto finita', () => {
    const p = focusPose('buzzer', [1, 1, 1], [1, 1, 1])
    expect(p.position.every(Number.isFinite)).toBe(true)
  })

  it('en visores estrechos la cámara se aleja (acotado) y en anchos no cambia', () => {
    expect(fitFactor(2.5)).toBe(1)
    expect(fitFactor(1)).toBeGreaterThan(1)
    expect(fitFactor(0.2)).toBe(2.4)
    expect(fitFactor(0)).toBe(1)
    const s = scalePose(VIEWS.iso, 2)
    expect(dist(s)).toBeCloseTo(dist(VIEWS.iso) * 2)
    expect(s.target).toEqual(VIEWS.iso.target)
  })
})
