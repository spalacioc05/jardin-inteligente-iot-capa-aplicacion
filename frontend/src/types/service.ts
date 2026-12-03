import type {
  AdapterKind, Command, CommandRequest, ConfigState, ConfigValues, DeviceStatus, DeviceSummary,
  DevicePlant, EventFilters, GardenEvent, InventoryItem, MaintenanceEntry, MaintenanceInput, MaintenanceType, Page, PlantAssignInput, Principal, QualityError, QualitySummary, RealtimeMessage, Scenario, Series, Summary,
  SystemInfo, Telemetry, VariableKey,
} from './api'

export interface Range {
  from?: string
  to?: string
}

export interface ServiceCapabilities {
  /** Escenarios y fallos simulados sólo existen con el backend local. */
  simulatorControls: boolean
  /** Cambiar de adaptador requiere el backend local. */
  adapterSwitch: boolean
  /** Auditoría consultable por administradores. */
  auditLog: boolean
  /** Errores de calidad de datos consultables (en cloud sólo si la vista está publicada). */
  quality: boolean
}

export interface AuthPort {
  /** Estado inicial: ¿exige credenciales? ¿hay sesión? */
  init(): Promise<{ principal: Principal | null; requiresLogin: boolean; loginKind: 'none' | 'token' | 'password' }>
  login(credentials: { token?: string; email?: string; password?: string }): Promise<Principal>
  logout(): Promise<void>
}

/** Puerto único que consumen todas las pantallas: la fuente (local/cloud) es intercambiable. */
export interface GardenService {
  kind: 'local' | 'cloud'
  label: string
  capabilities: ServiceCapabilities
  auth: AuthPort

  listDevices(): Promise<DeviceSummary[]>
  getStatus(deviceId: string): Promise<DeviceStatus>
  getTelemetryPage(deviceId: string, q: Range & { page: number; pageSize: number }): Promise<Page<Telemetry>>
  /** `bucketS` fija el intervalo de agregación (≥ 10 s y ≤ 5000 puntos, igual en local y en Supabase); si falta se deriva de `maxPoints`. */
  getSeries(deviceId: string, variable: VariableKey, q: Range & { maxPoints?: number; bucketS?: number }): Promise<Series>
  getSummary(deviceId: string, q: Range): Promise<Summary>
  exportCsv(deviceId: string, q: Range & { resolutionS?: number }): Promise<{ blob: Blob; filename: string }>

  getConfig(deviceId: string): Promise<ConfigState>
  updateConfig(deviceId: string, values: ConfigValues, expectedVersion: number): Promise<ConfigState>
  restoreConfig(deviceId: string): Promise<ConfigState>

  sendCommand(deviceId: string, req: CommandRequest): Promise<Command>
  listCommands(deviceId: string, page?: number, pageSize?: number): Promise<Page<Command>>
  getCommand(commandId: string): Promise<Command>

  listEvents(filters: EventFilters): Promise<Page<GardenEvent>>
  getSystem(): Promise<SystemInfo>
  getInventory(deviceId: string): Promise<InventoryItem[]>
  getQualityErrors(deviceId: string, q: Range & { page?: number; pageSize?: number }): Promise<Page<QualityError>>
  getQualitySummary(deviceId: string, q?: Range): Promise<QualitySummary>

  /** Bitácora de mantenimiento (registro humano, sólo anulable con motivo; nunca editable ni borrable). */
  listMaintenanceTypes(): Promise<MaintenanceType[]>
  listMaintenance(deviceId: string): Promise<MaintenanceEntry[]>
  addMaintenance(deviceId: string, input: MaintenanceInput): Promise<MaintenanceEntry>
  voidMaintenance(id: number, reason: string): Promise<MaintenanceEntry>

  /** «Mi planta»: dato descriptivo con historial de sólo inserción. No modifica parámetros del hardware ni límites de seguridad. */
  getDevicePlant(deviceId: string): Promise<DevicePlant | null>
  listDevicePlants(deviceId: string, page: number, pageSize: number): Promise<Page<DevicePlant>>
  assignDevicePlant(deviceId: string, input: PlantAssignInput): Promise<DevicePlant>

  listScenarios(): Promise<Scenario[]>
  setScenario(deviceId: string, scenario: string): Promise<void>
  setFault(deviceId: string, sensor: 'distancia' | 'suelo' | 'luz' | 'dht', active: boolean): Promise<void>
  switchAdapter(deviceId: string, kind: Exclude<AdapterKind, 'simulator' | 'none'>): Promise<void>

  /** Suscripción en tiempo real. Devuelve la función de cancelación. */
  subscribe(
    deviceId: string,
    onMessage: (m: RealtimeMessage) => void,
    onState: (s: 'connecting' | 'open' | 'closed') => void,
  ): () => void
}
