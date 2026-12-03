import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { chooseBucketS, toPoints, type Pt } from '@/lib/analytics/history'
import { VARIABLE_KEYS } from '@/lib/format'
import { service } from '@/services'
import type { VariableKey } from '@/types/api'

/** Intervalo y número de puntos objetivo: ≤ 2500 por variable (el servidor admite hasta 5000) y ≤ 3600 s hasta 90 días,
 *  de modo que el mapa de calor siempre distingue las horas. */
export const ANALYSIS_POINTS = 2500

export function useAnalysisSeries(id: string | undefined, range: { from: string; to: string }, variables: readonly VariableKey[] = VARIABLE_KEYS) {
  const spanMs = Date.parse(range.to) - Date.parse(range.from)
  const bucketS = chooseBucketS(spanMs, ANALYSIS_POINTS, 60)
  const results = useQueries({
    queries: variables.map((v) => ({
      queryKey: ['analysis-series', id, v, range.from, range.to, bucketS],
      queryFn: () => service.getSeries(id!, v, { from: range.from, to: range.to, bucketS }),
      enabled: !!id,
      staleTime: 60_000,
    })),
  })
  const loading = results.some((r) => r.isLoading)
  const error = results.find((r) => r.error)?.error ?? null
  const points = useMemo(() => {
    const out = {} as Record<VariableKey, Pt[]>
    variables.forEach((v, i) => { out[v] = toPoints(results[i]?.data) })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => r.dataUpdatedAt).join(','), variables.join(',')])
  return { points, bucketS, loading, error, refetch: () => results.forEach((r) => void r.refetch()) }
}
