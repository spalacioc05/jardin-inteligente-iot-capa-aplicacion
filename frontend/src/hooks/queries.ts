import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { EventFilters, VariableKey } from '@/types/api'
import { DEFAULT_TELEMETRY_CAP, fetchTelemetryRange } from '@/lib/rangeFetch'
import { service } from '@/services'
import type { Range } from '@/types/service'

/** El estado en tiempo real llega por WebSocket; el sondeo es sólo una red de seguridad lenta. */
export const useStatus = (id: string | undefined) =>
  useQuery({ queryKey: ['status', id], queryFn: () => service.getStatus(id!), enabled: !!id, refetchInterval: 20_000,
    // varios componentes (Resumen, gemelo, inteligencia…) leen esta misma entrada: montar otro no vuelve a consultar mientras el tiempo real la mantiene al día
    staleTime: 5_000 })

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

export const useSystem = (enabled = true) =>
  useQuery({ queryKey: ['system'], queryFn: () => service.getSystem(), enabled, refetchInterval: 15_000 })

export const useCommands = (id: string | undefined, page = 1, pageSize = 8) =>
  useQuery({ queryKey: ['commands', id, page], queryFn: () => service.listCommands(id!, page, pageSize), enabled: !!id, staleTime: 5_000 })

/**
 * Umbrales vigentes: aplicado (confirmado por el dispositivo) si se conoce, si no el deseado (SIN confirmar).
 * Mientras la configuración no se haya leído (o haya fallado) son `null`: nunca se inventa un valor.
 */
export function useThresholds(id: string | undefined) {
  const q = useConfig(id)
  const status = useStatus(id)
  const sys = useSystem(status.data?.adapter === 'serial_usb')
  if (status.data?.adapter === 'serial_usb') {
    const proto = sys.data?.adapters.find((a) => a.device_id === id)?.details?.protocol as
      { active?: boolean; capabilities?: { limits?: Record<string, unknown> } } | undefined
    const limits = proto?.active ? proto.capabilities?.limits : undefined
    const measuredLimit = (key: string) => typeof limits?.[key] === 'number' ? limits[key] : null
    return {
      soil: measuredLimit('humedad_riego_pct'),
      light: measuredLimit('luz_pct'),
      confirmed: !!limits,
      loading: sys.isLoading,
      failed: !!sys.error,
    }
  }
  const v = q.data?.applied ?? q.data?.desired
  return {
    soil: v?.umbral_humedad_suelo_pct ?? null,
    light: v?.umbral_iluminacion_pct ?? null,
    /** true = lo confirmó el dispositivo; false = sólo deseado (sin confirmar). */
    confirmed: !!q.data?.applied,
    loading: q.isLoading,
    failed: !!q.error,
  }
}

/** Umbral de humedad vigente, o `null` si aún no se conoce. */
export const useSoilThreshold = (id: string | undefined): number | null => useThresholds(id).soil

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

/** Ventanas de telemetría cruda que ofrecen Inteligencia, Diagnóstico e Informes. Más allá de 48 h use Análisis (series agregadas). */
export const TELEMETRY_WINDOWS = [
  { hours: 2, label: '2 h' },
  { hours: 6, label: '6 h' },
  { hours: 24, label: '24 h' },
  { hours: 48, label: '48 h' },
] as const

/**
 * Telemetría de las últimas `hours` horas, paginada (1000 filas por página) hasta un tope declarado (`truncated`).
 * Sustituye al antiguo corte fijo de 500 filas / 2 h; misma consulta en modo local y cloud.
 */
export const useRecentTelemetry = (id: string | undefined, hours = 2, maxRows = DEFAULT_TELEMETRY_CAP) =>
  useQuery({
    queryKey: ['telemetry-recent', id, hours, maxRows],
    queryFn: async ({ signal }) => {
      const r = await fetchTelemetryRange(service, id!, { from: new Date(Date.now() - hours * 3600_000).toISOString() }, maxRows, signal)
      return { items: r.items, total: r.total, truncated: r.truncated, page: 1, page_size: r.items.length }
    },
    enabled: !!id,
    refetchInterval: hours <= 2 ? 30_000 : 120_000,
    staleTime: 15_000,
  })
