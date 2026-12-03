import { describe, expect, it } from 'vitest'
import { PLANT_FAMILIES, DEFAULT_PLANT_FAMILY, PLANT_FAMILY_LABEL, plantFamilyForGroup } from '../plantFamily'
import { POT } from './layout'
import { buildPlant } from './plantSpecs'

describe('familias de planta', () => {
  it('la familia por defecto es «desconocida» y se reconocen las cinco', () => {
    expect(DEFAULT_PLANT_FAMILY).toBe('desconocida')
    expect([...PLANT_FAMILIES]).toEqual(['rastrera', 'suculenta_roseta', 'suculenta_hoja_gruesa', 'interior', 'desconocida'])
    for (const f of PLANT_FAMILIES) expect(PLANT_FAMILY_LABEL[f].length).toBeGreaterThan(3)
  })

  it('cada familia dibuja un modelo distinto (geometrías de hoja y estructura propias)', () => {
    const kinds = Object.fromEntries(PLANT_FAMILIES.map((f) => [f, buildPlant(f).kinds.join('+')]))
    expect(new Set(Object.values(kinds)).size).toBe(5)
    expect(kinds.rastrera).toBe('barquita')
    expect(kinds.suculenta_roseta).toBe('lanza')
    expect(kinds.suculenta_hoja_gruesa).toBe('ovalo')
    expect(kinds.interior).toBe('ancha')
    expect(kinds.desconocida).toBe('monticulo')
  })

  it('la rastrera (planta actual) es una masa de tallos con hojas pequeñas verdes y moradas: no roseta ni cactus', () => {
    const p = buildPlant('rastrera', POT.rTop)
    expect(p.stems.length).toBeGreaterThanOrEqual(20)
    expect(p.leaves.length).toBeGreaterThan(300)
    expect(p.kinds).toEqual(['barquita'])
    const purple = p.leaves.filter((l) => l.purple > 0.5).length
    const green = p.leaves.filter((l) => l.purple < 0.4).length
    expect(purple).toBeGreaterThan(20)
    expect(green).toBeGreaterThan(20)
    // los tallos se arquean fuera de la matera y algunos caen sobre el borde (por debajo de la tierra)
    expect(p.reach).toBeGreaterThan(POT.rTop)
    expect(p.stems.some((s) => s.points.some((q) => q[1] < 0))).toBe(true)
    // hojas pequeñas (escala moderada), sin hojas grandes
    expect(Math.max(...p.leaves.map((l) => l.scale))).toBeLessThan(1.8)
  })

  it('las demás familias no se parecen a la rastrera', () => {
    expect(buildPlant('suculenta_roseta').stems).toHaveLength(0) // roseta: hojas desde el centro
    expect(buildPlant('suculenta_roseta').leaves.length).toBeGreaterThan(20)
    expect(buildPlant('suculenta_hoja_gruesa').stems.length).toBeLessThan(8)
    expect(buildPlant('interior').height).toBeGreaterThan(buildPlant('rastrera').height)
    expect(buildPlant('desconocida').leaves).toHaveLength(1)
  })

  it('dibuja la familia asignada y conserva el estado desconocido para grupos sin datos', () => {
    expect(buildPlant('rastrera')).toEqual(buildPlant('rastrera'))
    expect(plantFamilyForGroup('suculenta_roseta')).toBe('suculenta_roseta')
    expect(plantFamilyForGroup(null)).toBe('desconocida')
    expect(plantFamilyForGroup('otro')).toBe('desconocida')
  })
})
