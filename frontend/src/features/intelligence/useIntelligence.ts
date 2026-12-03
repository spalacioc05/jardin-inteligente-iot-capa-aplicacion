import { useMemo } from 'react'
import { useConfig, useRecentTelemetry, useSoilThreshold, useStatus } from '@/hooks/queries'
import { useDevices } from '@/hooks/useDevices'
import { reconstructCycles } from '@/lib/analytics/cycles'
import { predictThresholdCrossing } from '@/lib/analytics/prediction'
import { generateRecommendations } from '@/lib/analytics/recommendations'
import { splitByOrigin, toSamples } from '@/lib/analytics/samples'
import { summarizeWater } from '@/lib/analytics/water'

/** Análisis determinista de la telemetría reciente del dispositivo seleccionado (compartido por Resumen e Inteligencia). */
export function useIntelligence(hours = 2) {
  const { selected } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const tel = useRecentTelemetry(id, hours)
  const config = useConfig(id)
  const soilThreshold = useSoilThreshold(id)
  const lightThreshold = (config.data?.applied ?? config.data?.desired)?.umbral_iluminacion_pct ?? 3
  const simulated = status.data?.simulated ?? selected?.simulated ?? false
  const nowMs = tel.dataUpdatedAt || 0

  const analysis = useMemo(() => {
    if (!tel.data || !status.data) return null
    // un solo origen: el del dispositivo seleccionado (real y simulado jamás se mezclan)
    const split = splitByOrigin(toSamples(tel.data.items))
    const samples = simulated ? split.simulated : split.real
    const cycles = reconstructCycles(samples, { soilThreshold, nowMs })
    const prediction = predictThresholdCrossing(samples, { threshold: soilThreshold, nowMs })
    const recs = generateRecommendations({
      nowMs, connection: status.data.connection, stale: status.data.stale, telemetry: status.data.telemetry, soilThreshold, lightThreshold, prediction, cycles, samples,
    })
    const chart = samples.filter((s) => s.soil !== null).map((s) => ({ t: s.t, v: s.soil }))
    return { samples, cycles, prediction, recs, chart, water: summarizeWater(cycles) }
  }, [tel.data, status.data, simulated, soilThreshold, lightThreshold, nowMs])

  return { selected, status, tel, analysis, soilThreshold, lightThreshold, simulated, hours }
}
