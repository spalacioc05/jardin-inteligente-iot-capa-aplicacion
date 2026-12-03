import type {
  AdapterKind, Command, CommandRequest, ConfigState, ConfigValues, DeviceStatus, DeviceSummary,
  DevicePlant, EventFilters, GardenEvent, InventoryItem, MaintenanceEntry, MaintenanceInput, MaintenanceType, Page, PlantAssignInput, Principal, QualityError, QualitySummary, RealtimeMessage, Scenario, Series, Summary, SystemInfo,
  Telemetry, VariableKey,
} from '@/types/api'
import type { AuthPort, GardenService, Range } from '@/types/service'
import { env } from '@/lib/env'
import { ApiError } from './http'
import { openSocket } from './socket'

const TOKEN_KEY = 'jardin.local.token'
const getToken = () => sessionStorage.getItem(TOKEN_KEY)

function qs(params: Record<string, string | number | undefined | null>): string {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v))
  const s = u.toString()
  return s ? `?${s}` : ''
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('accept', 'application/json')
  if (init.body) headers.set('content-type', 'application/json')
  const token = getToken()
  if (token) headers.set('authorization', `Bearer ${token}`)
  let res: Response
  try {
    res = await fetch(`${env.apiBase}/api/v1${path}`, { ...init, headers })
  } catch {
    throw new ApiError(0, 'NETWORK', 'No se pudo conectar con el servidor local. ¿Está en ejecución?')
  }
  if (!res.ok) {
    let body: { error?: { code?: string; message?: string; details?: unknown } } = {}
    try {
      body = await res.json()
    } catch {
      /* cuerpo no JSON */
    }
    throw new ApiError(res.status, body.error?.code ?? 'HTTP_ERROR', body.error?.message ?? `Error HTTP ${res.status}`, body.error?.details)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

const auth: AuthPort = {
  async init() {
    const health = await request<{ auth_required: boolean }>('/health')
    if (!health.auth_required) {
      return { principal: await request<Principal>('/auth/me'), requiresLogin: false, loginKind: 'none' }
    }
    if (getToken()) {
      try {
        return { principal: await request<Principal>('/auth/me'), requiresLogin: false, loginKind: 'token' }
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) throw e
        sessionStorage.removeItem(TOKEN_KEY)
      }
    }
    return { principal: null, requiresLogin: true, loginKind: 'token' }
  },
  async login({ token }) {
    if (!token) throw new ApiError(0, 'VALIDATION', 'Ingrese el token de acceso.')
    sessionStorage.setItem(TOKEN_KEY, token.trim())
    try {
      return await request<Principal>('/auth/me')
    } catch (e) {
      sessionStorage.removeItem(TOKEN_KEY)
      throw e
    }
  },
  async logout() {
    sessionStorage.removeItem(TOKEN_KEY)
  },
}

const d = encodeURIComponent

export const localService: GardenService = {
  kind: 'local',
  label: 'Local · FastAPI',
  capabilities: { simulatorControls: true, adapterSwitch: true, auditLog: true, quality: true },
  auth,

  listDevices: () => request<DeviceSummary[]>('/devices'),
  getStatus: (id) => request<DeviceStatus>(`/devices/${d(id)}/status`),
  getTelemetryPage: (id, q: Range & { page: number; pageSize: number }) =>
    request<Page<Telemetry>>(`/devices/${d(id)}/telemetry${qs({ from: q.from, to: q.to, page: q.page, page_size: q.pageSize })}`),
  getSeries: (id, variable: VariableKey, q) =>
    request<Series>(`/devices/${d(id)}/telemetry/series${qs({ variable, from: q.from, to: q.to, max_points: q.maxPoints, bucket_s: q.bucketS })}`),
  getSummary: (id, q) => request<Summary>(`/analytics/summary${qs({ device_id: id, from: q.from, to: q.to })}`),
  async exportCsv(id, q) {
    const token = getToken()
    const res = await fetch(
      `${env.apiBase}/api/v1/exports/telemetry.csv${qs({ device_id: id, from: q.from, to: q.to, resolution_s: q.resolutionS })}`,
      { headers: token ? { authorization: `Bearer ${token}` } : {} },
    )
    if (!res.ok) throw new ApiError(res.status, 'EXPORT_ERROR', 'No se pudo generar el CSV.')
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'telemetria.csv'
    return { blob: await res.blob(), filename: name }
  },

  getConfig: (id) => request<ConfigState>(`/devices/${d(id)}/configuration`),
  updateConfig: (id, values: ConfigValues, expectedVersion) =>
    request<ConfigState>(`/devices/${d(id)}/configuration`, {
      method: 'PUT',
      body: JSON.stringify({ values, expected_version: expectedVersion }),
    }),
  restoreConfig: (id) => request<ConfigState>(`/devices/${d(id)}/configuration/restore`, { method: 'POST' }),

  sendCommand: (id, req: CommandRequest) =>
    request<Command>(`/devices/${d(id)}/commands`, { method: 'POST', body: JSON.stringify(req) }),
  listCommands: (id, page = 1, pageSize = 15) =>
    request<Page<Command>>(`/devices/${d(id)}/commands${qs({ page, page_size: pageSize })}`),
  getCommand: (id) => request<Command>(`/commands/${d(id)}`),

  listEvents: (f: EventFilters) =>
    request<Page<GardenEvent>>(
      `/events${qs({
        device_id: f.deviceId, severity: f.severities?.join(','), type: f.types?.join(','), categoria: f.categoria,
        from: f.from, to: f.to, page: f.page, page_size: f.pageSize,
      })}`,
    ),
  getSystem: () => request<SystemInfo>('/system'),
  getInventory: (id) => request<{ items: InventoryItem[] }>(`/devices/${d(id)}/inventory`).then((r) => r.items),
  getQualityErrors: (id, q) =>
    request<Page<QualityError>>(`/devices/${d(id)}/quality-errors${qs({ from: q.from, to: q.to, page: q.page, page_size: q.pageSize })}`),
  getQualitySummary: (id, q) =>
    request<QualitySummary>(`/devices/${d(id)}/quality-summary${qs({ from: q?.from, to: q?.to })}`),

  listMaintenanceTypes: () => request<MaintenanceType[]>('/maintenance/types'),
  listMaintenance: (id) =>
    request<Page<MaintenanceEntry>>(`/devices/${d(id)}/maintenance${qs({ page_size: 200 })}`).then((r) => r.items),
  addMaintenance: (id, input: MaintenanceInput) =>
    request<MaintenanceEntry>(`/devices/${d(id)}/maintenance`, { method: 'POST', body: JSON.stringify(input) }),
  voidMaintenance: (id, reason) =>
    request<MaintenanceEntry>(`/maintenance/${id}/void`, { method: 'POST', body: JSON.stringify({ reason }) }),

  getDevicePlant: (id) => request<DevicePlant | null>(`/devices/${d(id)}/plant`),
  listDevicePlants: (id, page, pageSize) =>
    request<Page<DevicePlant>>(`/devices/${d(id)}/plant/history${qs({ page, page_size: pageSize })}`),
  assignDevicePlant: (id, { catalog_version: _version, ...body }: PlantAssignInput) =>
    request<DevicePlant>(`/devices/${d(id)}/plant`, { method: 'POST', body: JSON.stringify(body) }),

  listScenarios: () => request<Scenario[]>('/simulator/scenarios'),
  async setScenario(id, scenario) {
    await request(`/devices/${d(id)}/simulator/scenario`, { method: 'POST', body: JSON.stringify({ scenario }) })
  },
  async setFault(id, sensor, active) {
    await request(`/devices/${d(id)}/simulator/faults`, { method: 'POST', body: JSON.stringify({ sensor, active }) })
  },
  async switchAdapter(id, kind: Exclude<AdapterKind, 'simulator' | 'none'>) {
    await request(`/devices/${d(id)}/adapter`, { method: 'PUT', body: JSON.stringify({ kind }) })
  },

  subscribe(deviceId, onMessage, onState) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const base = env.apiBase ? env.apiBase.replace(/^http/, 'ws') : `${proto}://${location.host}`
    return openSocket({
      url: () => `${base}/ws/v1/telemetry${qs({ device_id: deviceId })}`,
      protocols: () => {
        const t = getToken()
        return t ? ['bearer', t] : undefined
      },
      onMessage: (m) => onMessage(m as RealtimeMessage),
      onState,
      onReopen: () => onMessage({ type: 'resync' }),
    })
  },
}
