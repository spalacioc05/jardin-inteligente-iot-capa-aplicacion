/** Estado solicitado frente a estado confirmado de un actuador, motivos de bloqueo y capacidad real del adaptador.
 *
 *  Principios:
 *   · SOLICITADO = la última orden registrada para ese actuador (lo que alguien pidió).
 *   · CONFIRMADO = lo que el dispositivo REPORTA en su última telemetría (lo que realmente hace).
 *   · Una orden «enviada» no es una orden ejecutada: sólo el dispositivo confirma.
 *   · Si no hay telemetría, el estado es «Desconocido»: jamás «Apagada».
 */
import type { AdapterKind, Command, CommandKind, CommandState, Telemetry } from '@/types/api'

export type Actuator = 'bomba' | 'iluminacion'

const KINDS: Record<Actuator, CommandKind> = { bomba: 'RIEGO_MANUAL', iluminacion: 'ILUMINACION_MANUAL' }

export type Phase = 'sin_orden' | 'esperando_confirmacion' | 'confirmada' | 'rechazada' | 'expirada' | 'fallida' | 'diferencia'

export interface ActuatorView {
  actuator: Actuator
  confirmed: { on: boolean | null; label: 'Encendida' | 'Apagada' | 'Desconocido'; at: string | null }
  requested: { label: string; state: CommandState; at: string; id: string; reason: string | null } | null
  phase: Phase
  /** Frase breve y honesta que explica la relación entre lo solicitado y lo confirmado. */
  summary: string
}

const STATE_TEXT: Record<CommandState, string> = {
  PENDIENTE: 'pendiente de envío', ENVIADO: 'enviada, esperando confirmación', CONFIRMADO: 'confirmada por el dispositivo',
  RECHAZADO: 'rechazada', EXPIRADO: 'expirada sin confirmación', FALLIDO: 'fallida',
}

export function requestedLabel(c: Pick<Command, 'comando' | 'estado_solicitado' | 'duracion_s'>): string {
  const on = c.estado_solicitado === 'ON'
  if (c.comando === 'RIEGO_MANUAL') return on ? `Regar${c.duracion_s ? ` ${c.duracion_s} s` : ''}` : 'Detener la bomba'
  if (c.comando === 'ILUMINACION_MANUAL') return on ? 'Encender la luz' : 'Apagar la luz'
  return `${c.comando} · ${c.estado_solicitado}`
}

export function deriveActuatorView(actuator: Actuator, commands: Command[], t: Telemetry | null, lastMeasurementAt: string | null, nowMs: number): ActuatorView {
  const on = t ? (actuator === 'bomba' ? t.bomba : t.iluminacion) : null
  const confirmed = { on, label: on === null ? ('Desconocido' as const) : on ? ('Encendida' as const) : ('Apagada' as const), at: t ? lastMeasurementAt : null }
  const last = commands.filter((c) => c.comando === KINDS[actuator]).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null
  if (!last) return { actuator, confirmed, requested: null, phase: 'sin_orden', summary: `Sin órdenes manuales registradas. Estado reportado: ${confirmed.label.toLowerCase()}.` }
  const requested = { label: requestedLabel(last), state: last.state, at: last.created_at, id: last.id, reason: last.reason }
  const open = last.state === 'PENDIENTE' || last.state === 'ENVIADO'
  let phase: Phase
  let summary: string
  if (open && Date.parse(last.expires_at) < nowMs) {
    phase = 'expirada'; summary = 'La orden superó su caducidad sin confirmación del dispositivo.'
  } else if (open) {
    phase = 'esperando_confirmacion'; summary = 'Orden enviada: el actuador no cambia hasta que el dispositivo la confirme.'
  } else if (last.state === 'CONFIRMADO') {
    const wantsOn = last.estado_solicitado === 'ON'
    // un riego con duración vuelve a apagarse solo: sólo hay diferencia mientras debería seguir encendido
    const still = actuator === 'bomba' ? !wantsOn || nowMs < Date.parse(last.resolved_at ?? last.created_at) + (last.duracion_s ?? 0) * 1000 : true
    if (on !== null && still && on !== wantsOn) { phase = 'diferencia'; summary = `El dispositivo confirmó la orden, pero ahora reporta «${confirmed.label.toLowerCase()}»: pudo cambiar después (modo automático, protección o nueva orden).` }
    else { phase = 'confirmada'; summary = `Orden ${STATE_TEXT.CONFIRMADO}${last.resolved_at ? '' : ''}.` }
  } else if (last.state === 'RECHAZADO') {
    phase = 'rechazada'; summary = 'La orden fue rechazada y no actuó sobre el dispositivo.'
  } else if (last.state === 'EXPIRADO') {
    phase = 'expirada'; summary = 'La orden expiró sin confirmación: el estado del actuador no cambió por ella.'
  } else {
    phase = 'fallida'; summary = 'La orden no pudo entregarse al dispositivo.'
  }
  return { actuator, confirmed, requested, phase, summary }
}

// ───────────────────────────── disponibilidad: por qué un botón está deshabilitado ─────────────────────────────

export interface Availability {
  allowed: boolean
  /** Códigos de motivo (los de `REASON_LABEL`) o textos propios de la pantalla. */
  reasons: string[]
}

export function controlAvailability(opts: { canControl: boolean; online: boolean; blockers?: string[]; extra?: string[] }): Availability {
  const reasons: string[] = []
  if (!opts.canControl) reasons.push('SIN_PERMISO')
  if (!opts.online) reasons.push('DISPOSITIVO_DESCONECTADO')
  for (const b of opts.blockers ?? []) if (!reasons.includes(b)) reasons.push(b)
  for (const e of opts.extra ?? []) reasons.push(e)
  return { allowed: reasons.length === 0, reasons }
}

export const EXTRA_REASON: Record<string, string> = {
  SIN_PERMISO: 'Su rol (observador) sólo permite consultar',
  LUZ_EN_AUTOMATICO: 'La iluminación está en modo automático: cambie a manual para controlarla',
  LUZ_YA_ENCENDIDA: 'La luz ya está encendida',
  LUZ_YA_APAGADA: 'La luz ya está apagada',
  BOMBA_APAGADA: 'La bomba no está en marcha',
  FUENTE_SOLO_LECTURA: 'Esta fuente no admite la orden (USB serial de sólo lectura o capacidad no declarada por el firmware)',
}

// ───────────────────────────── capacidad real del adaptador ─────────────────────────────

export interface AdapterCapability {
  label: string
  /** Órdenes que el adaptador puede entregar. */
  commands: Record<CommandKind, boolean>
  /** Cómo se sabe que la orden se ejecutó. */
  confirmation: string
  /** ¿Existe validación con hardware real documentada en este proyecto? */
  validatedWithHardware: boolean
  note: string
}

const ALL: Record<CommandKind, boolean> = { RIEGO_MANUAL: true, ILUMINACION_MANUAL: true, MODO_BOMBA: true, MODO_ILUMINACION: true }

/** Derivado del código de cada adaptador del backend (send_command). */
export const ADAPTER_CAPABILITIES: Record<AdapterKind, AdapterCapability> = {
  simulator: { label: 'Simulador', commands: ALL, confirmation: 'Confirma el propio simulador de software (sin hardware).', validatedWithHardware: false, note: 'Nada de lo que se envíe aquí actúa sobre el montaje físico.' },
  http: { label: 'HTTP directo', commands: ALL, confirmation: 'La ESP32 responde con el acuse de la orden; sin acuse la orden caduca.', validatedWithHardware: false, note: 'Entrega por POST al firmware. No se ha validado con el montaje real.' },
  mqtt: { label: 'MQTTS', commands: ALL, confirmation: 'La ESP32 publica el acuse en su tópico; sin acuse la orden caduca.', validatedWithHardware: false, note: 'Entrega por publicación MQTT. No se ha validado con el montaje real.' },
  rainmaker: { label: 'ESP RainMaker', commands: { ...ALL, MODO_BOMBA: false, MODO_ILUMINACION: false }, confirmation: 'RainMaker no confirma la ejecución: se confirma sólo si el parámetro reportado por el nodo coincide antes de que caduque.', validatedWithHardware: false, note: 'Adaptador pendiente de validación (formato de nube no verificado). No soporta cambiar el modo.' },
  serial_usb: { label: 'USB serial (sólo lectura)', commands: { RIEGO_MANUAL: false, ILUMINACION_MANUAL: false, MODO_BOMBA: false, MODO_ILUMINACION: false }, confirmation: 'No aplica: el firmware actual sólo transmite; no recibe órdenes ni devuelve acuses.', validatedWithHardware: true, note: 'Lectura validada con el montaje real (3 dic 2026). El control permanece autónomo en la ESP32; esta aplicación no puede accionar la bomba ni la iluminación.' },
  none: { label: 'Sin configurar', commands: { RIEGO_MANUAL: false, ILUMINACION_MANUAL: false, MODO_BOMBA: false, MODO_ILUMINACION: false }, confirmation: 'No hay enlace con un dispositivo.', validatedWithHardware: false, note: 'No es posible enviar órdenes.' },
}

export interface CapabilityView {
  capability: AdapterCapability
  /** ¿Puede esta fuente enviar la orden? */
  supports: (c: CommandKind) => boolean
  /** Advertencia que debe verse junto a los controles, o null. */
  warning: string | null
}

/** Capacidades REALES negociadas en tiempo de ejecución (USB serial: lo que el firmware declaró en `caps`). */
export interface RuntimeCapability { readOnly: boolean; commands: CommandKind[] | null }

/** Extrae las capacidades en vivo de la salud del adaptador (`details.protocol.capabilities.cmds`). */
export function runtimeCapability(health: { read_only?: boolean; details?: Record<string, unknown> | null } | undefined): RuntimeCapability | undefined {
  if (!health) return undefined
  const proto = health.details?.protocol as { capabilities?: { cmds?: unknown } | null } | undefined
  const cmds = proto?.capabilities?.cmds
  const known: CommandKind[] = ['RIEGO_MANUAL', 'ILUMINACION_MANUAL', 'MODO_BOMBA', 'MODO_ILUMINACION']
  return { readOnly: health.read_only ?? false, commands: Array.isArray(cmds) ? known.filter((k) => cmds.includes(k)) : null }
}

export function adapterCapabilityView(adapter: AdapterKind, simulated: boolean, serviceKind: 'local' | 'cloud', runtime?: RuntimeCapability): CapabilityView {
  let capability = ADAPTER_CAPABILITIES[adapter] ?? ADAPTER_CAPABILITIES.none
  if (adapter === 'serial_usb' && runtime && !runtime.readOnly && runtime.commands) {
    // firmware bidireccional + órdenes habilitadas: sólo lo que el firmware declaró
    const cmds = runtime.commands
    capability = {
      ...capability,
      label: 'USB serial bidireccional',
      commands: { RIEGO_MANUAL: cmds.includes('RIEGO_MANUAL'), ILUMINACION_MANUAL: cmds.includes('ILUMINACION_MANUAL'), MODO_BOMBA: cmds.includes('MODO_BOMBA'), MODO_ILUMINACION: cmds.includes('MODO_ILUMINACION') },
      confirmation: 'El firmware confirma cada orden con un acuse correlacionado por UUID tras leer sus salidas; sin acuse la orden caduca.',
      note: 'Las protecciones del firmware (nivel, suelo, 30 s, reposo) prevalecen sobre cualquier orden. Si se pierde el latido, vuelve solo a automático.',
    }
  }
  let warning: string | null = null
  if (simulated) warning = 'Dispositivo SIMULADO: las órdenes no actúan sobre el hardware real.'
  else if (adapter === 'serial_usb') warning = runtime && !runtime.readOnly
    ? 'Montaje real por USB con firmware bidireccional: el firmware decide en última instancia; confirme siempre el efecto en el montaje.'
    : 'Montaje real conectado por USB en modo de sólo lectura: las órdenes y la configuración remota están deshabilitadas; el firmware decide solo sobre bomba e iluminación.'
  else if (adapter === 'none') warning = 'Sin adaptador configurado: no se pueden enviar órdenes.'
  else if (!capability.validatedWithHardware) warning = `Adaptador ${capability.label} sin validación con hardware real documentada: confirme siempre el efecto en el montaje.`
  if (serviceKind === 'cloud' && !simulated) warning = `${warning ?? ''} Modo nube: la orden se registra con caducidad; esta aplicación no la entrega por sí misma al dispositivo.`.trim()
  return { capability, supports: (c) => capability.commands[c], warning }
}
