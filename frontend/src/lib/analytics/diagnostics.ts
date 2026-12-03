/** Diagnóstico de calidad de datos: puro, determinista y sin tablas nuevas.
 *
 *  Opera sobre la telemetría ya almacenada (ventana acotada, un solo origen) y declara en cada hallazgo qué midió
 *  y qué NO puede afirmar. Los umbrales son heurísticas documentadas, no normas del fabricante.
 *
 *  Con menos de `MIN_ROWS` mensajes no hay base para afirmar que los datos están «bien»: el veredicto es «sin datos
 *  suficientes» (un fallo evidente sí se sigue informando).
 *
 *  Definiciones:
 *   · Cadencia: mediana del intervalo entre mensajes consecutivos de una misma sesión de arranque.
 *   · Hueco: intervalo > max(30 s, 4 × cadencia) entre mensajes consecutivos de una misma sesión.
 *   · Disponibilidad estimada = mensajes recibidos / mensajes esperados según el intervalo configurado (si se
 *     conoce) o, en su defecto, la cadencia observada. Con cadencia observada una pérdida uniforme es invisible.
 *   · Completitud = mensajes recibidos / mensajes que la secuencia indica que se enviaron (por sesión). No depende
 *     de la cadencia; es la medida más fiable de pérdida de mensajes. El veredicto usa la menor de las dos.
 *   · Validez de un sensor = lecturas con valor y calidad «OK» / mensajes de la ventana.
 *   · Racha plana: lecturas idénticas y consecutivas; sólo se marca como sospechosa en sensores con ruido de ADC.
 *   · Salto brusco: variación entre mensajes consecutivos (sin hueco) superior al umbral del sensor.
 */
import type { SensorKey, Telemetry } from '@/types/api'

/** Mensajes mínimos para declarar «sin hallazgos». */
export const MIN_ROWS = 10

export type Verdict = 'ok' | 'atencion' | 'fallo' | 'sin_datos'
export type FindingSeverity = 'critical' | 'warning' | 'info'

export interface Finding {
  id: string
  severity: FindingSeverity
  title: string
  detail: string
}

interface SensorDef {
  key: SensorKey
  label: string
  unit: string
  get: (r: Telemetry) => number | null
  /** Variación entre mensajes consecutivos considerada brusca. */
  jump: number
  /** Duración (s) de racha plana a partir de la cual es sospechosa; null = nunca (valor naturalmente estable). */
  flatSuspectS: number | null
}

export const SENSOR_DEFS: SensorDef[] = [
  { key: 'suelo', label: 'Humedad del suelo', unit: '%', get: (r) => r.humedad_suelo, jump: 15, flatSuspectS: 600 },
  { key: 'distancia', label: 'Distancia del tanque (HC-SR04)', unit: 'cm', get: (r) => r.distancia_tanque_cm, jump: 1.5, flatSuspectS: null },
  { key: 'luz', label: 'Luz relativa (LDR)', unit: '%', get: (r) => r.iluminacion_pct, jump: 40, flatSuspectS: 600 },
  { key: 'temperatura', label: 'Temperatura ambiente (DHT11)', unit: '°C', get: (r) => r.temperatura_ambiente, jump: 5, flatSuspectS: null },
  { key: 'humedad_aire', label: 'Humedad ambiente (DHT11)', unit: '%', get: (r) => r.humedad_ambiente, jump: 20, flatSuspectS: null },
]

export interface SensorDiagnosis {
  key: SensorKey
  label: string
  unit: string
  verdict: Verdict
  total: number
  valid: number
  validityPct: number | null
  /** Mensajes con calidad distinta de «OK» declarada por el dispositivo/backend. */
  flagged: number
  flatRun: { samples: number; durationS: number; value: number } | null
  flatSuspicious: boolean
  abruptChanges: number
  min: number | null
  max: number | null
  reasons: string[]
}

export interface Gap { fromMs: number; toMs: number; durationS: number }

export interface DiagnosticsReport {
  rows: number
  from: number | null
  to: number | null
  spanS: number
  cadenceS: number | null
  expected: number | null
  availabilityPct: number | null
  /** Mensajes recibidos / mensajes indicados por la secuencia (por sesión), 0–100. */
  completenessPct: number | null
  gaps: Gap[]
  longestGapS: number
  ageS: number | null
  sessions: number
  restarts: Array<{ atMs: number; from: string; to: string }>
  duplicates: number
  missingSequence: number
  sequenceRegressions: number
  untrustedTimestamps: number
  latency: { n: number; medianS: number; p95S: number; maxS: number; negative: number } | null
  sensors: SensorDiagnosis[]
  verdict: Verdict
  findings: Finding[]
}

export interface DiagnosticsOptions {
  nowMs: number
  /** Antigüedad (s) de la última medición a partir de la cual los datos se consideran desactualizados. */
  maxAgeS?: number
  /** Intervalo de telemetría configurado (s); si se conoce, evita confundir pérdida uniforme con cadencia lenta. */
  expectedIntervalS?: number
}

const ORDER: Record<Verdict, number> = { sin_datos: 0, ok: 1, atencion: 2, fallo: 3 }
const worst = (a: Verdict, b: Verdict): Verdict => (ORDER[b] > ORDER[a] ? b : a)
const fmt = (n: number, d = 1) => n.toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d })

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[idx] ?? 0
}

export function diagnose(input: Telemetry[], o: DiagnosticsOptions): DiagnosticsReport {
  if (new Set(input.map((r) => r.simulated)).size > 1) throw new Error('Los datos reales y simulados no pueden diagnosticarse juntos')
  const maxAgeS = o.maxAgeS ?? 120

  // 1) duplicados por (dispositivo, sesión, secuencia) y orden temporal
  const seen = new Set<string>()
  const rows: Array<{ r: Telemetry; t: number }> = []
  let duplicates = 0
  for (const r of input) {
    const t = Date.parse(r.reference_at ?? r.received_at)
    if (!Number.isFinite(t)) continue
    const k = `${r.device_id}|${r.sesion_arranque}|${r.secuencia}`
    if (seen.has(k)) { duplicates++; continue }
    seen.add(k)
    rows.push({ r, t })
  }
  rows.sort((a, b) => a.t - b.t || a.r.secuencia - b.r.secuencia)

  const findings: Finding[] = []
  if (!rows.length) {
    findings.push({ id: 'D-DATOS-00', severity: 'warning', title: 'Sin mensajes en la ventana', detail: 'No hay telemetría que diagnosticar. No se afirma nada sobre el estado de los sensores.' })
    return {
      rows: 0, from: null, to: null, spanS: 0, cadenceS: null, expected: null, availabilityPct: null, completenessPct: null, gaps: [], longestGapS: 0, ageS: null, sessions: 0, restarts: [],
      duplicates, missingSequence: 0, sequenceRegressions: 0, untrustedTimestamps: 0, latency: null,
      sensors: SENSOR_DEFS.map((d) => ({ key: d.key, label: d.label, unit: d.unit, verdict: 'sin_datos' as Verdict, total: 0, valid: 0, validityPct: null, flagged: 0, flatRun: null, flatSuspicious: false, abruptChanges: 0, min: null, max: null, reasons: [] })),
      verdict: 'sin_datos', findings,
    }
  }

  const first = rows[0]!, last = rows[rows.length - 1]!
  const spanS = (last.t - first.t) / 1000

  // 2) cadencia, huecos, sesiones y secuencias
  const deltas: number[] = []
  rows.forEach((cur, i) => { const p = rows[i - 1]; if (p && p.r.sesion_arranque === cur.r.sesion_arranque) deltas.push((cur.t - p.t) / 1000) })
  deltas.sort((a, b) => a - b)
  const cadenceS = deltas.length ? (deltas[Math.floor(deltas.length / 2)] ?? null) : null
  const maxGapS = Math.max(30, 4 * (cadenceS ?? 0))
  const gaps: Gap[] = []
  const restarts: DiagnosticsReport['restarts'] = []
  let missing = 0, regressions = 0
  rows.forEach((cur, i) => {
    const p = rows[i - 1]
    if (!p) return
    if (p.r.sesion_arranque !== cur.r.sesion_arranque) { restarts.push({ atMs: cur.t, from: p.r.sesion_arranque, to: cur.r.sesion_arranque }); return }
    const dt = (cur.t - p.t) / 1000
    if (dt > maxGapS) gaps.push({ fromMs: p.t, toMs: cur.t, durationS: dt })
    const ds = cur.r.secuencia - p.r.secuencia
    if (ds > 1) missing += ds - 1
    else if (ds <= 0) regressions++
  })
  const basisS = o.expectedIntervalS && o.expectedIntervalS > 0 ? o.expectedIntervalS : cadenceS
  const expected = basisS && basisS > 0 ? Math.round(spanS / basisS) + 1 : null
  const availabilityPct = expected ? Math.min(100, (rows.length / expected) * 100) : null
  const bySession = new Map<string, { min: number; max: number }>()
  for (const { r } of rows) {
    const e = bySession.get(r.sesion_arranque)
    if (e) { e.min = Math.min(e.min, r.secuencia); e.max = Math.max(e.max, r.secuencia) } else bySession.set(r.sesion_arranque, { min: r.secuencia, max: r.secuencia })
  }
  const sentBySeq = [...bySession.values()].reduce((a, e) => a + (e.max - e.min + 1), 0)
  const completenessPct = sentBySeq > 0 ? Math.min(100, (rows.length / sentBySeq) * 100) : null
  const ageS = (o.nowMs - last.t) / 1000
  const untrusted = rows.filter(({ r }) => r.timestamp_source !== 'DISPOSITIVO_UTC').length

  // 3) latencia de recepción (sólo con hora UTC fiable del dispositivo)
  const lat: number[] = []
  let negative = 0
  for (const { r } of rows) {
    if (r.timestamp_source !== 'DISPOSITIVO_UTC' || !r.recorded_at) continue
    const d = (Date.parse(r.received_at) - Date.parse(r.recorded_at)) / 1000
    if (!Number.isFinite(d)) continue
    if (d < 0) negative++
    else lat.push(d)
  }
  lat.sort((a, b) => a - b)
  const latency = lat.length || negative ? { n: lat.length, medianS: percentile(lat, 0.5), p95S: percentile(lat, 0.95), maxS: lat[lat.length - 1] ?? 0, negative } : null

  // 4) sensores
  const sensors: SensorDiagnosis[] = SENSOR_DEFS.map((def) => {
    let valid = 0, flagged = 0, abrupt = 0
    let min = Infinity, max = -Infinity
    let run: { start: number; samples: number; value: number } | null = null
    const hold: { best: { samples: number; durationS: number; value: number } | null } = { best: null }
    rows.forEach(({ r, t }, i) => {
      const v = def.get(r)
      const q = r.calidad[def.key]
      const bad = q !== undefined && q !== 'OK'
      if (bad) flagged++
      const ok = v !== null && Number.isFinite(v) && !bad
      if (ok) { valid++; min = Math.min(min, v as number); max = Math.max(max, v as number) }
      // salto brusco entre mensajes consecutivos válidos, misma sesión y sin hueco
      const p = rows[i - 1]
      if (ok && p && p.r.sesion_arranque === r.sesion_arranque && (t - p.t) / 1000 <= maxGapS) {
        const pv = def.get(p.r)
        if (pv !== null && Number.isFinite(pv) && Math.abs((v as number) - pv) > def.jump) abrupt++
      }
      // racha plana
      if (ok && run && run.value === v && p && p.r.sesion_arranque === r.sesion_arranque) run.samples++
      else run = ok ? { start: t, samples: 1, value: v as number } : null
      if (run && run.samples >= 2) {
        const dur = (t - run.start) / 1000
        if (!hold.best || dur > hold.best.durationS) hold.best = { samples: run.samples, durationS: dur, value: run.value }
      }
    })
    const best = hold.best
    const total = rows.length
    const validityPct = total ? (valid / total) * 100 : null
    const flatSuspicious = best !== null && def.flatSuspectS !== null && best.durationS >= def.flatSuspectS
    const reasons: string[] = []
    let verdict: Verdict = 'ok'
    if (validityPct !== null && validityPct < 70) { verdict = 'fallo'; reasons.push(`Sólo ${fmt(validityPct, 0)} % de los mensajes tiene una lectura válida.`) }
    else if (validityPct !== null && validityPct < 95) { verdict = 'atencion'; reasons.push(`${fmt(validityPct, 0)} % de lecturas válidas (esperado ≥ 95 %).`) }
    if (flatSuspicious && best) { verdict = worst(verdict, 'atencion'); reasons.push(`Lectura idéntica (${fmt(best.value)} ${def.unit}) durante ${fmt(best.durationS / 60, 0)} min: un sensor con ruido de ADC rara vez queda perfectamente plano. Puede ser normal si el entorno no cambia.`) }
    if (abrupt >= 3) { verdict = worst(verdict, 'atencion'); reasons.push(`${abrupt} saltos bruscos (> ${def.jump} ${def.unit}) entre mensajes consecutivos.`) }
    return {
      key: def.key, label: def.label, unit: def.unit, verdict: valid === 0 ? 'fallo' : verdict, total, valid, validityPct, flagged,
      flatRun: best, flatSuspicious, abruptChanges: abrupt, min: min === Infinity ? null : min, max: max === -Infinity ? null : max,
      reasons: valid === 0 ? ['Ninguna lectura válida en la ventana.'] : reasons,
    }
  })

  // 5) hallazgos y veredicto global
  let verdict: Verdict = 'ok'
  if (ageS > maxAgeS) { findings.push({ id: 'D-FRESCURA-01', severity: 'warning', title: 'Datos desactualizados', detail: `El último mensaje tiene ${fmt(ageS, 0)} s (límite ${maxAgeS} s).` }); verdict = worst(verdict, 'atencion') }
  const parts = [availabilityPct, completenessPct].filter((x): x is number => x !== null)
  const effective = parts.length ? Math.min(...parts) : null
  if (effective !== null && effective < 90) {
    const critical = effective < 60
    findings.push({
      id: 'D-DISP-01', severity: critical ? 'critical' : 'warning', title: 'Disponibilidad baja',
      detail: `Disponibilidad ${availabilityPct === null ? 'sin estimar' : `${fmt(availabilityPct, 0)} % (intervalo ${fmt(basisS ?? 0, 0)} s${o.expectedIntervalS ? ' configurado' : ' observado'})`} · completitud por secuencia ${completenessPct === null ? 'sin estimar' : `${fmt(completenessPct, 0)} %`}. Estimaciones sobre la ventana consultada.`,
    })
    verdict = worst(verdict, critical ? 'fallo' : 'atencion')
  }
  if (gaps.length) { findings.push({ id: 'D-HUECO-01', severity: 'warning', title: `${gaps.length} hueco(s) en la recepción`, detail: `El mayor dura ${fmt(Math.max(...gaps.map((g) => g.durationS)), 0)} s (umbral de hueco ${fmt(maxGapS, 0)} s).` }); verdict = worst(verdict, 'atencion') }
  if (restarts.length) findings.push({ id: 'D-SESION-01', severity: 'info', title: `${restarts.length} reinicio(s) del dispositivo`, detail: 'Cambió la sesión de arranque: las secuencias y los cálculos de ciclos no se mezclan entre sesiones.' })
  if (duplicates) findings.push({ id: 'D-DUP-01', severity: 'info', title: `${duplicates} mensaje(s) duplicado(s) descartado(s)`, detail: 'Mismo dispositivo, sesión y secuencia: reenvíos del puente o del adaptador.' })
  if (missing) { findings.push({ id: 'D-SEC-01', severity: 'warning', title: `${missing} mensaje(s) ausente(s) en la secuencia`, detail: 'La secuencia salta dentro de una misma sesión: se perdieron mensajes entre el dispositivo y el almacén.' }); verdict = worst(verdict, 'atencion') }
  if (regressions) findings.push({ id: 'D-SEC-02', severity: 'warning', title: `${regressions} retroceso(s) de secuencia`, detail: 'Secuencia no creciente dentro de una sesión (reordenamiento o reinicio sin cambio de sesión).' })
  if (untrusted) findings.push({ id: 'D-HORA-01', severity: 'info', title: `${untrusted} mensaje(s) sin hora fiable del dispositivo`, detail: 'Se usó la hora de recepción como referencia; no son mediciones con marca de tiempo propia.' })
  if (latency && latency.negative) findings.push({ id: 'D-HORA-02', severity: 'warning', title: `${latency.negative} mensaje(s) con hora del dispositivo posterior a la recepción`, detail: 'Indica un reloj del dispositivo adelantado.' })
  for (const s of sensors) {
    verdict = worst(verdict, s.verdict)
    if (s.verdict !== 'ok' && s.verdict !== 'sin_datos') findings.push({ id: `D-SENS-${s.key}`, severity: s.verdict === 'fallo' ? 'critical' : 'warning', title: `${s.label}: ${s.verdict === 'fallo' ? 'fallo' : 'requiere atención'}`, detail: s.reasons.join(' ') })
  }
  if (rows.length < MIN_ROWS) {
    findings.push({ id: 'D-DATOS-01', severity: 'info', title: 'Pocos mensajes para diagnosticar', detail: `Hay ${rows.length} mensaje(s); se necesitan al menos ${MIN_ROWS} para afirmar que los datos están en buen estado. Un fallo evidente se informa igualmente.` })
    if (verdict === 'ok') verdict = 'sin_datos'
    for (const s of sensors) if (s.verdict === 'ok') s.verdict = 'sin_datos'
  }
  const sev: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 }
  findings.sort((a, b) => sev[a.severity] - sev[b.severity] || a.id.localeCompare(b.id))

  return {
    rows: rows.length, from: first.t, to: last.t, spanS, cadenceS, expected, availabilityPct, completenessPct, gaps, longestGapS: gaps.reduce((m, g) => Math.max(m, g.durationS), 0), ageS,
    sessions: new Set(rows.map((x) => x.r.sesion_arranque)).size, restarts, duplicates, missingSequence: missing, sequenceRegressions: regressions,
    untrustedTimestamps: untrusted, latency, sensors, verdict, findings,
  }
}
