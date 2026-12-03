/** Generación de informes: pura y determinista (la fecha de generación se inyecta).
 *
 *  Un informe NUNCA mezcla orígenes y lleva siempre su etiqueta de origen (dispositivo físico / SIMULADO).
 *  Todo cálculo derivado declara su naturaleza: volumen NOMINAL (no medido), humedad y luz RELATIVAS,
 *  distancia ultrasónica sin porcentaje de llenado, hipótesis frente a observaciones.
 */
import type { Cycle } from '@/lib/analytics/cycles'
import type { DiagnosticsReport } from '@/lib/analytics/diagnostics'
import type { Prediction } from '@/lib/analytics/prediction'
import type { Recommendation } from '@/lib/analytics/recommendations'
import { NOMINAL_FLOW_L_PER_H, type WaterSummary } from '@/lib/analytics/water'
import type { DeviceStatus } from '@/types/api'

export const REPORT_VERSION = 'informe-1'

export interface ReportSections { cycles: boolean; recommendations: boolean; diagnostics: boolean }
export const ALL_SECTIONS: ReportSections = { cycles: true, recommendations: true, diagnostics: true }

export interface ReportInput {
  generatedAt: Date
  device: { id: string; name: string; adapter: string; simulated: boolean }
  status: DeviceStatus
  thresholds: { soil: number; light: number }
  window: { from: number | null; to: number | null; rows: number; hours?: number; truncated?: boolean; total?: number }
  cycles: Cycle[]
  water: WaterSummary
  recommendations: Recommendation[]
  prediction: Prediction
  diagnostics: DiagnosticsReport
  sections?: ReportSections
}

export interface Report {
  version: string
  generatedAt: string
  institution: string
  title: string
  origin: 'simulado' | 'dispositivo_fisico'
  originLabel: string
  device: ReportInput['device']
  state: {
    connection: string
    stale: boolean
    lastReferenceAt: string | null
    values: Array<{ label: string; value: string }>
    indicator: string | null
    pump: string | null
    lighting: string | null
    buzzer: string | null
  }
  thresholds: ReportInput['thresholds']
  window: { from: string | null; to: string | null; rows: number }
  sections: ReportSections
  cycles: Cycle[] | null
  water: (WaterSummary & { nominalFlowLph: number }) | null
  recommendations: Recommendation[] | null
  prediction: { status: string; message: string }
  diagnostics: DiagnosticsReport | null
  notes: string[]
}

const fmt = (n: number, d = 1) => n.toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d })
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

export const REPORT_NOTES = [
  'La humedad del suelo es un indicador RELATIVO derivado de un ADC con calibración provisional; no es humedad volumétrica certificada.',
  'La luz es un porcentaje relativo de la fotorresistencia: no son lux ni radiación PAR.',
  'La distancia del ultrasónico no equivale a un porcentaje de llenado ni a un volumen: el tanque no tiene calibración geométrica.',
  `El volumen de agua es NOMINAL (duración × ${NOMINAL_FLOW_L_PER_H} L/h ÷ 3600, caudal del fabricante). No existe caudalímetro: no es un volumen medido ni se afirman ahorros.`,
  'Los ciclos de riego se reconstruyen de las transiciones reportadas; los incompletos no tienen duración y se excluyen de los totales.',
  'Las recomendaciones son reglas deterministas con evidencia; las hipótesis requieren comprobación y no son diagnósticos de la planta.',
]

/** Nota de alcance según la ventana realmente consultada (sin cifras fijas). */
export function windowNote(w: ReportInput['window']): string {
  const span = w.hours ? `las últimas ${w.hours} h` : 'la ventana consultada'
  const cut = w.truncated ? ` Se alcanzó el tope de la consulta: ${w.rows.toLocaleString('es-CO')} de ${(w.total ?? w.rows).toLocaleString('es-CO')} mensajes, así que los más antiguos de la ventana no están incluidos.` : ''
  return `El análisis cubre ${span} (${w.rows.toLocaleString('es-CO')} mensajes): no es un histórico completo; para períodos largos use Análisis avanzado, Análisis de riego y Sostenibilidad.${cut}`
}

export function buildReport(i: ReportInput): Report {
  const sections = i.sections ?? ALL_SECTIONS
  const t = i.status.telemetry
  const sim = i.device.simulated
  const num = (v: number | null | undefined, unit: string, d = 1) => (v === null || v === undefined ? 'Sin lectura válida' : `${fmt(v, d)} ${unit}`)
  const onOff = (v: boolean | undefined, a: string, b: string) => (v === undefined ? null : v ? a : b)
  return {
    version: REPORT_VERSION,
    generatedAt: i.generatedAt.toISOString(),
    institution: 'Universidad de Antioquia',
    title: 'Informe del Jardín Inteligente IoT',
    origin: sim ? 'simulado' : 'dispositivo_fisico',
    originLabel: sim ? 'DATOS SIMULADOS: generados por el simulador de software; no provienen del montaje físico ni son evidencia experimental.' : 'Datos del dispositivo físico.',
    device: i.device,
    state: {
      connection: i.status.connection, stale: i.status.stale, lastReferenceAt: i.status.last_reference_at ?? i.status.last_measurement_at ?? null,
      values: t ? [
        { label: 'Humedad del suelo (relativa)', value: num(t.humedad_suelo, '%') },
        { label: 'Distancia sensor–agua', value: num(t.distancia_tanque_cm, 'cm') },
        { label: 'Luz (relativa)', value: num(t.iluminacion_pct, '%') },
        { label: 'Temperatura ambiente', value: num(t.temperatura_ambiente, '°C', 0) },
        { label: 'Humedad ambiente', value: num(t.humedad_ambiente, '%', 0) },
      ] : [],
      indicator: t?.indicador ?? null,
      pump: onOff(t?.bomba, 'Encendida', 'Apagada'), lighting: onOff(t?.iluminacion, 'Encendida', 'Apagada'), buzzer: onOff(t?.buzzer, 'Sonando', 'Silenciado'),
    },
    thresholds: i.thresholds,
    window: { from: iso(i.window.from), to: iso(i.window.to), rows: i.window.rows },
    sections,
    cycles: sections.cycles ? i.cycles : null,
    water: sections.cycles ? { ...i.water, nominalFlowLph: NOMINAL_FLOW_L_PER_H } : null,
    recommendations: sections.recommendations ? i.recommendations : null,
    prediction: { status: i.prediction.status, message: i.prediction.message },
    diagnostics: sections.diagnostics ? i.diagnostics : null,
    notes: [...REPORT_NOTES, windowNote(i.window)],
  }
}

export function reportToJson(r: Report): string {
  const { origin, ...rest } = r
  return JSON.stringify({ origen: origin, simulado: origin === 'simulado', ...rest }, null, 2)
}

/** Neutraliza la inyección de fórmulas en hojas de cálculo y escapa según RFC 4180. */
export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return ''
  let s = String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const CYCLE_HEADER = ['origen', 'simulado', 'dispositivo', 'ciclo_id', 'estado', 'inicio_utc', 'fin_utc', 'duracion_s', 'incertidumbre_s', 'humedad_antes_pct', 'humedad_despues_pct', 'delta_pp', 'modo_reportado', 'causa_inicio', 'causa_parada_inferida', 'volumen_nominal_l', 'caudal_nominal_l_h']

/** CSV de ciclos de riego: cada fila declara su origen y el caudal nominal usado. Sin ciclos ⇒ sólo la cabecera. */
export function cyclesToCsv(r: Report): string {
  const rows = (r.cycles ?? []).map((c) => [
    r.origin, r.origin === 'simulado', r.device.id, c.id, c.status, iso(c.startMs), iso(c.endMs), c.durationS, c.uncertaintyS, c.soilBefore, c.soilAfter, c.soilDeltaPp, c.mode, c.startCause,
    c.stopCause?.text ?? null, c.nominalVolumeL === null ? null : Math.round(c.nominalVolumeL * 1e6) / 1e6, NOMINAL_FLOW_L_PER_H,
  ].map(csvCell).join(','))
  return [CYCLE_HEADER.join(','), ...rows].join('\n') + '\n'
}

export function reportFileName(r: Report, ext: 'json' | 'csv'): string {
  const day = r.generatedAt.slice(0, 10)
  const safe = r.device.id.replace(/[^A-Za-z0-9_-]/g, '_')
  return `informe_${r.origin === 'simulado' ? 'SIMULADO_' : ''}${safe}_${day}${ext === 'csv' ? '_ciclos' : ''}.${ext}`
}
