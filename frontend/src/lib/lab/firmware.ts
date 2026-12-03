/** Reimplementación TypeScript del control local de la ESP32 (bomba e iluminación) para el laboratorio virtual.
 *
 *  Referencia: `backend/app/domain/firmware_model.py` y `rules.py`. La PARIDAD está demostrada por
 *  `firmware.test.ts`, que reproduce vectores generados desde el modelo Python
 *  (`backend/tests/test_lab_parity_fixture.py`). Si cambia una copia, la otra prueba falla.
 *
 *  Esto NO es el firmware real: es un modelo de sus reglas documentadas. Tiempo inyectado (s), sin E/S.
 */
import { DISTANCE_MAX, DISTANCE_MIN, EMERGENCY_CM, PUMP_CUTOFF_CM, PUMP_MAX_S, PUMP_REST_S } from '@/lib/rules'

export type Mode = 'AUTO' | 'MANUAL'
export type Reason =
  | 'NIVEL_TANQUE_INSUFICIENTE' | 'EMERGENCIA_TANQUE' | 'SENSOR_DISTANCIA_INVALIDO' | 'SENSOR_SUELO_INVALIDO'
  | 'SUELO_HUMEDO' | 'REPOSO_OBLIGATORIO' | 'BOMBA_YA_ACTIVA' | 'MODO_AUTOMATICO_ACTIVO' | 'DURACION_INVALIDA'

export type Indicator = 'VERDE' | 'AMARILLO' | 'ROJO'
type DistanceStatus = 'SEGURO' | 'ADVERTENCIA' | 'EMERGENCIA' | 'INVALIDA'

const isNum = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

export function classifyDistance(d: number | null | undefined): DistanceStatus {
  if (!isNum(d) || d < DISTANCE_MIN || d > DISTANCE_MAX) return 'INVALIDA'
  if (d < PUMP_CUTOFF_CM) return 'SEGURO'
  if (d <= EMERGENCY_CM) return 'ADVERTENCIA'
  return 'EMERGENCIA'
}

/** (LED, buzzer): independiente de la bomba y de la iluminación. */
export function tankIndicator(d: number | null | undefined): { led: Indicator; buzzer: boolean } {
  const s = classifyDistance(d)
  if (s === 'SEGURO') return { led: 'VERDE', buzzer: false }
  if (s === 'ADVERTENCIA') return { led: 'AMARILLO', buzzer: false }
  return { led: 'ROJO', buzzer: true }
}

function tankBlocker(d: number | null | undefined): Reason | null {
  const s = classifyDistance(d)
  return s === 'SEGURO' ? null : s === 'ADVERTENCIA' ? 'NIVEL_TANQUE_INSUFICIENTE' : s === 'EMERGENCIA' ? 'EMERGENCIA_TANQUE' : 'SENSOR_DISTANCIA_INVALIDO'
}

interface Ctx {
  distance: number | null
  soil: number | null
  thr: number
  restRemaining: number
  pumpOn: boolean
  mode: Mode
}

export function pumpStartBlockers(c: Ctx, manual: boolean): Reason[] {
  const out: Reason[] = []
  const tank = tankBlocker(c.distance)
  if (tank) out.push(tank)
  if (!isNum(c.soil)) out.push('SENSOR_SUELO_INVALIDO')
  else if (c.soil >= c.thr) out.push('SUELO_HUMEDO')
  if (c.restRemaining > 0) out.push('REPOSO_OBLIGATORIO')
  if (manual) {
    if (c.mode === 'AUTO') out.push('MODO_AUTOMATICO_ACTIVO')
    if (c.pumpOn) out.push('BOMBA_YA_ACTIVA')
  }
  return out
}

function pumpStopReason(c: Ctx): Reason | null {
  const tank = tankBlocker(c.distance)
  if (tank) return tank
  if (c.soil === null) return 'SENSOR_SUELO_INVALIDO'
  if (c.soil >= c.thr) return 'SUELO_HUMEDO'
  return null
}

export function autoLightShouldRun(light: number | null | undefined, thr: number): boolean {
  return isNum(light) && light <= thr
}

export interface PumpTransition {
  kind: 'START' | 'STOP'
  cause: string
  reason: Reason | null
  durationS: number | null
}

export class PumpController {
  mode: Mode = 'AUTO'
  on = false
  startedAt: number | null = null
  manualDeadline: number | null = null
  restUntil = 0
  timeLockout = false

  restRemaining(now: number): number { return Math.max(0, this.restUntil - now) }

  private stop(now: number, cause: string, reason: Reason | null = null): PumpTransition {
    const durationS = this.startedAt !== null ? now - this.startedAt : null
    this.on = false
    this.startedAt = null
    this.manualDeadline = null
    this.restUntil = now + PUMP_REST_S
    return { kind: 'STOP', cause, reason, durationS }
  }

  private start(now: number, cause: string, durationS: number | null = null): PumpTransition {
    this.on = true
    this.startedAt = now
    this.manualDeadline = durationS !== null ? now + durationS : null
    this.timeLockout = false
    return { kind: 'START', cause, reason: null, durationS: null }
  }

  private ctx(now: number, distance: number | null, soil: number | null, thr: number): Ctx {
    return { distance, soil, thr, restRemaining: this.restRemaining(now), pumpOn: this.on, mode: this.mode }
  }

  /** Ciclo de control (en el firmware real, cada 50 ms). */
  step(now: number, distance: number | null, soil: number | null, thr: number): PumpTransition[] {
    const out: PumpTransition[] = []
    if (this.timeLockout && this.restRemaining(now) <= 0) this.timeLockout = false
    const c = this.ctx(now, distance, soil, thr)
    if (this.on && this.startedAt !== null) {
      const reason = pumpStopReason(c)
      if (reason) out.push(this.stop(now, 'SEGURIDAD', reason))
      else if (now - this.startedAt >= PUMP_MAX_S) { this.timeLockout = true; out.push(this.stop(now, 'TIEMPO_MAXIMO')) }
      else if (this.manualDeadline !== null && now >= this.manualDeadline) out.push(this.stop(now, 'DURACION_CUMPLIDA'))
    } else if (!this.on && this.mode === 'AUTO' && pumpStartBlockers(c, false).length === 0) {
      out.push(this.start(now, 'AUTO'))
    }
    return out
  }

  setMode(now: number, mode: Mode): PumpTransition[] {
    const out: PumpTransition[] = []
    if (mode === this.mode) return out
    if (this.on) out.push(this.stop(now, 'CAMBIO_DE_MODO'))
    this.mode = mode
    return out
  }

  manualOn(now: number, durationS: number, distance: number | null, soil: number | null, thr: number): { ok: boolean; reasons: Reason[]; transition: PumpTransition | null } {
    if (!(durationS >= 1 && durationS <= PUMP_MAX_S)) return { ok: false, reasons: ['DURACION_INVALIDA'], transition: null }
    const blockers = pumpStartBlockers(this.ctx(now, distance, soil, thr), true)
    if (blockers.length) return { ok: false, reasons: blockers, transition: null }
    return { ok: true, reasons: [], transition: this.start(now, 'MANUAL', durationS) }
  }

  manualOff(now: number): PumpTransition | null { return this.on ? this.stop(now, 'ORDEN_MANUAL') : null }
}

export class LightController {
  mode: Mode = 'AUTO'
  on = false

  /** Devuelve el nuevo estado si cambió. Independiente del indicador del tanque. */
  step(light: number | null, thr: number): boolean | null {
    if (this.mode !== 'AUTO') return null
    const desired = autoLightShouldRun(light, thr)
    if (desired !== this.on) { this.on = desired; return desired }
    return null
  }

  setMode(mode: Mode, light: number | null, thr: number): boolean | null {
    this.mode = mode
    return mode === 'AUTO' ? this.step(light, thr) : null
  }

  manualSet(on: boolean): { ok: boolean; reasons: Reason[] } {
    if (this.mode === 'AUTO') return { ok: false, reasons: ['MODO_AUTOMATICO_ACTIVO'] }
    this.on = on
    return { ok: true, reasons: [] }
  }
}
