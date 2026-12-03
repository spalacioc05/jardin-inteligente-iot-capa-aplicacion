/** Consumo de agua NOMINAL. No es una medición: no hay caudalímetro.
 *
 *  volumen (L) = duración (s) × caudal nominal (L/h) / 3600
 *
 *  Se distingue siempre: caudal nominal (dato del fabricante, 240 L/h) · caudal calibrado (no disponible)
 *  · volumen estimado (este cálculo) · volumen medido (no disponible). */
export const NOMINAL_FLOW_L_PER_H = 240

export function nominalVolumeL(durationS: number, flowLph: number = NOMINAL_FLOW_L_PER_H): number {
  if (!Number.isFinite(durationS) || durationS < 0 || !Number.isFinite(flowLph) || flowLph < 0) {
    throw new RangeError('duración y caudal deben ser números finitos no negativos')
  }
  return (durationS * flowLph) / 3600
}

export interface WaterSummary {
  /** Litros nominales de los ciclos con duración conocida. */
  volumeL: number
  runtimeS: number
  cyclesCounted: number
  /** Ciclos excluidos por duración desconocida (incompletos o activos). */
  cyclesExcluded: number
  /** Fracción de ciclos incluidos (0–1); null si no hay ciclos. */
  coverage: number | null
}

export function summarizeWater(
  cycles: Array<{ durationS: number | null }>,
  flowLph: number = NOMINAL_FLOW_L_PER_H,
): WaterSummary {
  let runtimeS = 0
  let counted = 0
  for (const c of cycles) {
    if (c.durationS === null) continue
    runtimeS += c.durationS
    counted++
  }
  return {
    volumeL: nominalVolumeL(runtimeS, flowLph),
    runtimeS,
    cyclesCounted: counted,
    cyclesExcluded: cycles.length - counted,
    coverage: cycles.length ? counted / cycles.length : null,
  }
}
