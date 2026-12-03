/** Laboratorio virtual determinista del jardín.
 *
 *  Qué ES: una simulación IDEAL (sin ruido ni aleatoriedad) que aplica las reglas del firmware (port con paridad
 *  demostrada, ver firmware.ts) sobre una física simple con las MISMAS tasas que el simulador del backend.
 *  Misma entrada ⇒ misma salida, bit a bit (se verifica con una huella).
 *
 *  Qué NO es: no usa telemetría real, no envía órdenes, no toca el backend ni la base de datos y sus resultados
 *  no se guardan. Las tasas de secado/riego/vaciado son del modelo, no mediciones del prototipo.
 */
import { nominalVolumeL } from '@/lib/analytics/water'
import { PUMP_MAX_S, PUMP_REST_S } from '@/lib/rules'
import { LightController, PumpController, autoLightShouldRun, classifyDistance, tankIndicator, type Indicator, type Mode, type PumpTransition } from './firmware'

export const ENGINE_VERSION = 'lab-1'
/** Tasas del modelo (iguales a backend/app/infrastructure/adapters/simulator.py). */
export const SOIL_DRY_RATE = 0.05 // pp/s de secado natural
export const PUMP_WET_RATE = 0.7 // pp/s con la bomba encendida
export const PUMP_DRAIN_CM_S = 0.02 // cm/s que aumenta la distancia al agua con la bomba encendida
export const DT = 1 // s por paso

export interface LabParams {
  soilThreshold: number
  lightThreshold: number
  durationS: number
}
export const DEFAULT_PARAMS: LabParams = { soilThreshold: 50, lightThreshold: 3, durationS: 600 }

type Fault = 'distancia' | 'suelo' | 'luz'

export interface ScriptEvent {
  t: number
  label: string
  set?: { dist?: number; soil?: number; light?: number }
  faults?: Partial<Record<Fault, boolean>>
  pumpMode?: Mode
  lightMode?: Mode
  manualPump?: { on: true; durationS: number } | { on: false }
  manualLight?: boolean
}

export interface LabScenario {
  id: string
  title: string
  description: string
  /** Lo que debería observarse: sirve de guía y se contrasta con las invariantes. */
  expectation: string
  initial: { soil: number; dist: number; light: number; faults?: Partial<Record<Fault, boolean>>; pumpMode?: Mode; lightMode?: Mode }
  params?: Partial<LabParams>
  events: ScriptEvent[]
}

export interface LabSample {
  t: number
  soilTrue: number
  /** Lecturas tal como las vería el firmware (null = sin lectura válida). */
  soil: number | null
  dist: number | null
  light: number | null
  pump: boolean
  lamp: boolean
  led: Indicator
  buzzer: boolean
  lockout: boolean
  rest: number
  pumpMode: Mode
  lightMode: Mode
}

export interface LabEvent {
  t: number
  kind: 'escenario' | 'bomba' | 'orden' | 'iluminacion' | 'indicador'
  message: string
  reason?: string
}

export interface InvariantResult {
  id: string
  title: string
  ok: boolean
  /** Primer instante (s) en que se incumple, si lo hay. */
  firstViolationS: number | null
  detail: string
}

export interface LabSummary {
  pumpRuns: number
  runtimeS: number
  longestRunS: number
  nominalVolumeL: number
  soilStart: number
  soilEnd: number
  soilMin: number
  soilMax: number
  secondsByLed: Record<Indicator, number>
  buzzerSeconds: number
  lampSeconds: number
  rejectedOrders: number
  safetyStops: number
}

export interface LabRun {
  engine: string
  scenarioId: string
  title: string
  params: LabParams
  samples: LabSample[]
  events: LabEvent[]
  summary: LabSummary
  invariants: InvariantResult[]
  /** Huella FNV-1a (hex) de la traza: demuestra reproducibilidad. */
  fingerprint: string
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100

const CAUSE_TEXT: Record<string, string> = {
  AUTO: 'Riego automático iniciado',
  MANUAL: 'Riego manual iniciado',
  SEGURIDAD: 'Bomba detenida por seguridad',
  TIEMPO_MAXIMO: 'Bomba detenida por el tiempo máximo continuo (30 s)',
  DURACION_CUMPLIDA: 'Bomba detenida: duración manual cumplida',
  ORDEN_MANUAL: 'Bomba detenida por orden manual',
  CAMBIO_DE_MODO: 'Bomba detenida por cambio de modo',
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0')
}

export function runScenario(sc: LabScenario, override: Partial<LabParams> = {}): LabRun {
  const params: LabParams = { ...DEFAULT_PARAMS, ...sc.params, ...override }
  if (!(params.durationS >= 1 && params.durationS <= 3600)) throw new RangeError('La duración debe estar entre 1 y 3600 s')
  if (!(params.soilThreshold >= 0 && params.soilThreshold <= 100)) throw new RangeError('El umbral de humedad debe estar entre 0 y 100 %')
  if (!(params.lightThreshold >= 0 && params.lightThreshold <= 100)) throw new RangeError('El umbral de luz debe estar entre 0 y 100 %')

  const pump = new PumpController()
  const lamp = new LightController()
  if (sc.initial.pumpMode) pump.mode = sc.initial.pumpMode
  if (sc.initial.lightMode) lamp.mode = sc.initial.lightMode
  const faults: Record<Fault, boolean> = { distancia: false, suelo: false, luz: false, ...sc.initial.faults }
  let soil = sc.initial.soil, dist = sc.initial.dist, light = sc.initial.light

  const events: LabEvent[] = [{ t: 0, kind: 'escenario', message: `Inicio: ${sc.title}.` }]
  const samples: LabSample[] = []
  const pending = [...sc.events].sort((a, b) => a.t - b.t)
  let lastLed: Indicator | null = null
  let rejected = 0, safetyStops = 0, runs = 0

  const logTransitions = (t: number, trs: PumpTransition[]) => {
    for (const x of trs) {
      const base = CAUSE_TEXT[x.cause] ?? x.cause
      const extra = x.reason ? ` (${x.reason})` : ''
      const dur = x.kind === 'STOP' && x.durationS !== null ? ` tras ${r1(x.durationS)} s` : ''
      events.push({ t, kind: 'bomba', message: `${base}${extra}${dur}.`, reason: x.reason ?? x.cause })
      if (x.kind === 'START') runs++
      if (x.kind === 'STOP' && x.cause === 'SEGURIDAD') safetyStops++
    }
  }

  for (let t = 0; t <= params.durationS; t += DT) {
    // 1) eventos del guion (entradas externas y órdenes del usuario)
    while (pending.length && (pending[0] as ScriptEvent).t <= t) {
      const ev = pending.shift() as ScriptEvent
      events.push({ t, kind: 'escenario', message: ev.label })
      if (ev.set?.dist !== undefined) dist = ev.set.dist
      if (ev.set?.soil !== undefined) soil = ev.set.soil
      if (ev.set?.light !== undefined) light = ev.set.light
      if (ev.faults) Object.assign(faults, ev.faults)
      // las lecturas del instante, tal como las vería el firmware
      const dR = faults.distancia ? null : dist
      const sR = faults.suelo ? null : r1(soil)
      const lR = faults.luz ? null : light
      if (ev.pumpMode) logTransitions(t, pump.setMode(t, ev.pumpMode))
      if (ev.lightMode) lamp.setMode(ev.lightMode, lR, params.lightThreshold)
      if (ev.manualPump) {
        if (ev.manualPump.on) {
          const r = pump.manualOn(t, ev.manualPump.durationS, dR, sR, params.soilThreshold)
          if (r.ok && r.transition) { logTransitions(t, [r.transition]); events.push({ t, kind: 'orden', message: `Orden de riego manual aceptada (${ev.manualPump.durationS} s).` }) }
          else { rejected++; events.push({ t, kind: 'orden', message: `Orden de riego manual RECHAZADA: ${r.reasons.join(', ')}.`, reason: r.reasons[0] }) }
        } else {
          const tr = pump.manualOff(t)
          events.push({ t, kind: 'orden', message: tr ? 'Orden de paro manual aceptada.' : 'Orden de paro: la bomba ya estaba apagada.' })
          if (tr) logTransitions(t, [tr])
        }
      }
      if (ev.manualLight !== undefined) {
        const r = lamp.manualSet(ev.manualLight)
        if (!r.ok) rejected++
        events.push({ t, kind: 'orden', message: r.ok ? `Iluminación ${ev.manualLight ? 'encendida' : 'apagada'} manualmente.` : `Orden de iluminación RECHAZADA: ${r.reasons.join(', ')}.`, ...(r.ok ? {} : { reason: r.reasons[0] }) })
      }
    }

    // 2) física (sin ruido)
    if (t > 0) {
      soil = clamp(soil - SOIL_DRY_RATE * DT, 0, 100)
      if (pump.on) {
        soil = Math.min(100, soil + PUMP_WET_RATE * DT)
        dist = Math.min(400, dist + PUMP_DRAIN_CM_S * DT)
      }
    }

    // 3) lecturas y control local
    const dR = faults.distancia ? null : r2(dist)
    const sR = faults.suelo ? null : r1(soil)
    const lR = faults.luz ? null : light
    logTransitions(t, pump.step(t, dR, sR, params.soilThreshold))
    const ch = lamp.step(lR, params.lightThreshold)
    if (ch !== null) events.push({ t, kind: 'iluminacion', message: `Iluminación ${ch ? 'encendida' : 'apagada'} automáticamente (luz ${lR === null ? 'sin lectura' : `${lR} %`}, umbral ${params.lightThreshold} %).` })
    const ind = tankIndicator(dR)
    if (ind.led !== lastLed) {
      events.push({ t, kind: 'indicador', message: `Indicador del tanque: ${ind.led}${ind.buzzer ? ' + buzzer' : ''} (distancia ${dR === null ? 'sin lectura válida' : `${dR} cm`}).` })
      lastLed = ind.led
    }
    samples.push({
      t, soilTrue: r2(soil), soil: sR, dist: dR, light: lR, pump: pump.on, lamp: lamp.on, led: ind.led, buzzer: ind.buzzer,
      lockout: pump.timeLockout, rest: r2(pump.restRemaining(t)), pumpMode: pump.mode, lightMode: lamp.mode,
    })
  }

  const summary = summarize(samples, runs, rejected, safetyStops)
  const invariants = checkInvariants(samples, params)
  const fingerprint = fnv1a(JSON.stringify({ e: ENGINE_VERSION, id: sc.id, params, samples }))
  return { engine: ENGINE_VERSION, scenarioId: sc.id, title: sc.title, params, samples, events, summary, invariants, fingerprint }
}

function summarize(samples: LabSample[], runs: number, rejected: number, safetyStops: number): LabSummary {
  const first = samples[0], last = samples[samples.length - 1]
  const byLed: Record<Indicator, number> = { VERDE: 0, AMARILLO: 0, ROJO: 0 }
  let runtime = 0, cur = 0, longest = 0, buzzer = 0, lampS = 0
  let min = Infinity, max = -Infinity
  for (const s of samples) {
    byLed[s.led] += DT
    if (s.buzzer) buzzer += DT
    if (s.lamp) lampS += DT
    if (s.pump) { runtime += DT; cur += DT; longest = Math.max(longest, cur) } else cur = 0
    min = Math.min(min, s.soilTrue); max = Math.max(max, s.soilTrue)
  }
  return {
    pumpRuns: runs, runtimeS: runtime, longestRunS: longest, nominalVolumeL: nominalVolumeL(runtime),
    soilStart: first?.soilTrue ?? 0, soilEnd: last?.soilTrue ?? 0, soilMin: min === Infinity ? 0 : min, soilMax: max === -Infinity ? 0 : max,
    secondsByLed: byLed, buzzerSeconds: buzzer, lampSeconds: lampS, rejectedOrders: rejected, safetyStops,
  }
}

/** Invariantes de seguridad comprobadas sobre la TRAZA (no sobre el motor): detectan una regla rota aunque el motor fallara. */
export function checkInvariants(samples: LabSample[], params: Pick<LabParams, 'soilThreshold' | 'lightThreshold'>): InvariantResult[] {
  const firstWhere = (f: (s: LabSample) => boolean) => samples.find(f)?.t ?? null
  const res = (id: string, title: string, t: number | null, okDetail: string, badDetail: string): InvariantResult => ({ id, title, ok: t === null, firstViolationS: t, detail: t === null ? okDetail : badDetail })

  const out: InvariantResult[] = []
  out.push(res('INV-01', 'La bomba sólo funciona con distancia válida y menor de 4 cm',
    firstWhere((s) => s.pump && classifyDistance(s.dist) !== 'SEGURO'), 'Se cumple en todos los instantes.', 'La bomba funcionó con el tanque no seguro.'))
  out.push(res('INV-02', 'La bomba sólo funciona con humedad válida y por debajo del umbral',
    firstWhere((s) => s.pump && (s.soil === null || s.soil >= params.soilThreshold)), 'Se cumple en todos los instantes.', 'La bomba funcionó con suelo sin lectura o ya húmedo.'))

  let runStart: number | null = null, longestBad: number | null = null
  let lastStop: number | null = null, restBad: number | null = null
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] as LabSample
    if (s.pump) {
      if (runStart === null) {
        runStart = s.t
        if (lastStop !== null && s.t - lastStop < PUMP_REST_S && restBad === null) restBad = s.t
      }
      if (s.t - runStart + DT > PUMP_MAX_S && longestBad === null) longestBad = s.t
    } else if (runStart !== null) { lastStop = s.t; runStart = null }
  }
  out.push(res('INV-03', `Ninguna activación continua supera ${PUMP_MAX_S} s`, longestBad, 'Se cumple en todos los instantes.', 'Una activación excedió el máximo continuo.'))
  out.push(res('INV-04', `Entre una parada y el siguiente arranque transcurren al menos ${PUMP_REST_S} s`, restBad, 'Se cumple en todos los instantes.', 'La bomba rearrancó sin respetar el reposo.'))
  out.push(res('INV-05', 'LED y buzzer dependen únicamente de la distancia (rojo ⇔ buzzer; nunca de la luz)',
    firstWhere((s) => { const e = tankIndicator(s.dist); return s.led !== e.led || s.buzzer !== e.buzzer }), 'Se cumple en todos los instantes.', 'El indicador no corresponde a la distancia.'))
  out.push(res('INV-06', 'En modo automático la iluminación coincide con «luz ≤ umbral» (sin lectura: apagada)',
    firstWhere((s) => s.lightMode === 'AUTO' && s.lamp !== autoLightShouldRun(s.light, params.lightThreshold)), 'Se cumple en todos los instantes.', 'La iluminación automática no sigue la regla.'))
  return out
}

// ---------------------------------------------------------------------------------------------- comparación y exportación
export interface ComparisonRow { metric: string; unit: string; a: number; b: number; delta: number }

export function compareRuns(a: LabRun, b: LabRun): ComparisonRow[] {
  const m = (metric: string, unit: string, f: (r: LabRun) => number): ComparisonRow => ({ metric, unit, a: f(a), b: f(b), delta: r2(f(b) - f(a)) })
  return [
    m('Activaciones de la bomba', '', (r) => r.summary.pumpRuns),
    m('Tiempo total de bomba', 's', (r) => r.summary.runtimeS),
    m('Activación continua más larga', 's', (r) => r.summary.longestRunS),
    m('Volumen nominal', 'L', (r) => r2(r.summary.nominalVolumeL)),
    m('Humedad final (relativa)', '%', (r) => r.summary.soilEnd),
    m('Paradas por seguridad', '', (r) => r.summary.safetyStops),
    m('Órdenes rechazadas', '', (r) => r.summary.rejectedOrders),
    m('Segundos con buzzer', 's', (r) => r.summary.buzzerSeconds),
  ]
}

const HEADER = 'origen,simulado,motor,escenario,t_s,humedad_suelo_real_pct,humedad_lectura_pct,distancia_cm,luz_pct,bomba,iluminacion,led,buzzer,bloqueo_tiempo,reposo_s,modo_bomba,modo_iluminacion'

/** CSV del laboratorio: cada fila lleva `origen=laboratorio_virtual` y `simulado=true`. */
export function runToCsv(run: LabRun): string {
  const f = (v: number | null) => (v === null ? '' : String(v))
  const rows = run.samples.map((s) => ['laboratorio_virtual', 'true', run.engine, run.scenarioId, s.t, s.soilTrue, f(s.soil), f(s.dist), f(s.light), s.pump, s.lamp, s.led, s.buzzer, s.lockout, s.rest, s.pumpMode, s.lightMode].join(','))
  return [HEADER, ...rows].join('\n') + '\n'
}

export function runToJson(run: LabRun): string {
  return JSON.stringify({
    origen: 'laboratorio_virtual', simulado: true,
    aviso: 'Simulación ideal sin ruido. No son mediciones del prototipo ni telemetría real.',
    motor: run.engine, escenario: run.scenarioId, titulo: run.title, parametros: run.params, huella: run.fingerprint,
    resumen: run.summary, invariantes: run.invariants, eventos: run.events, muestras: run.samples,
  }, null, 2)
}
