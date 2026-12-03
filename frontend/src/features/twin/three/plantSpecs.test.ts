import { describe, expect, it } from 'vitest'
import { PLANT_FAMILIES, DEFAULT_PLANT_FAMILY, PLANT_DISCLAIMER, PLANT_FAMILY_LABEL, isPlantFamily, e2ePlantFamilyOverride, useTwinPlantFamily } from '../plantFamily'
import { POT } from './layout'
import { buildPlant } from './plantSpecs'

describe('familias de planta', () => {
  it('la familia por defecto es «rastrera» y se reconocen las cinco', () => {
    expect(DEFAULT_PLANT_FAMILY).toBe('rastrera')
    expect([...PLANT_FAMILIES]).toEqual(['rastrera', 'suculenta_roseta', 'suculenta_hoja_gruesa', 'interior', 'desconocida'])
    expect(isPlantFamily('interior')).toBe(true)
    expect(isPlantFamily('cactus')).toBe(false)
    for (const f of PLANT_FAMILIES) expect(PLANT_FAMILY_LABEL[f].length).toBeGreaterThan(3)
    expect(PLANT_DISCLAIMER).toMatch(/estilizada, no una reconstrucción botánica exacta/i)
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

  it('es determinista y por defecto el gemelo usa «rastrera»', () => {
    expect(JSON.stringify(buildPlant('rastrera'))).toBe(JSON.stringify(buildPlant('rastrera')))
    expect(e2ePlantFamilyOverride()).toBeNull()
    expect(typeof useTwinPlantFamily).toBe('function')
  })
})
