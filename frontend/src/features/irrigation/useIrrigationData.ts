import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { cyclesFromEvents } from '@/lib/analytics/irrigation'
import { fetchEventsRange } from '@/lib/rangeFetch'
import { service } from '@/services'

/** Eventos de bomba del rango, paginados hasta el tope declarado, y sus ciclos (un solo origen: el del dispositivo). */
export function useIrrigationCycles(id: string | undefined, range: { from: string; to: string }, simulated: boolean) {
  const q = useQuery({
    queryKey: ['pump-events', id, range.from, range.to],
    queryFn: ({ signal }) => fetchEventsRange(service, { deviceId: id, types: ['PUMP_START', 'PUMP_STOP'], from: range.from, to: range.to }, undefined, signal),
    enabled: !!id,
    staleTime: 30_000,
  })
  const cycles = useMemo(() => (q.data ? cyclesFromEvents(q.data.items, simulated) : null), [q.data, simulated])
  return { ...q, cycles, truncated: q.data?.truncated ?? false, totalEvents: q.data?.total ?? 0 }
}
