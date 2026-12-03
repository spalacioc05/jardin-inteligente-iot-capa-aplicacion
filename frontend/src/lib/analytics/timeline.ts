/** Línea de tiempo unificada y explicación «¿Por qué ocurrió esto?».
 *
 *  Une eventos, órdenes, ciclos de riego reconstruidos y mantenimientos de UN solo origen (real o simulado).
 *  Cada línea de explicación declara su BASE, para que nunca se confunda lo medido con lo supuesto:
 *    · reportado  — lo informó el dispositivo (telemetría, evento, confirmación de orden).
 *    · inferido   — lo deduce esta aplicación a partir de lo reportado (puede ser incorrecto).
 *    · regla      — regla documentada del firmware (no es una medición del momento).
 *    · registrado — texto que escribió una persona (bitácora de mantenimiento).
 *  Determinista y sin E/S: el mismo conjunto de datos produce siempre la misma línea de tiempo.
 */
import type { Command, GardenEvent, MaintenanceEntry, Severity } from '@/types/api'
import { EMERGENCY_CM, PUMP_CUTOFF_CM } from '@/lib/rules'
import { EVENT_META } from '@/lib/events'
import { componentLabel } from '@/lib/maintenance'
import type { Cycle } from './cycles'
import type { Sample } from './samples'

export type Basis = 'reportado' | 'inferido' | 'regla' | 'registrado'
export interface Explanation { text: string; basis: Basis }
export type TimelineSource = 'evento' | 'orden' | 'ciclo' | 'mantenimiento'

export interface TimelineItem {
  id: string
  t: number
  source: TimelineSource
  title: string
  /** Texto original (mensaje del evento, detalle del mantenimiento…). */
  detail: string | null
  severity: Severity
  simulated: boolean
  explanation: Explanation[]
}

export interface TimelineInput {
  simulated: boolean
  events: GardenEvent[]
  commands: Command[]
  cycles: Cycle[]
  maintenance: MaintenanceEntry[]
  samples: Sample[]
  soilThreshold: number | null
}

/** Telemetría más cercana ANTES (o en) el instante, dentro de la tolerancia; null si no hay contexto. */
export function sampleBefore(samples: readonly Sample[], t: number, toleranceMs = 30_000): Sample | null {
  let best: Sample | null = null
  for (const s of samples) {
    if (s.t > t) break // las muestras llegan ordenadas por tiempo
    best = s
  }
  return best && t - best.t <= toleranceMs ? best : null
}

const fmt = (v: number, d = 1) => v.toFixed(d).replace('.', ',')
const COMMAND_TEXT: Record<string, string> = {
  RIEGO_MANUAL: 'riego manual', ILUMINACION_MANUAL: 'iluminación manual', MODO_BOMBA: 'modo de la bomba', MODO_ILUMINACION: 'modo de la iluminación',
}

function tankLine(s: Sample | null): Explanation | null {
  if (!s || s.distance === null) return null
  const zone = s.distance < PUMP_CUTOFF_CM ? 'nivel seguro' : s.distance <= EMERGENCY_CM ? 'advertencia: la bomba no puede arrancar' : 'emergencia: bomba bloqueada, LED rojo y buzzer'
  return { text: `Distancia al agua reportada: ${fmt(s.distance)} cm (${zone}).`, basis: 'reportado' }
}

function explainEvent(e: GardenEvent, ctx: TimelineInput, t: number): Explanation[] {
  const out: Explanation[] = []
  const s = sampleBefore(ctx.samples, t)
  const thr = ctx.soilThreshold
  const det = e.details
  const causa = typeof det.causa === 'string' ? det.causa : null
  const motivo = typeof det.motivo === 'string' ? det.motivo : null

  switch (e.type) {
    case 'PUMP_START': {
      if (s?.mode === 'AUTO' && s.soil !== null) {
        out.push({ text: `Modo reportado: AUTO. Humedad relativa reportada: ${fmt(s.soil)} % (${thr === null ? 'umbral no disponible' : `umbral configurado: ${fmt(thr, 0)} %`}).`, basis: 'reportado' })
        if (thr !== null && s.soil < thr) out.push({ text: 'En automático la bomba arranca si el suelo está bajo el umbral, el tanque es seguro y no hay reposo obligatorio.', basis: 'regla' })
      } else if (s?.mode === 'MANUAL') {
        const cmd = ctx.commands.find((c) => c.comando === 'RIEGO_MANUAL' && c.estado_solicitado === 'ON' && c.state === 'CONFIRMADO' && Math.abs(Date.parse(c.created_at) - t) <= 60_000)
        out.push(cmd
          ? { text: `Orden manual de riego${cmd.requested_by ? ` pedida por ${cmd.requested_by}` : ''} y confirmada por el dispositivo.`, basis: 'reportado' }
          : { text: 'Modo reportado: MANUAL. No hay una orden confirmada en la ventana que explique el arranque.', basis: 'inferido' })
      } else {
        out.push({ text: 'Sin telemetría cercana: no se puede indicar el modo ni la humedad en ese instante.', basis: 'inferido' })
      }
      const tank = tankLine(s)
      if (tank) out.push(tank)
      break
    }
    case 'PUMP_STOP': {
      const cyc = ctx.cycles.find((c) => c.endMs !== null && Math.abs(c.endMs - t) <= 15_000)
      if (causa) out.push({ text: `Causa informada por el dispositivo: ${causa}${motivo ? ` (${motivo})` : ''}.`, basis: 'reportado' })
      if (cyc?.stopCause) out.push({ text: `${cyc.stopCause.text}.`, basis: 'inferido' })
      if (cyc?.durationS !== null && cyc?.durationS !== undefined) out.push({ text: `Duración observada: ${fmt(cyc.durationS, 0)} s (± ${cyc.uncertaintyS ?? '?'} s por el muestreo).`, basis: 'reportado' })
      if (!causa && !cyc) out.push({ text: 'El dispositivo no informó la causa y no hay un ciclo completo que permita inferirla.', basis: 'inferido' })
      break
    }
    case 'SAFETY_BLOCK':
      out.push({ text: causa === 'TIEMPO_MAXIMO' ? 'La bomba funcionó el máximo continuo permitido (30 s) y el firmware la detuvo.' : `Bloqueo informado por el dispositivo${motivo ? `: ${motivo}` : ''}.`, basis: causa === 'TIEMPO_MAXIMO' ? 'regla' : 'reportado' })
      break
    case 'TANK_EMERGENCY':
    case 'TANK_WARNING':
    case 'TANK_NORMAL': {
      const tank = tankLine(s)
      out.push(tank ?? { text: 'Sin telemetría cercana para mostrar la distancia medida.', basis: 'inferido' })
      if (e.type === 'TANK_EMERGENCY') out.push({ text: 'Con distancia > 5 cm o ultrasónico inválido: LED rojo, buzzer y bomba bloqueada (independiente de la iluminación).', basis: 'regla' })
      if (e.type === 'TANK_WARNING') out.push({ text: 'Entre 4 y 5 cm: LED amarillo; la bomba no puede arrancar.', basis: 'regla' })
      break
    }
    case 'SENSOR_FAILURE':
    case 'SENSOR_RECOVERED': {
      const sensor = typeof det.sensor === 'string' ? det.sensor : null
      out.push({ text: `${e.type === 'SENSOR_FAILURE' ? 'Fallo' : 'Recuperación'} informado por el dispositivo${sensor ? ` para el sensor «${sensor}»` : ''}.`, basis: 'reportado' })
      if (e.type === 'SENSOR_FAILURE') out.push({ text: 'Una lectura inválida se guarda como ausente (nunca como 0) y no alimenta el análisis.', basis: 'regla' })
      break
    }
    case 'DEVICE_OFFLINE':
      out.push({ text: 'El sistema dejó de recibir mensajes del dispositivo durante más tiempo del permitido.', basis: 'regla' })
      out.push({ text: 'No se sabe si el dispositivo se apagó, perdió la red o el enlace falló: sólo se sabe que no llegan datos.', basis: 'inferido' })
      break
    case 'DEVICE_ONLINE':
      out.push({ text: 'Volvió a llegar telemetría del dispositivo.', basis: 'reportado' })
      break
    case 'COMMAND_REJECTED':
      out.push({ text: `Orden rechazada${motivo ? `: ${motivo}` : ''}. Las órdenes sólo se ejecutan si las reglas de seguridad lo permiten.`, basis: 'reportado' })
      break
    case 'CONFIG_CHANGE':
    case 'CONFIG_APPLIED':
    case 'MODE_CHANGE':
    case 'LIGHT_ON':
    case 'LIGHT_OFF':
    case 'SAFETY_INCONSISTENCY':
    case 'SYSTEM':
      out.push({ text: 'Evento informado por el dispositivo o por el sistema; no hay más contexto medido para explicarlo.', basis: 'reportado' })
      break
  }
  return out
}

function explainCommand(c: Command): Explanation[] {
  const out: Explanation[] = [{ text: `Solicitada por ${c.requested_by ?? 'usuario desconocido'} (origen ${c.origin === 'cloud' ? 'nube' : 'local'}).`, basis: 'registrado' }]
  if (c.state === 'CONFIRMADO') out.push({ text: 'El dispositivo confirmó la orden: sólo entonces se considera ejecutada.', basis: 'reportado' })
  else if (c.state === 'RECHAZADO') out.push({ text: `Rechazada${c.reason_text ? `: ${c.reason_text}` : ''}.`, basis: 'reportado' })
  else if (c.state === 'EXPIRADO') out.push({ text: 'Caducó sin confirmación del dispositivo: NO se asume ejecutada.', basis: 'regla' })
  else if (c.state === 'FALLIDO') out.push({ text: `No se pudo entregar${c.reason_text ? `: ${c.reason_text}` : ''}.`, basis: 'reportado' })
  else out.push({ text: 'Aún sin confirmación del dispositivo.', basis: 'reportado' })
  return out
}

function explainCycle(c: Cycle): Explanation[] {
  const out: Explanation[] = [{ text: `Arranque: ${c.startCause}.`, basis: 'reportado' }]
  if (c.stopCause) out.push({ text: `Parada: ${c.stopCause.text}.`, basis: 'inferido' })
  if (c.durationS !== null) out.push({ text: `Duración observada ${fmt(c.durationS, 0)} s (± ${c.uncertaintyS ?? '?'} s).`, basis: 'reportado' })
  if (c.soilBefore !== null && c.soilAfter !== null) out.push({ text: `Humedad relativa: ${fmt(c.soilBefore)} → ${fmt(c.soilAfter)} % (indicador relativo, no volumétrico).`, basis: 'reportado' })
  if (c.nominalVolumeL !== null) out.push({ text: `Volumen NOMINAL ≈ ${fmt(c.nominalVolumeL, 2)} L (caudal nominal 240 L/h; no medido).`, basis: 'inferido' })
  for (const n of c.notes) out.push({ text: n, basis: 'inferido' })
  return out
}

function explainMaintenance(m: MaintenanceEntry): Explanation[] {
  const out: Explanation[] = [
    { text: `Registrado por ${m.registered_by || 'persona desconocida'}; componente: ${componentLabel(m.component)}.`, basis: 'registrado' },
    { text: 'Es el relato de una persona, no una medición del dispositivo.', basis: 'registrado' },
  ]
  if (m.voided) out.push({ text: `ANULADO. Motivo: ${m.void_reason ?? 'sin motivo'}.`, basis: 'registrado' })
  return out
}

export function buildTimeline(input: TimelineInput): TimelineItem[] {
  const items: TimelineItem[] = []
  const same = <T extends { simulated: boolean }>(x: T) => x.simulated === input.simulated // un solo origen

  for (const e of input.events.filter(same)) {
    const t = Date.parse(e.occurred_at)
    if (!Number.isFinite(t)) continue
    items.push({
      id: `evento:${e.id}`, t, source: 'evento', title: EVENT_META[e.type]?.label ?? e.type, detail: e.message || null,
      severity: e.severity, simulated: e.simulated, explanation: explainEvent(e, input, t),
    })
  }
  for (const c of input.commands.filter(same)) {
    const t = Date.parse(c.created_at)
    if (!Number.isFinite(t)) continue
    const what = COMMAND_TEXT[c.comando] ?? c.comando
    items.push({
      id: `orden:${c.id}`, t, source: 'orden', title: `Orden: ${what} ${c.estado_solicitado}${c.duracion_s ? ` (${c.duracion_s} s)` : ''}`,
      detail: `Estado: ${c.state}`, severity: c.state === 'RECHAZADO' || c.state === 'FALLIDO' ? 'warning' : 'info', simulated: c.simulated, explanation: explainCommand(c),
    })
  }
  for (const c of input.cycles.filter(same)) {
    if (c.startMs === null) continue // sin arranque observado no hay instante honesto que mostrar
    items.push({
      id: `ciclo:${c.id}`, t: c.startMs, source: 'ciclo', title: `Ciclo de riego (${c.status})`,
      detail: c.durationS !== null ? `${fmt(c.durationS, 0)} s` : null, severity: c.status === 'incompleto' ? 'warning' : 'info', simulated: c.simulated, explanation: explainCycle(c),
    })
  }
  for (const m of input.maintenance.filter(same)) {
    const t = Date.parse(m.performed_at)
    if (!Number.isFinite(t)) continue
    items.push({
      id: `mantenimiento:${m.id}`, t, source: 'mantenimiento', title: `Mantenimiento: ${m.type_label}${m.voided ? ' (anulado)' : ''}`,
      detail: m.detail, severity: 'info', simulated: m.simulated, explanation: explainMaintenance(m),
    })
  }
  return items.sort((a, b) => b.t - a.t || a.id.localeCompare(b.id))
}

export const BASIS_LABEL: Record<Basis, string> = { reportado: 'Reportado', inferido: 'Inferido', regla: 'Regla del firmware', registrado: 'Registrado por una persona' }
