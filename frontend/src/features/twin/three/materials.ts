/** Materiales PBR compartidos (se crean una sola vez por escena y se liberan al desmontar). */
import { Color, DoubleSide, MeshPhysicalMaterial, MeshStandardMaterial, type Material, type Texture } from 'three'
import { hatchTexture, layerLinesTexture, leafTexture, pcbTexture, soilTexture, terracottaTexture } from './textures'

const std = (color: string, o: { roughness?: number; metalness?: number; bump?: Texture; bumpScale?: number; map?: Texture; emissive?: string } = {}) =>
  new MeshStandardMaterial({ color, roughness: o.roughness ?? 0.6, metalness: o.metalness ?? 0, bumpMap: o.bump ?? null, bumpScale: o.bumpScale ?? 0.5, map: o.map ?? null, emissive: o.emissive ?? '#000000' })

export function createMaterials() {
  const layers = layerLinesTexture()
  const hatch = hatchTexture()
  const leaf = leafTexture()
  const terra = terracottaTexture()
  const soilTex = soilTexture()
  const pcbDark = pcbTexture('#14201c', '#3d6b5a', 5)
  const pcbGreen = pcbTexture('#1f7a43', '#55b377', 9)
  const pcbBlue = pcbTexture('#1d5fae', '#6aa2e2', 13)
  const pcbYellow = pcbTexture('#e2b92c', '#a6801a', 17)

  const m = {
    // carcasas y estructura impresas en 3D (gris claro, con líneas de capa sutiles)
    shell: std('#a9aeb2', { roughness: 0.66, bump: layers, bumpScale: 0.35 }),
    shellLid: std('#b6babe', { roughness: 0.62, bump: layers, bumpScale: 0.35 }),
    structure: std('#b9bdc0', { roughness: 0.68, bump: layers, bumpScale: 0.4 }),
    structureDark: std('#8f9397', { roughness: 0.7, bump: layers, bumpScale: 0.3 }),
    blackPlate: std('#1d1e20', { roughness: 0.55 }),
    black: std('#17181a', { roughness: 0.45 }),
    blackGloss: std('#0e0f10', { roughness: 0.22, metalness: 0.2 }),
    metal: std('#c9ccd1', { roughness: 0.28, metalness: 1 }),
    metalDark: std('#7a7f86', { roughness: 0.35, metalness: 1 }),
    gold: std('#d8b24a', { roughness: 0.3, metalness: 1 }),
    // placas
    pcbDark: std('#ffffff', { roughness: 0.5, map: pcbDark }),
    pcbGreen: std('#ffffff', { roughness: 0.5, map: pcbGreen }),
    pcbBlue: std('#ffffff', { roughness: 0.5, map: pcbBlue }),
    pcbYellow: std('#ffffff', { roughness: 0.5, map: pcbYellow }),
    blue: std('#1d5fb0', { roughness: 0.5 }),
    blueDark: std('#154a8c', { roughness: 0.5 }),
    yellow: std('#e6bd2e', { roughness: 0.5 }),
    white: std('#f1f1ee', { roughness: 0.55 }),
    tape: std('#e8dfc2', { roughness: 0.8 }),
    grille: std('#0d2a52', { roughness: 0.7 }),
    // cableado (rojo, blanco y verde, como en el montaje)
    wireRed: std('#d12b2b', { roughness: 0.5 }),
    wireWhite: std('#f2f2f0', { roughness: 0.5 }),
    wireGreen: std('#2f9e4b', { roughness: 0.5 }),
    wireBlack: std('#222', { roughness: 0.5 }),
    wireYellow: std('#e5c02e', { roughness: 0.5 }),
    // matera, tierra y planta
    terracotta: std('#ffffff', { roughness: 0.88, map: terra }),
    // matera real: gris, con estrías horizontales impresas en 3D
    potGray: std('#8d9298', { roughness: 0.74, bump: layers, bumpScale: 0.45 }),
    soil: std('#7d7468', { roughness: 1, map: soilTex }),
    leaf: new MeshStandardMaterial({ color: '#ffffff', map: leaf, roughness: 0.55, side: DoubleSide }),
    stem: std('#6a9a4a', { roughness: 0.6 }),
    // hojas pequeñas y carnosas: el color verde/morado se asigna por instancia
    leafFleshy: new MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, side: DoubleSide }),
    leafSucculent: new MeshStandardMaterial({ color: '#8fae95', roughness: 0.55, side: DoubleSide }),
    leafInterior: new MeshStandardMaterial({ color: '#3f8a47', roughness: 0.45, side: DoubleSide }),
    leafNeutral: new MeshStandardMaterial({ color: '#8a9a8a', roughness: 0.9, flatShading: true }),
    // manguera transparente (opacidad + brillo; sin «transmission» para no pagar un pase extra)
    hose: new MeshPhysicalMaterial({ color: '#8fcbe8', transparent: true, opacity: 0.5, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false }),
    water: new MeshStandardMaterial({ color: '#2d9bdc', emissive: '#1e7fc0', emissiveIntensity: 0.9, transparent: true, opacity: 0.85, roughness: 0.2 }),
    // LED: la emisión la fija cada LED según su estado REPORTADO
    ledRed: new MeshStandardMaterial({ color: '#7a1414', emissive: '#ff2a1a', emissiveIntensity: 0, roughness: 0.25 }),
    ledYellow: new MeshStandardMaterial({ color: '#8a6a0c', emissive: '#ffc21a', emissiveIntensity: 0, roughness: 0.25 }),
    ledGreen: new MeshStandardMaterial({ color: '#0f5a24', emissive: '#27e05a', emissiveIntensity: 0, roughness: 0.25 }),
    lamp: new MeshStandardMaterial({ color: '#d6ffe0', emissive: '#19ff3c', emissiveIntensity: 0, roughness: 0.4 }),
  }
  const textures: Texture[] = [layers, hatch, leaf, terra, soilTex, pcbDark, pcbGreen, pcbBlue, pcbYellow]
  const materials: Material[] = Object.values(m)
  /** `hatch`: textura de trama para los estados desconocidos (se aplica como `alphaMap` en variantes clonadas). */
  return { ...m, hatch, dispose() { materials.forEach((x) => x.dispose()); textures.forEach((t) => t.dispose()) } }
}
export type Materials = ReturnType<typeof createMaterials>

export const SHELL_OPACITY = 0.14
export const tmpColor = new Color()
