/** Experimentos del laboratorio virtual: ejecuciones guardadas EN MEMORIA, comparables y exportables.
 *
 *  Todo es simulación: cada fila exportada lleva `origen=laboratorio_virtual` y `simulado=true`, y nunca se
 *  mezcla con telemetría real. Nada se persiste ni se envía a ningún servicio: al cerrar la pestaña se pierde.
 */
import { compareRuns, type ComparisonRow, type LabRun } from './engine'

export const MAX_EXPERIMENTS = 6

export interface Experiment {
  /** Identificador estable dentro de la sesión (huella + secuencia). */
  id: string
  name: string
  run: LabRun
}

/** Nombre legible: escenario y parámetros que difieren del valor por defecto no se asumen; se listan todos. */
export function experimentName(run: LabRun): string {
  const p = run.params
  return `${run.title} · humedad ${p.soilThreshold} % · luz ${p.lightThreshold} % · ${p.durationS} s`
}

export type AddResult = { ok: true; list: Experiment[]; added: Experiment } | { ok: false; reason: 'duplicado' | 'lleno'; list: Experiment[] }

/** Agrega un experimento. Una ejecución idéntica (misma huella) no se duplica; el máximo evita acumular trazas pesadas. */
export function addExperiment(list: Experiment[], run: LabRun, seq: number): AddResult {
  if (list.some((e) => e.run.fingerprint === run.fingerprint)) return { ok: false, reason: 'duplicado', list }
  if (list.length >= MAX_EXPERIMENTS) return { ok: false, reason: 'lleno', list }
  const added: Experiment = { id: `${run.fingerprint}-${seq}`, name: experimentName(run), run }
  return { ok: true, list: [...list, added], added }
}

export interface Overlay {
  t: number
  a: number | null
  b: number | null
}

function overlay(a: LabRun, b: LabRun, pick: (s: LabRun['samples'][number]) => number | null): Overlay[] {
  const rows = new Map<number, Overlay>()
  for (const s of a.samples) rows.set(s.t, { t: s.t, a: pick(s), b: null })
  for (const s of b.samples) {
    const r = rows.get(s.t)
    if (r) r.b = pick(s)
    else rows.set(s.t, { t: s.t, a: null, b: pick(s) })
  }
  return [...rows.values()].sort((x, y) => x.t - y.t)
}

export interface ExperimentComparison {
  rows: ComparisonRow[]
  soil: Overlay[]
  distance: Overlay[]
  /** Parámetros que difieren entre A y B (para explicar el origen de las diferencias). */
  paramDiffs: Array<{ param: string; a: number | string; b: number | string }>
  sameScenario: boolean
  identical: boolean
}

export function compareExperiments(a: Experiment, b: Experiment): ExperimentComparison {
  const pd: ExperimentComparison['paramDiffs'] = []
  const labels = { soilThreshold: 'Umbral de humedad (%)', lightThreshold: 'Umbral de luz (%)', durationS: 'Duración (s)' } as const
  for (const k of Object.keys(labels) as Array<keyof typeof labels>) if (a.run.params[k] !== b.run.params[k]) pd.push({ param: labels[k], a: a.run.params[k], b: b.run.params[k] })
  if (a.run.scenarioId !== b.run.scenarioId) pd.unshift({ param: 'Escenario', a: a.run.title, b: b.run.title })
  return {
    rows: compareRuns(a.run, b.run), soil: overlay(a.run, b.run, (s) => s.soilTrue), distance: overlay(a.run, b.run, (s) => s.dist),
    paramDiffs: pd, sameScenario: a.run.scenarioId === b.run.scenarioId, identical: a.run.fingerprint === b.run.fingerprint,
  }
}

const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`

/** CSV de la comparación: métricas A/B/diferencia + parámetros; cada fila rotulada como simulación. */
export function comparisonToCsv(a: Experiment, b: Experiment): string {
  const c = compareExperiments(a, b)
  const head = 'origen,simulado,tipo,clave,experimento_a,experimento_b,diferencia_b_menos_a,unidad'
  const lines = [
    ['laboratorio_virtual', 'true', 'identificacion', 'escenario', q(a.run.title), q(b.run.title), '', ''],
    ['laboratorio_virtual', 'true', 'identificacion', 'huella', a.run.fingerprint, b.run.fingerprint, '', ''],
    ...c.paramDiffs.map((d) => ['laboratorio_virtual', 'true', 'parametro', q(d.param), q(d.a), q(d.b), '', '']),
    ...c.rows.map((r) => ['laboratorio_virtual', 'true', 'metrica', q(r.metric), r.a, r.b, r.delta, r.unit]),
  ].map((l) => l.join(','))
  return [head, ...lines].join('\n') + '\n'
}

export function comparisonToJson(a: Experiment, b: Experiment): string {
  const c = compareExperiments(a, b)
  const slim = (e: Experiment) => ({ nombre: e.name, escenario: e.run.scenarioId, titulo: e.run.title, motor: e.run.engine, parametros: e.run.params, huella: e.run.fingerprint, resumen: e.run.summary, invariantes: e.run.invariants.map((i) => ({ id: i.id, cumple: i.ok })) })
  return JSON.stringify({
    origen: 'laboratorio_virtual', simulado: true,
    aviso: 'Comparación de simulaciones ideales sin ruido. No son mediciones del prototipo ni telemetría real.',
    a: slim(a), b: slim(b), parametros_distintos: c.paramDiffs, metricas: c.rows,
  }, null, 2)
}
