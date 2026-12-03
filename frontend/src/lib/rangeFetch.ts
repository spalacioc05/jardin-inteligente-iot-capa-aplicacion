/** Consultas por rango ACOTADAS y paginadas (sin el antiguo tope fijo de 500 filas / 2 h).
 *
 *  Cada función pide páginas de tamaño fijo, reporta si el resultado quedó truncado por el tope de filas
 *  y nunca descarga más de `maxRows`. El mismo código sirve para el backend local (SQLite) y para Supabase:
 *  sólo usa el puerto `GardenService`.
 */
import type { EventFilters, GardenEvent, Telemetry } from '@/types/api'
import type { GardenService, Range } from '@/types/service'

/** Tamaño de página: 1000 es el máximo de PostgREST por defecto y el límite del backend local. */
export const TELEMETRY_PAGE_SIZE = 1000
export const EVENTS_PAGE_SIZE = 200
export const DEFAULT_TELEMETRY_CAP = 20_000
export const DEFAULT_EVENTS_CAP = 5_000
const PARALLEL = 4

export interface Ranged<T> {
  items: T[]
  /** Total de filas que existen en el rango. */
  total: number
  /** true si hay más filas que las devueltas (se alcanzó el tope). */
  truncated: boolean
}

type Fetcher<T> = (page: number, pageSize: number) => Promise<{ items: T[]; total: number }>

/** Trae las páginas más recientes primero hasta `maxRows`; las páginas posteriores a la primera van en paralelo (≤ 4). */
export async function fetchPaged<T>(fetchPage: Fetcher<T>, pageSize: number, maxRows: number, signal?: AbortSignal): Promise<Ranged<T>> {
  const first = await fetchPage(1, pageSize)
  const wanted = Math.min(first.total, maxRows)
  const pages = Math.ceil(wanted / pageSize)
  const items = [...first.items]
  for (let p = 2; p <= pages; p += PARALLEL) {
    if (signal?.aborted) throw new DOMException('Consulta cancelada', 'AbortError')
    const batch = await Promise.all(Array.from({ length: Math.min(PARALLEL, pages - p + 1) }, (_, i) => fetchPage(p + i, pageSize)))
    for (const b of batch) items.push(...b.items)
  }
  return { items: items.slice(0, maxRows), total: first.total, truncated: first.total > maxRows }
}

/** Telemetría del rango (la más reciente primero, como la devuelven ambos orígenes). */
export function fetchTelemetryRange(svc: GardenService, deviceId: string, range: Range, maxRows = DEFAULT_TELEMETRY_CAP, signal?: AbortSignal): Promise<Ranged<Telemetry>> {
  return fetchPaged((page, pageSize) => svc.getTelemetryPage(deviceId, { ...range, page, pageSize }), TELEMETRY_PAGE_SIZE, maxRows, signal)
}

export function fetchEventsRange(svc: GardenService, filters: Omit<EventFilters, 'page' | 'pageSize'>, maxRows = DEFAULT_EVENTS_CAP, signal?: AbortSignal): Promise<Ranged<GardenEvent>> {
  return fetchPaged((page, pageSize) => svc.listEvents({ ...filters, page, pageSize }), EVENTS_PAGE_SIZE, maxRows, signal)
}
