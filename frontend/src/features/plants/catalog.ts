import snapshot from './data/plants_catalog.json'

export const catalog = snapshot
export type Species = (typeof catalog.especies)[number]

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')

export function findSpecies(query: string, group: string) {
  const words = fold(query).trim().split(/\s+/).filter(Boolean)
  return catalog.especies.filter((s) => {
    if (group && s.grupo !== group) return false
    const names = fold([s.nombre_cientifico, s.familia, ...s.sinonimos, ...s.nombres_en, ...s.nombres_comunes.map((n) => n.texto)].join(' '))
    return words.every((word) => names.includes(word))
  })
}

export const speciesById = (id: string | null | undefined) => catalog.especies.find((s) => s.id === id)
