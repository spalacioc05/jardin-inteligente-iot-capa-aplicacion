/** Formas estilizadas que el visor puede dibujar para un grupo botánico. */
export type PlantFamily = 'rastrera' | 'suculenta_roseta' | 'suculenta_hoja_gruesa' | 'interior' | 'desconocida'
export const PLANT_FAMILIES: readonly PlantFamily[] = ['rastrera', 'suculenta_roseta', 'suculenta_hoja_gruesa', 'interior', 'desconocida']
export const DEFAULT_PLANT_FAMILY: PlantFamily = 'desconocida'

export const PLANT_FAMILY_LABEL: Record<PlantFamily, string> = {
  rastrera: 'Planta rastrera',
  suculenta_roseta: 'Suculenta en roseta',
  suculenta_hoja_gruesa: 'Suculenta de hoja gruesa',
  interior: 'Planta de interior',
  desconocida: 'Sin grupo botánico registrado',
}
export const PLANT_DISCLAIMER = 'Representación estilizada del montaje.'

export function plantFamilyForGroup(group?: string | null): PlantFamily {
  return PLANT_FAMILIES.find((family) => family === group) ?? DEFAULT_PLANT_FAMILY
}
