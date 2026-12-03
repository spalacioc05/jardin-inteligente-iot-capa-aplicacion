/** Servicio cloud: Supabase Auth + vistas/RPC de `api_schema` + Realtime. Sólo usa la clave PÚBLICA.
 *  Nunca habla con direcciones privadas de la ESP32: el puente local transporta órdenes y telemetría.
 *  Únicamente `api_schema` está expuesto por PostgREST; los esquemas internos nunca se consultan desde el navegador. */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type {
  CommandRequest, DevicePlant, EventFilters, GardenEvent, InventoryItem, MaintenanceEntry, MaintenanceInput, MaintenanceType, Page, PlantAssignInput, Principal, QualitySummary, Role, Series, SeriesPoint, Summary,
  SystemInfo, VariableKey, QualityErrorType,
} from '@/types/api'
import type { AuthPort, GardenService, Range } from '@/types/service'
import { env } from '@/lib/env'
import { VARIABLE_KEYS } from '@/lib/format'
import { ApiError } from './http'
import { toCommand, toConfig, toDevice, toDevicePlant, toEvent, toInventoryItem, toMaintenance, toQualityError, toStatus, toTelemetry, type Row } from './cloudMappers'

const BUCKETS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400]
export function pickBucket(fromMs: number, toMs: number, maxPoints: number): number {
  const wanted = Math.max(1, (toMs - fromMs) / 1000) / Math.max(10, maxPoints)
  return BUCKETS.find((b) => b >= wanted) ?? 86400
}


type ApiClient = SupabaseClient<any, 'api_schema', 'api_schema', any, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let client: ApiClient | null = null
export function getClient(): ApiClient {
  if (!env.supabaseUrl || !env.supabaseKey) {
    throw new ApiError(0, 'CLOUD_NOT_CONFIGURED', 'Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY.')
  }
  client ??= createClient<any, 'api_schema'>( // eslint-disable-line @typescript-eslint/no-explicit-any
    env.supabaseUrl, env.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true },
    db: { schema: 'api_schema' },
    realtime: { params: { eventsPerSecond: 10 } },
  })
  return client
}

/** Traduce errores de PostgREST/RPC (SQLSTATE y mensajes del esquema) a ApiError. */
function fail(error: { code?: string; message?: string } | null): never {
  const msg = error?.message ?? 'Error de Supabase'
  const map: Record<string, [number, string]> = {
    '28000': [401, 'UNAUTHORIZED'], '42501': [403, 'FORBIDDEN'], P0404: [404, 'DEVICE_NOT_FOUND'],
    P0412: [409, 'DEVICE_READ_ONLY'], P0422: [422, 'VALIDATION_ERROR'], P0409: [409, 'CONFIG_VERSION_CONFLICT'], P0429: [429, 'RATE_LIMITED'],
  }
  const [status, code] = map[error?.code ?? ''] ?? [500, 'CLOUD_ERROR']
  const friendly: Record<string, string> = {
    FORBIDDEN: 'Su rol no permite esta operación.',
    DEVICE_READ_ONLY: 'El adaptador USB no ofrece esta capacidad en este momento.',
    CONFIG_VERSION_CONFLICT: 'La configuración cambió desde que la abrió. Recargue e intente de nuevo.',
    RATE_LIMITED: 'Demasiadas solicitudes: espere antes de reintentar.',
    DEVICE_NOT_FOUND: 'Dispositivo no encontrado o sin acceso.',
    UNAUTHORIZED: 'Sesión no válida. Inicie sesión de nuevo.',
  }
  throw new ApiError(status, code, friendly[code] ?? msg.replace(/^VALIDATION_ERROR:?/, '').trim() ?? msg)
}

/** La bitácora vive en la migración 9: si aún no está aplicada en Supabase, el error debe decirlo con claridad. */
async function maintenanceMissing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    const m = e instanceof ApiError ? e.message : ''
    if (/PGRST20[25]|42P01|42883|does not exist|schema cache|Could not find/i.test(m)) {
      throw new ApiError(501, 'NOT_DEPLOYED', 'La bitácora de mantenimiento aún no está desplegada en Supabase (falta aplicar la migración 9).')
    }
    throw e
  }
}

/** «Mi planta» vive en la migración 11: si aún no está aplicada en Supabase, el error debe decirlo con claridad. */
async function plantsMissing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    const m = e instanceof ApiError ? e.message : ''
    if (/PGRST20[25]|42P01|42883|does not exist|schema cache|Could not find/i.test(m)) {
      throw new ApiError(501, 'NOT_DEPLOYED', '«Mi planta» aún no está desplegada en Supabase (falta aplicar la migración 11).')
    }
    throw e
  }
}

async function must<T>(p: PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) fail(error)
  return data as T
}

const roleOf = new Map<string, Role>()
const range24 = (q: Range) => {
  const to = q.to ?? new Date().toISOString()
  return { from: q.from ?? new Date(new Date(to).getTime() - 24 * 3600_000).toISOString(), to }
}

const unsupported = (what: string) => async (): Promise<never> => {
  throw new ApiError(501, 'NOT_AVAILABLE_IN_CLOUD', `${what} sólo está disponible en el modo local.`)
}

const cloudAuth: AuthPort = {
  async init() {
    const sb = getClient()
    const { data } = await sb.auth.getSession()
    if (!data.session) return { principal: null, requiresLogin: true, loginKind: 'password' }
    return { principal: await principalOf(data.session.user.email ?? data.session.user.id), requiresLogin: false, loginKind: 'password' }
  },
  async login({ email, password }) {
    if (!email || !password) throw new ApiError(0, 'VALIDATION', 'Ingrese correo y contraseña.')
    const { data, error } = await getClient().auth.signInWithPassword({ email, password })
    if (error) throw new ApiError(401, 'UNAUTHORIZED', 'Credenciales incorrectas.')
    return principalOf(data.user.email ?? data.user.id)
  },
  async logout() {
    await getClient().auth.signOut()
    roleOf.clear()
  },
}

async function principalOf(actor: string): Promise<Principal> {
  if (!roleOf.size) await cloudService.listDevices()
  const rank: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 }
  let role: Role = 'viewer'
  for (const r of roleOf.values()) if (rank[r] > rank[role]) role = r
  return { actor, role, mode: 'cloud', local_demo: false }
}

export const cloudService: GardenService = {
  kind: 'cloud',
  label: 'Cloud · Supabase',
  capabilities: { simulatorControls: false, adapterSwitch: false, auditLog: false, quality: true },
  auth: cloudAuth,

  async listDevices() {
    const sb = getClient()
    const rows = await must<Row[]>(sb.rpc('fn_mis_dispositivos'))
    const estados = await must<Row[]>(sb.from('view_api_estado_actual').select('cod_dispositivo, cod_estado_conexion, fecha_ultimo_mensaje'))
    const byKey = new Map((estados ?? []).map((e) => [String(e.cod_dispositivo), e]))
    roleOf.clear()
    return (rows ?? []).map((r) => {
      roleOf.set(String(r.cod_dispositivo), String(r.cod_rol) as Role)
      return toDevice(r, byKey.get(String(r.cod_dispositivo)))
    })
  },

  async getStatus(key) {
    const row = await must<Row | null>(getClient().from('view_api_estado_actual').select('*').eq('cod_dispositivo', key).maybeSingle())
    const devs = await cloudService.listDevices()
    return toStatus(key, devs.find((d) => d.id === key), row)
  },

  async getTelemetryPage(key, q) {
    let query = getClient().from('view_api_telemetria').select('*', { count: 'exact' }).eq('cod_dispositivo', key)
    if (q.from) query = query.gte('fecha_referencia', q.from)
    if (q.to) query = query.lte('fecha_referencia', q.to)
    const lo = (q.page - 1) * q.pageSize
    const { data, count, error } = await query.order('fecha_referencia', { ascending: false }).range(lo, lo + q.pageSize - 1)
    if (error) fail(error)
    const items = (data ?? []).map((r) => toTelemetry(r as Row)).filter((t): t is NonNullable<typeof t> => t !== null)
    return { items, total: count ?? 0, page: q.page, page_size: q.pageSize }
  },

  async getSeries(key, variable: VariableKey, q: Range & { maxPoints?: number; bucketS?: number }): Promise<Series> {
    const { from, to } = range24(q)
    const span = new Date(to).getTime() - new Date(from).getTime()
    if (q.bucketS !== undefined && (q.bucketS < 10 || Math.floor(span / 1000 / q.bucketS) + 1 > 5000)) {
      throw new ApiError(422, 'TOO_MANY_POINTS', 'El intervalo debe ser de al menos 10 s y producir como máximo 5000 puntos.')
    }
    const bucket = q.bucketS ?? pickBucket(new Date(from).getTime(), new Date(to).getTime(), q.maxPoints ?? 300)
    const rows = await must<Row[]>(
      getClient().rpc('fn_agregar_telemetria', { p_cod_dispositivo: key, p_variable: variable, p_desde: from, p_hasta: to, p_segundos_intervalo: bucket }),
    )
    const points: SeriesPoint[] = (rows ?? []).map((r) => ({
      t: String(r.fecha_intervalo), avg: r.valor_promedio as number | null, min: r.valor_minimo as number | null,
      max: r.valor_maximo as number | null, count: Number(r.num_muestras),
    }))
    const unit = { humedad_suelo: '%', distancia_tanque_cm: 'cm', temperatura_ambiente: '°C', humedad_ambiente: '%', iluminacion_pct: '%' }[variable]
    return { device_id: key, variable, unit, from, to, bucket_s: bucket, points, empty: points.length === 0 }
  },

  async getSummary(key, q): Promise<Summary> {
    const { from, to } = range24(q)
    const sb = getClient()
    const series = await Promise.all(VARIABLE_KEYS.map((v) => cloudService.getSeries(key, v, { from, to, maxPoints: 200 })))
    const variables = {} as Summary['variables']
    series.forEach((s, i) => {
      const pts = s.points.filter((p) => p.avg !== null)
      const n = pts.reduce((a, p) => a + p.count, 0)
      variables[VARIABLE_KEYS[i]!] = {
        unit: s.unit, count: n,
        avg: n ? pts.reduce((a, p) => a + (p.avg ?? 0) * p.count, 0) / n : null,
        min: pts.length ? Math.min(...pts.map((p) => p.min ?? Infinity)) : null,
        max: pts.length ? Math.max(...pts.map((p) => p.max ?? -Infinity)) : null,
      }
    })
    const samples = (count?: 'exact') => sb.from('view_api_telemetria').select('fecha_referencia', { count })
      .eq('cod_dispositivo', key).gte('fecha_referencia', from).lte('fecha_referencia', to)
    const [oldest, newest] = await Promise.all([
      samples('exact').order('fecha_referencia', { ascending: true }).limit(1),
      samples().order('fecha_referencia', { ascending: false }).limit(1),
    ])
    if (oldest.error) fail(oldest.error)
    if (newest.error) fail(newest.error)
    const usage = await must<Row[]>(sb.rpc('fn_uso_bomba', { p_cod_dispositivo: key, p_desde: from, p_hasta: to }))
    const u = usage?.[0] ?? { num_ciclos: 0, num_segundos_activa: 0 }
    const count = async (tipo: string) => {
      const { count: c, error } = await sb.from('view_api_evento').select('id_evento', { count: 'exact', head: true })
        .eq('cod_dispositivo', key).eq('cod_tipo_evento', tipo).gte('fecha_evento', from).lte('fecha_evento', to)
      if (error) fail(error)
      return c ?? 0
    }
    const types = ['TANK_EMERGENCY', 'SENSOR_FAILURE', 'COMMAND_REJECTED', 'SAFETY_BLOCK'] as const
    const byType = Object.fromEntries(await Promise.all(types.map(async (type) => [type, await count(type)])))
    const secs = Number(u.num_segundos_activa ?? 0)
    return {
      device_id: key, from, to, rows: oldest.count ?? 0, variables,
      first_at: oldest.data?.[0]?.fecha_referencia ?? null, last_at: newest.data?.[0]?.fecha_referencia ?? null,
      pump: {
        cycles: Number(u.num_ciclos ?? 0), active_seconds: secs,
        estimated_water_l: Math.round(((secs * 240) / 3600) * 100) / 100, is_estimate: true,
        note: 'Estimación a partir del caudal nominal (240 L/h) y la duración derivada de marcas de tiempo. No existe caudalímetro: no es una medición.',
      },
      events: {
        by_type: byType, tank_emergencies: byType.TANK_EMERGENCY ?? 0,
        sensor_failures: byType.SENSOR_FAILURE ?? 0,
        rejected_commands: (byType.COMMAND_REJECTED ?? 0) + (byType.SAFETY_BLOCK ?? 0),
      },
    }
  },

  async exportCsv(key, q) {
    const MAX = 50_000
    const cols = ['recorded_at', 'timestamp_source', 'received_at', 'processed_at', 'reference_at', 'sesion_arranque', 'secuencia', 'device_id', 'source', 'simulated', 'humedad_suelo',
      'distancia_tanque_cm', 'temperatura_ambiente', 'humedad_ambiente', 'iluminacion_pct', 'adc_suelo', 'adc_luz', 'bomba', 'iluminacion',
      'buzzer', 'indicador', 'bloqueo_tiempo']
    const lines = [cols.join(',')]
    for (let page = 1; lines.length < MAX; page++) {
      const p = await cloudService.getTelemetryPage(key, { ...q, page, pageSize: 1000 })
      // N/D se exporta como celda vacía, nunca como 0
      for (const r of p.items) lines.push(cols.map((c) => String((r as unknown as Row)[c] ?? '')).join(','))
      if (p.items.length < 1000) break
    }
    const sim = (await cloudService.listDevices()).find((d) => d.id === key)?.simulated
    return { blob: new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }), filename: `telemetria_${sim ? 'SIMULADO_' : ''}${key}.csv` }
  },

  async getConfig(key) {
    const row = await must<Row | null>(getClient().from('view_api_configuracion').select('*').eq('cod_dispositivo', key).maybeSingle())
    return toConfig(key, row)
  },
  async updateConfig(key, values, expectedVersion) {
    await must<unknown>(getClient().rpc('fn_actualizar_configuracion_deseada', { p_cod_dispositivo: key, p_valores: values, p_version_esperada: expectedVersion }))
    return cloudService.getConfig(key)
  },
  async restoreConfig(key) {
    await must<unknown>(getClient().rpc('fn_restaurar_configuracion', { p_cod_dispositivo: key }))
    return cloudService.getConfig(key)
  },

  async sendCommand(key, req: CommandRequest) {
    const valor = req.estado
    const id = req.command_id ?? crypto.randomUUID()
    await must<unknown>(
      getClient().rpc('fn_solicitar_comando', {
        p_cod_dispositivo: key, p_cod_tipo_comando: req.comando, p_cod_valor: valor,
        p_duracion_s: req.duracion_s ?? null, p_id_comando: id, p_ttl_s: req.ttl_s ?? 20,
      }),
    )
    const cmd = await cloudService.getCommand(id)
    if (cmd.state === 'RECHAZADO') {
      // mismo contrato que el backend local (409 COMMAND_BLOCKED)
      throw new ApiError(409, 'COMMAND_BLOCKED', `Orden bloqueada: ${cmd.reason_text ?? ''}`, { command: cmd, reasons: cmd.reason ? [cmd.reason] : [] })
    }
    return cmd
  },
  async listCommands(key, page = 1, pageSize = 15) {
    const lo = (page - 1) * pageSize
    const { data, count, error } = await getClient().from('view_api_comando').select('*', { count: 'exact' })
      .eq('cod_dispositivo', key).order('fecha_creacion', { ascending: false }).range(lo, lo + pageSize - 1)
    if (error) fail(error)
    return { items: (data ?? []).map((r) => toCommand(r as Row)), total: count ?? 0, page, page_size: pageSize }
  },
  async getCommand(id) {
    return toCommand(await must<Row>(getClient().from('view_api_comando').select('*').eq('id_comando', id).single()))
  },

  async listEvents(f: EventFilters): Promise<Page<GardenEvent>> {
    const page = f.page ?? 1
    const size = f.pageSize ?? 50
    let q = getClient().from('view_api_evento').select('*', { count: 'exact' })
    if (f.deviceId) q = q.eq('cod_dispositivo', f.deviceId)
    if (f.severities?.length) q = q.in('cod_severidad', f.severities)
    if (f.types?.length) q = q.in('cod_tipo_evento', f.types)
    if (f.categoria) q = q.eq('cod_categoria_evento', f.categoria)
    if (f.from) q = q.gte('fecha_evento', f.from)
    if (f.to) q = q.lte('fecha_evento', f.to)
    const lo = (page - 1) * size
    const { data, count, error } = await q.order('fecha_evento', { ascending: false }).range(lo, lo + size - 1)
    if (error) fail(error)
    return { items: (data ?? []).map((r) => toEvent(r as Row)), total: count ?? 0, page, page_size: size }
  },

  async getSystem(): Promise<SystemInfo> {
    const devs = await cloudService.listDevices()
    const caps = devs.some((d) => d.adapter === 'serial_usb')
      ? (await getClient().from('view_api_capacidad_comando_serial').select('cod_dispositivo, cod_tipo_comando')).data ?? []
      : []
    const newest = devs.map((d) => d.last_seen_at).filter(Boolean).sort().pop() ?? null
    return {
      adapters: devs.map((d) => {
        const cmds = caps.filter((c) => c.cod_dispositivo === d.id).map((c) => c.cod_tipo_comando)
        return {
        device_id: d.id, kind: d.adapter, simulated: d.simulated, state: 'running' as const,
        connected: d.connection === 'ONLINE', last_message_at: d.last_seen_at, last_error: null,
        messages_received: null, invalid_messages: null, duplicates: null, reconnects: null,
          note: 'Estado leído desde Supabase y actualizado por el puente local.',
          ...(d.adapter === 'serial_usb' ? { read_only: cmds.length === 0, details: { protocol: { capabilities: { cmds } } } } : {}),
        }
      }),
      real_adapter_options: {},
      ws_clients: 0,
      cloud_sync: { enabled: true, online: newest ? Date.now() - new Date(newest).getTime() < 45_000 : false, last_success_at: newest },
      retention_days: null, persist_interval_s: null,
    }
  },

  /** Los errores de calidad viven en `quality_schema`; sólo se muestran si el administrador publicó `view_api_error_calidad`. */
  async getQualityErrors(key, q) {
    const page = q.page ?? 1
    const size = q.pageSize ?? 10
    let query = getClient().from('view_api_error_calidad').select('*', { count: 'exact' }).eq('cod_dispositivo', key)
    if (q.from) query = query.gte('fecha_deteccion', q.from)
    if (q.to) query = query.lte('fecha_deteccion', q.to)
    const lo = (page - 1) * size
    const { data, count, error } = await query.order('fecha_deteccion', { ascending: false }).range(lo, lo + size - 1)
    if (error) throw new Error('Vista de calidad no publicada o sin permiso en Supabase: no disponible con esta fuente.')
    return { items: (data ?? []).map((r) => toQualityError(r as Row)), total: count ?? 0, page, page_size: size }
  },
  async getInventory(key): Promise<InventoryItem[]> {
    const rows = await must<Row[]>(getClient().from('view_api_inventario').select('*').eq('cod_dispositivo', key))
    return rows.map(toInventoryItem)
  },

  async getQualitySummary(key, q): Promise<QualitySummary> {
    const tipos: QualityErrorType[] = ['FUERA_DE_RANGO', 'SENSOR_FALLO', 'ESQUEMA_INVALIDO', 'DUPLICADO', 'FUERA_DE_ORDEN', 'DISPOSITIVO_NO_REGISTRADO', 'RELOJ_NO_CONFIABLE']
    const por_tipo: QualitySummary['por_tipo'] = {}
    let total = 0
    for (const t of tipos) {
      let query = getClient().from('view_api_error_calidad').select('id_error_calidad', { count: 'exact', head: true })
        .eq('cod_dispositivo', key).eq('cod_tipo_error_calidad', t)
      if (q?.from) query = query.gte('fecha_deteccion', q.from)
      if (q?.to) query = query.lte('fecha_deteccion', q.to)
      const { count, error } = await query
      if (error) throw new Error('Vista de calidad no publicada o sin permiso en Supabase: no disponible con esta fuente.')
      if (count) { por_tipo[t] = count; total += count }
    }
    return { por_tipo, total }
  },

  async listMaintenanceTypes(): Promise<MaintenanceType[]> {
    const rows = await maintenanceMissing(() => must<Row[]>(getClient().from('view_api_tipo_mantenimiento').select('*')))
    return rows.map((r) => ({ code: String(r.cod_tipo_mantenimiento), label: String(r.desc_tipo_mantenimiento) }))
  },
  async listMaintenance(key): Promise<MaintenanceEntry[]> {
    const rows = await maintenanceMissing(() =>
      must<Row[]>(getClient().from('view_api_mantenimiento').select('*').eq('cod_dispositivo', key)
        .order('fecha_realizado', { ascending: false }).order('id_mantenimiento', { ascending: false }).limit(200)),
    )
    return rows.map(toMaintenance)
  },
  async addMaintenance(key, input: MaintenanceInput): Promise<MaintenanceEntry> {
    const row = await maintenanceMissing(() =>
      must<Row>(getClient().rpc('fn_registrar_mantenimiento', {
        p_cod_dispositivo: key, p_cod_tipo_mantenimiento: input.type, p_desc_detalle: input.detail,
        p_cod_componente: input.component || null, p_fecha_realizado: input.performed_at || null,
      })),
    )
    return toMaintenance(row)
  },
  async voidMaintenance(id, reason): Promise<MaintenanceEntry> {
    try {
      const row = await maintenanceMissing(() =>
        must<Row>(getClient().rpc('fn_anular_mantenimiento', { p_id_mantenimiento: id, p_motivo: reason })),
      )
      return toMaintenance(row)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DEVICE_NOT_FOUND') throw new ApiError(404, 'NOT_FOUND', 'Registro de mantenimiento no encontrado.')
      throw e
    }
  },

  async getDevicePlant(key): Promise<DevicePlant | null> {
    const rows = await plantsMissing(() =>
      must<Row[]>(getClient().from('view_api_planta_dispositivo').select('*').eq('cod_dispositivo', key).eq('es_vigente', true).limit(1)),
    )
    return rows[0] ? toDevicePlant(rows[0]) : null
  },
  async listDevicePlants(key, page, pageSize): Promise<Page<DevicePlant>> {
    return plantsMissing(async () => {
      const lo = (page - 1) * pageSize
      const { data, count, error } = await getClient().from('view_api_planta_dispositivo')
        .select('*', { count: 'exact' }).eq('cod_dispositivo', key)
        .order('num_version', { ascending: false }).range(lo, lo + pageSize - 1)
      if (error) fail(error)
      return { items: (data ?? []).map(toDevicePlant), total: count ?? 0, page, page_size: pageSize }
    })
  },
  async assignDevicePlant(key, input: PlantAssignInput): Promise<DevicePlant> {
    const row = await plantsMissing(() =>
      must<Row>(getClient().rpc('fn_asignar_planta', {
        p_cod_dispositivo: key, p_cod_estado_identificacion: input.identification_state,
        p_cod_especie_planta: input.species_id, p_desc_nombre_personalizado: input.custom_name || null,
        p_desc_notas: input.notes || null, p_desc_version_catalogo: input.catalog_version ?? null,
      })),
    )
    return toDevicePlant(row)
  },

  listScenarios: async () => [],
  setScenario: unsupported('El control del simulador'),
  setFault: unsupported('La inyección de fallos'),
  switchAdapter: unsupported('El cambio de adaptador'),

  /** Realtime SOLO como señal de invalidación: se vuelve a leer por las vistas de api_schema (RLS aplica en ambas rutas). */
  subscribe(key, onMessage, onState) {
    const sb = getClient()
    let channel: ReturnType<ApiClient['channel']> | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelled = false
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void Promise.all([cloudService.getStatus(key), cloudService.getConfig(key)]).then(([status, config]) => {
          if (cancelled) return
          onMessage({ type: 'status', data: status })
          if (status.telemetry) onMessage({ type: 'telemetry', data: status.telemetry })
          onMessage({ type: 'config', data: config })
          onMessage({ type: 'resync' })
        }).catch(() => { /* el siguiente cambio reintentará */ })
      }, 300)
    }
    onState('connecting')
    channel = sb
      .channel(`garden-${key}`)
      .on('postgres_changes', { event: '*', schema: 'core_schema', table: 'tbl_estado_actual' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'core_schema', table: 'tbl_comando' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'core_schema', table: 'tbl_alerta' }, refresh)
      .subscribe((s) => onState(s === 'SUBSCRIBED' ? 'open' : 'closed'))
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (channel) void sb.removeChannel(channel)
    }
  },
}
