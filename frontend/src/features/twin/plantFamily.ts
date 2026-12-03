/** Familias de planta que sabe dibujar el gemelo 3D (representaciones ESTILIZADAS, no reconstrucciones botánicas exactas).
 *
 *  PUNTO DE INTEGRACIÓN con el módulo de plantas: `useTwinPlantFamily()` es el único sitio donde el gemelo decide la familia.
 *  Cuando exista `useDevicePlant()` / `plantFamilyForGroup()` (frontend/src/features/plants/usePlant.ts) basta con sustituir
 *  el cuerpo por algo como:
 *      const plant = useDevicePlant(deviceId); return plant ? plantFamilyForGroup(plant.group) : 'rastrera'
 *  Mientras tanto la planta actual del montaje (Callisia/Tradescantia navicularis, identificación tentativa) es «rastrera».
 *  También se puede pasar `plantFamily` como prop a `<DigitalTwin3D>` / `<TwinWorkspace>`. */
export type PlantFamily = 'rastrera' | 'suculenta_roseta' | 'suculenta_hoja_gruesa' | 'interior' | 'desconocida'
export const PLANT_FAMILIES: readonly PlantFamily[] = ['rastrera', 'suculenta_roseta', 'suculenta_hoja_gruesa', 'interior', 'desconocida'] as const
export const DEFAULT_PLANT_FAMILY: PlantFamily = 'rastrera'

export const PLANT_FAMILY_LABEL: Record<PlantFamily, string> = {
  rastrera: 'Planta rastrera (tallos con hojas pequeñas)',
  suculenta_roseta: 'Suculenta en roseta',
  suculenta_hoja_gruesa: 'Suculenta de hoja gruesa',
  interior: 'Planta de interior (hojas anchas)',
  desconocida: 'Planta sin identificar',
}
export const PLANT_DISCLAIMER = 'Representación estilizada, no una reconstrucción botánica exacta.'
export const CURRENT_PLANT_NOTE = 'Identificación tentativa: Callisia (Tradescantia) navicularis, pendiente de confirmación.'

export const isPlantFamily = (v: unknown): v is PlantFamily => typeof v === 'string' && (PLANT_FAMILIES as readonly string[]).includes(v)

/** Anulación SÓLO para pruebas E2E/desarrollo (`localStorage['jardin.e2e.plantFamily']` con la marca `jardin.e2e`). Conservar al cablear el módulo de plantas. */
export function e2ePlantFamilyOverride(): PlantFamily | null {
  try {
    if (!import.meta.env.DEV && localStorage.getItem('jardin.e2e') !== '1') return null
    const v = localStorage.getItem('jardin.e2e.plantFamily')
    return isPlantFamily(v) ? v : null
  } catch { return null }
}

export function useTwinPlantFamily(): PlantFamily {
  return e2ePlantFamilyOverride() ?? DEFAULT_PLANT_FAMILY
}
