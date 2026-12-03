import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { EventFilters, VariableKey } from '@/types/api'
import { service } from '@/services'
import type { Range } from '@/types/service'

/** El estado en tiempo real llega por WebSocket; el sondeo es sólo una red de seguridad lenta. */
export const useStatus = (id: string | undefined) =>
  useQuery({ queryKey: ['status', id], queryFn: () => service.getStatus(id!), enabled: !!id, refetchInterval: 20_000 })

export const useConfig = (id: string | undefined) =>
  useQuery({ queryKey: ['config', id], queryFn: () => service.getConfig(id!), enabled: !!id, staleTime: 15_000 })

/** Últimas muestras consolidadas para gráficas vivas (se completan con el WebSocket). */
export const useLive = (id: string | undefined) =>
  useQuery({
    queryKey: ['live', id],
    enabled: !!id,
    staleTime: 60_000,
    queryFn: async () => {
      const p = await service.getTelemetryPage(id!, { page: 1, pageSize: 120 })
      return [...p.items].reverse()
    },
  })

export const useEvents = (f: EventFilters, enabled = true) =>
  useQuery({
    queryKey: ['events', f],
    queryFn: () => service.listEvents(f),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  })

export const useSeries = (id: string | undefined, variable: VariableKey, range: Range, maxPoints = 300, bucketS?: number) =>
  useQuery({
    queryKey: ['series', id, variable, range.from, range.to, maxPoints, bucketS ?? null],
    queryFn: () => service.getSeries(id!, variable, { ...range, maxPoints, bucketS }),
    enabled: !!id,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })

export const useSummary = (id: string | undefined, range: Range) =>
  useQuery({
    queryKey: ['summary', id, range.from, range.to],
    queryFn: () => service.getSummary(id!, range),
    enabled: !!id,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })

export const useSystem = () =>
  useQuery({ queryKey: ['system'], queryFn: () => service.getSystem(), refetchInterval: 15_000 })

export const useCommands = (id: string | undefined, page = 1, pageSize = 8) =>
  useQuery({ queryKey: ['commands', id, page], queryFn: () => service.listCommands(id!, page, pageSize), enabled: !!id, staleTime: 5_000 })

/** Umbral de humedad vigente en el dispositivo: aplicado si se conoce, si no el deseado. */
export function useSoilThreshold(id: string | undefined): number {
  const cfg = useConfig(id).data
  return (cfg?.applied ?? cfg?.desired)?.umbral_humedad_suelo_pct ?? 50
}

export const useQualityErrors = (id: string | undefined, pageSize = 10) =>
  useQuery({
    queryKey: ['quality-errors', id, pageSize],
    queryFn: () => service.getQualityErrors(id!, { page: 1, pageSize }),
    enabled: !!id && service.capabilities.quality,
    refetchInterval: 30_000,
  })

export const useInventory = (id: string | undefined) =>
  useQuery({ queryKey: ['inventory', id], queryFn: () => service.getInventory(id!), enabled: !!id, staleTime: 5 * 60_000 })

export const useQualitySummary = (id: string | undefined) =>
  useQuery({
    queryKey: ['quality-summary', id],
    queryFn: () => service.getQualitySummary(id!),
    enabled: !!id && service.capabilities.quality,
    refetchInterval: 30_000,
  })

/** Telemetría reciente acotada (máx. 500 filas) para la analítica: misma consulta en modo local y cloud. */
export const useRecentTelemetry = (id: string | undefined, hours = 2) =>
  useQuery({
    queryKey: ['telemetry-recent', id, hours],
    queryFn: () => service.getTelemetryPage(id!, { from: new Date(Date.now() - hours * 3600_000).toISOString(), page: 1, pageSize: 500 }),
    enabled: !!id,
    refetchInterval: 30_000,
    staleTime: 15_000,
  })
