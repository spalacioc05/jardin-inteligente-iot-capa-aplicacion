import { vi } from 'vitest'
import type { GardenService } from '@/types/service'
import { command, config, device, status } from './fixtures'

const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 20 })

type Impl = Record<string, (...a: never[]) => unknown>
const defaults = (): Impl => ({
  listDevices: async () => [device()],
  getStatus: async () => status(),
  getTelemetryPage: async () => page([]),
  getSeries: async (id: string, variable: string) => ({ device_id: id, variable, unit: '%', from: '', to: '', bucket_s: 60, points: [], empty: true }),
  getConfig: async () => config(),
  updateConfig: async () => config(),
  restoreConfig: async () => config(),
  sendCommand: async () => command(),
  listCommands: async () => page([]),
  getCommand: async () => command(),
  listEvents: async () => page([]),
  getSystem: async () => ({ adapters: [], real_adapter_options: {}, ws_clients: 0, cloud_sync: { enabled: false }, retention_days: 30, persist_interval_s: 10 }),
  getQualityErrors: async () => page([]),
  getQualitySummary: async () => ({ por_tipo: {}, total: 0 }),
  getInventory: async () => [],
  listMaintenanceTypes: async () => [],
  listMaintenance: async () => [],
  getDevicePlant: async () => null,
  listDevicePlants: async (_id, page, pageSize) => ({ items: [], total: 0, page, page_size: pageSize }),
  listScenarios: async () => [],
  subscribe: () => () => undefined,
})

const fns = ['listDevices', 'getStatus', 'getTelemetryPage', 'getSeries', 'getSummary', 'exportCsv', 'getConfig', 'updateConfig', 'restoreConfig',
  'sendCommand', 'listCommands', 'getCommand', 'listEvents', 'getSystem', 'getInventory', 'getQualityErrors', 'getQualitySummary', 'listMaintenanceTypes', 'listMaintenance', 'addMaintenance', 'voidMaintenance', 'getDevicePlant', 'listDevicePlants', 'assignDevicePlant', 'listScenarios',
  'setScenario', 'setFault', 'switchAdapter', 'subscribe'] as const

/** Servicio simulado en memoria: sustituye a `@/services` en las pruebas de pantallas. */
export const fakeService = {
  kind: 'local', label: 'Prueba',
  capabilities: { simulatorControls: true, adapterSwitch: true, auditLog: true, quality: true },
  auth: {
    init: vi.fn(async () => ({
      principal: { actor: 'demo', role: 'admin' as const, mode: 'local_demo' as const, local_demo: true },
      requiresLogin: false, loginKind: 'none' as const,
    })),
    login: vi.fn(), logout: vi.fn(),
  },
  ...Object.fromEntries(fns.map((f) => [f, vi.fn()])),
} as unknown as GardenService

/** Restablece todos los mocks a su comportamiento por defecto (llamar en `beforeEach`). */
export function resetFakeService(): void {
  const d = defaults()
  for (const f of fns) {
    const fn = (fakeService as unknown as Record<string, ReturnType<typeof vi.fn>>)[f]!
    fn.mockReset()
    if (d[f]) fn.mockImplementation(d[f] as never)
  }
  fakeService.capabilities.quality = true
}
