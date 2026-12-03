/** Motor determinista de recomendaciones: reglas explícitas, sin IA externa ni servicios de pago.
 *
 *  Cada recomendación declara su regla, su evidencia y si es una OBSERVACIÓN (hecho medido) o una
 *  HIPÓTESIS (posible explicación que requiere comprobación). Nunca presenta una correlación como causa.
 *  El identificador es estable por regla ⇒ repetir el análisis no genera duplicados; una recomendación
 *  desaparece cuando su regla deja de cumplirse (resolución implícita, sin estado persistente).
 */
import type { Connection, Telemetry } from '@/types/api'
import { classifyDistance } from '@/lib/rules'
import type { Cycle } from './cycles'
import type { Prediction } from './prediction'
import { at, type Sample } from './samples'

export type RecSeverity = 'critical' | 'warning' | 'info'
export type RecKind = 'observacion' | 'hipotesis'

export interface Recommendation {
  id: string
  rule: string
  title: string
  description: string
  severity: RecSeverity
  kind: RecKind
  evidence: string[]
  detectedAt: number
  action: string
}

export interface RecommendationContext {
  nowMs: number
  connection: Connection
  stale: boolean
  telemetry: Telemetry | null
  soilThreshold: number
  lightThreshold: number
  prediction: Prediction | null
  cycles: Cycle[]
  /** Muestras recientes de UN solo origen, ordenadas por tiempo. */
  samples: Sample[]
  /** Constantes de la regla de luz prolongada (h). */
  longLightH?: number
}

const ORDER: Record<RecSeverity, number> = { critical: 0, warning: 1, info: 2 }
const fmt = (n: number, d = 1) => n.toLocaleString('es-CO', { maximumFractionDigits: d, minimumFractionDigits: d })

export function generateRecommendations(c: RecommendationContext): Recommendation[] {
  const out: Recommendation[] = []
  const add = (r: Omit<Recommendation, 'detectedAt'>) => out.push({ ...r, detectedAt: c.nowMs })
  const t = c.telemetry

  // ---- sin datos fiables: es lo único que se puede afirmar
  if (!t || c.stale || c.connection === 'OFFLINE' || c.connection === 'UNKNOWN') {
    add({
      id: 'R-DATOS-01', rule: 'R-DATOS-01', severity: c.connection === 'UNKNOWN' ? 'info' : 'warning', kind: 'observacion',
      title: t ? 'Sin mediciones recientes' : 'Aún no hay mediciones',
      description: 'No hay datos recientes, por lo que no se emiten recomendaciones basadas en el estado de sensores.',
      evidence: [`Conexión: ${c.connection}`, c.stale ? 'Última medición desactualizada' : t ? 'Datos presentes' : 'Sin telemetría registrada'],
      action: 'Comprobar la alimentación y la red del dispositivo y el adaptador activo.',
    })
    return out
  }

  // ---- tanque
  const tank = classifyDistance(t.distancia_tanque_cm)
  if (tank === 'INVALIDA') {
    add({ id: 'R-TANQUE-01', rule: 'R-TANQUE-01', severity: 'critical', kind: 'observacion',
      title: 'Sin lectura válida del ultrasónico',
      description: 'El firmware trata la ausencia de lectura válida como emergencia: la bomba permanece bloqueada.',
      evidence: ['Distancia: sin lectura válida (nunca se interpreta como 0)'], action: 'Revisar cableado y alineación del HC-SR04 sobre el tanque.' })
  } else if (tank === 'EMERGENCIA') {
    add({ id: 'R-TANQUE-02', rule: 'R-TANQUE-02', severity: 'critical', kind: 'observacion',
      title: 'Emergencia del tanque: no se puede regar',
      description: 'La distancia al agua supera 5 cm; el firmware apaga la bomba y activa el buzzer.',
      evidence: [`Distancia medida: ${fmt(t.distancia_tanque_cm as number)} cm (> 5 cm)`], action: 'Recargar el tanque y verificar el sensor.' })
  } else if (tank === 'ADVERTENCIA') {
    add({ id: 'R-TANQUE-03', rule: 'R-TANQUE-03', severity: 'warning', kind: 'observacion',
      title: 'El tanque requiere revisión o recarga',
      description: 'La distancia está entre 4 y 5 cm: la bomba está bloqueada por el firmware.',
      evidence: [`Distancia medida: ${fmt(t.distancia_tanque_cm as number)} cm (4–5 cm)`], action: 'Recargar el tanque antes de que se alcance la emergencia.' })
  }

  // ---- suelo
  if (t.humedad_suelo === null) {
    add({ id: 'R-SENS-01', rule: 'R-SENS-01', severity: 'warning', kind: 'observacion',
      title: 'El sensor de humedad no entrega una lectura válida',
      description: 'Sin lectura válida la bomba no puede arrancar y no se calculan tendencias.',
      evidence: ['Humedad del suelo: sin lectura válida'], action: 'Revisar la conexión y el estado del sensor resistivo.' })
  } else {
    const p = c.prediction
    if (p?.status === 'ok' && p.etaMs !== null && p.etaMs - c.nowMs <= 2 * 3600_000) {
      add({ id: 'R-SUELO-01', rule: 'R-SUELO-01', severity: 'info', kind: 'observacion',
        title: 'El suelo desciende hacia el umbral de riego',
        description: p.message,
        evidence: [`Pendiente: ${fmt(p.slopePerH as number, 2)} pp/h`, `Ajuste lineal R² = ${fmt(p.r2 as number, 2)} (descriptivo, no es probabilidad)`, `${p.samplesUsed} mediciones en ${Math.round(p.spanS / 60)} min`],
        action: 'Verificar el nivel del tanque para que el riego automático pueda ejecutarse.' })
    }
    if (t.humedad_suelo < c.soilThreshold && t.modo_bomba === 'MANUAL') {
      add({ id: 'R-SUELO-03', rule: 'R-SUELO-03', severity: 'info', kind: 'observacion',
        title: 'Suelo bajo el umbral con la bomba en modo manual',
        description: 'En modo manual la bomba no riega por sí sola: sólo responde a órdenes del usuario y sigue sujeta a las protecciones del firmware.',
        evidence: [`Humedad ${fmt(t.humedad_suelo)} % < umbral ${fmt(c.soilThreshold, 0)} %`, 'Modo de bomba reportado: MANUAL'],
        action: 'Cambiar a modo automático o solicitar un riego manual si las condiciones del tanque lo permiten.' })
    }
    // condición de riego sostenida sin bomba: hipótesis (el firmware exige confirmaciones y reposo)
    const needs = t.humedad_suelo < c.soilThreshold && t.modo_bomba === 'AUTO' && tank === 'SEGURO' && !t.bomba && !t.bloqueo_tiempo
    if (needs) {
      let since = c.nowMs
      for (let i = c.samples.length - 1; i >= 0; i--) {
        const s = at(c.samples, i)
        if (s.soil !== null && s.soil < c.soilThreshold && !s.pump && s.mode === 'AUTO') since = s.t; else break
      }
      const dur = (c.nowMs - since) / 1000
      if (dur >= 60) {
        add({ id: 'R-SUELO-02', rule: 'R-SUELO-02', severity: 'warning', kind: 'hipotesis',
          title: 'La bomba permanece inactiva con condiciones de riego',
          description: 'El suelo está bajo el umbral, el modo es automático y el tanque es seguro, pero no hay riego. El firmware también exige lecturas confirmadas, vigentes y reposo: esto puede ser normal o indicar un problema.',
          evidence: [`Humedad ${fmt(t.humedad_suelo)} % < umbral ${fmt(c.soilThreshold, 0)} %`, `Condición sostenida ≈ ${Math.round(dur)} s`, 'Modo de bomba reportado: AUTO'],
          action: 'Revisar el relé de la bomba y las confirmaciones del firmware si persiste.' })
      }
    }
  }

  // ---- ciclos observados
  const done = c.cycles.filter((x) => x.status === 'completo').sort((a, b) => (b.endMs ?? 0) - (a.endMs ?? 0))
  const last = done[0]
  if (last && last.soilDeltaPp !== null) {
    if (last.soilDeltaPp < 1) {
      add({ id: 'R-RIEGO-01', rule: 'R-RIEGO-01', severity: 'warning', kind: 'hipotesis',
        title: 'La humedad no aumentó de forma observable tras el último riego',
        description: 'Puede deberse a un riego corto, a la respuesta lenta del sensor, a que el agua no llegó al sustrato o a un fallo del sistema: los datos no permiten distinguirlo.',
        evidence: [`Ciclo de ${fmt(last.durationS as number, 0)} s`, `Humedad ${fmt(last.soilBefore as number)} % → ${fmt(last.soilAfter as number)} % (${fmt(last.soilDeltaPp)} pp)`],
        action: 'Comprobar la manguera, el emplazamiento del sensor y repetir un riego manual simulado/controlado.' })
    } else if (last.soilDeltaPp >= 5) {
      add({ id: 'R-RIEGO-02', rule: 'R-RIEGO-02', severity: 'info', kind: 'observacion',
        title: 'Respuesta favorable al último riego',
        description: 'El indicador relativo de humedad aumentó tras el ciclo (no es una medición volumétrica).',
        evidence: [`Humedad ${fmt(last.soilBefore as number)} % → ${fmt(last.soilAfter as number)} % (+${fmt(last.soilDeltaPp)} pp)`],
        action: 'Sin acción requerida.' })
    }
  }

  // ---- iluminación prolongada
  const limitH = c.longLightH ?? 4
  if (t.iluminacion) {
    let since = c.nowMs
    for (let i = c.samples.length - 1; i >= 0 && at(c.samples, i).light; i--) since = at(c.samples, i).t
    const h = (c.nowMs - since) / 3.6e6
    if (h >= limitH) {
      add({ id: 'R-LUZ-01', rule: 'R-LUZ-01', severity: 'info', kind: 'observacion',
        title: 'Iluminación activa durante un periodo prolongado',
        description: `Lleva encendida al menos ${fmt(h)} h en los datos consultados (umbral de luz ${fmt(c.lightThreshold, 0)} %).`,
        evidence: [`Estado reportado: encendida`, `Duración observada ≥ ${fmt(h)} h`], action: 'Valorar si el umbral de iluminación es adecuado para el entorno.' })
    }
  }

  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.id.localeCompare(b.id))
}
