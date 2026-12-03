import { describe, expect, it } from 'vitest'
import { buildTwinModel, type TwinComponentId } from '../twinModel'
import { status, telemetry } from '@/test/fixtures'
import { explodeOffset, glbFor, GLB_MODELS, PART_IDS, PARTS } from './registry'

const model = buildTwinModel({ ...status({ connection: 'ONLINE', stale: false }), telemetry: telemetry() }, [])

describe('gemelo 3D · registro de piezas', () => {
  it('cada componente del modelo tiene una pieza 3D con id estable, y viceversa', () => {
    expect(new Set(PART_IDS)).toEqual(new Set(Object.keys(model.components)))
    for (const id of PART_IDS) expect(PARTS[id].id).toBe(id)
  })

  it('incluye las piezas pasivas nuevas (rele, base, bandeja, columna) sin telemetría propia', () => {
    for (const id of ['rele', 'base', 'bandeja', 'columna'] as TwinComponentId[]) {
      expect(model.components[id].passive).toBe(true)
      expect(model.components[id].value).toBeNull()
    }
  })

  it('la tabla de desplazamientos de la vista explosionada es completa, finita y separa las piezas', () => {
    for (const id of PART_IDS) {
      const o = PARTS[id].explode
      expect(o.every(Number.isFinite)).toBe(true)
      expect(Math.hypot(...o), id).toBeGreaterThan(0.5)
    }
    // las piezas interiores salen por ENCIMA de su carcasa
    expect(PARTS.esp32.explode[1]).toBeGreaterThan(PARTS.caja.explode[1])
    expect(PARTS.bomba.explode[1]).toBeGreaterThan(PARTS.tanque.explode[1])
    // la base baja
    expect(PARTS.base.explode[1]).toBeLessThan(0)
    // sin solapamientos exactos: ningún par de piezas comparte desplazamiento
    const keys = PART_IDS.map((id) => PARTS[id].explode.join(','))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('el desplazamiento escala linealmente con la fase de la animación', () => {
    expect(explodeOffset('esp32', 0).map(Math.abs)).toEqual([0, 0, 0])
    expect(explodeOffset('esp32', 1)).toEqual([...PARTS.esp32.explode])
    const half = explodeOffset('esp32', 0.5)
    expect(half[1]).toBeCloseTo(PARTS.esp32.explode[1] / 2)
  })

  it('solo las dos cajas son carcasas; ESP32 y bomba se marcan como interiores y LDR/iluminación como aproximados', () => {
    expect(PART_IDS.filter((id) => PARTS[id].shell).sort()).toEqual(['caja', 'tanque'])
    expect(PARTS.esp32.inside && PARTS.bomba.inside).toBe(true)
    expect(PARTS.ldr.approximate && PARTS.iluminacion.approximate).toBe(true)
  })

  it('vía GLB: vacía por defecto (no hay modelos externos) y resuelve rutas con la base de despliegue', () => {
    expect(Object.keys(GLB_MODELS)).toHaveLength(0)
    expect(glbFor('esp32')).toBeUndefined()
    expect(glbFor('esp32', { esp32: 'models/esp32.glb' }, '/app/')).toBe('/app/models/esp32.glb')
    expect(glbFor('bomba', { bomba: '/models/bomba.glb' }, '/')).toBe('/models/bomba.glb')
    expect(glbFor('bomba', { bomba: 'https://cdn.example/b.glb' })).toBe('https://cdn.example/b.glb')
  })
})
