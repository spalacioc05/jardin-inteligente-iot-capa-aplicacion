import { describe, expect, it } from 'vitest'
import { reconstructCycles } from '@/lib/analytics/cycles'
import { diagnose } from '@/lib/analytics/diagnostics'
import { predictThresholdCrossing } from '@/lib/analytics/prediction'
import { generateRecommendations } from '@/lib/analytics/recommendations'
import { toSamples } from '@/lib/analytics/samples'
import { summarizeWater } from '@/lib/analytics/water'
import { status, telemetry } from '@/test/fixtures'
import type { Telemetry } from '@/types/api'
import { ALL_SECTIONS, buildReport, windowNote, csvCell, cyclesToCsv, reportFileName, reportToJson, type ReportInput } from './report'

const NOW = Date.parse('2026-12-02T12:00:00Z')

function rows(): Telemetry[] {
  return Array.from({ length: 40 }, (_, i) => {
    const t = new Date(NOW - (39 - i) * 5000 - 2000).toISOString()
    const pumping = i >= 10 && i <= 15
    return telemetry({ sesion_arranque: 'b1', secuencia: i + 1, reference_at: t, recorded_at: t, received_at: t, bomba: pumping, humedad_suelo: i < 10 ? 40 : i <= 15 ? 40 + (i - 9) * 3.5 : 62, modo_bomba: 'AUTO' })
  })
}

function input(over: Partial<ReportInput> = {}, simulated = true): ReportInput {
  const data = rows().map((r) => ({ ...r, simulated }))
  const samples = toSamples(data)
  const cycles = reconstructCycles(samples, { soilThreshold: 50, nowMs: NOW })
  const prediction = predictThresholdCrossing(samples, { threshold: 50, nowMs: NOW })
  const st = status({ simulated, stale: false }, { ...data[data.length - 1]!, simulated })
  return {
    generatedAt: new Date(NOW), device: { id: 'SIM_Jardin_Nodo1', name: 'Nodo simulado', adapter: 'simulator', simulated }, status: st,
    thresholds: { soil: 50, light: 3 }, window: { from: samples[0]!.t, to: samples[samples.length - 1]!.t, rows: samples.length },
    cycles, water: summarizeWater(cycles), prediction, diagnostics: diagnose(data, { nowMs: NOW }),
    recommendations: generateRecommendations({ nowMs: NOW, connection: st.connection, stale: false, telemetry: st.telemetry, soilThreshold: 50, lightThreshold: 3, prediction, cycles, samples }), ...over,
  }
}

describe('informes', () => {
  it('un informe simulado lo declara en origen, etiqueta y nombre de archivo', () => {
    const r = buildReport(input())
    expect(r.origin).toBe('simulado')
    expect(r.originLabel).toMatch(/^DATOS SIMULADOS/)
    expect(reportFileName(r, 'json')).toBe('informe_SIMULADO_SIM_Jardin_Nodo1_2026-12-02.json')
    const j = JSON.parse(reportToJson(r))
    expect(j).toMatchObject({ origen: 'simulado', simulado: true })
    expect(j.origin).toBeUndefined()
  })

  it('un informe del dispositivo físico no se etiqueta como simulado', () => {
    const r = buildReport(input({}, false))
    expect(r.origin).toBe('dispositivo_fisico')
    expect(r.originLabel).not.toMatch(/SIMULADOS/)
    expect(reportFileName(r, 'csv')).toBe('informe_SIM_Jardin_Nodo1_2026-12-02_ciclos.csv')
  })

  it('declara el caudal nominal y las notas de limitaciones obligatorias', () => {
    const r = buildReport(input())
    expect(r.water?.nominalFlowLph).toBe(240)
    const notes = r.notes.join('\n')
    for (const frag of ['RELATIVO', 'no son lux', 'no equivale a un porcentaje de llenado', 'NOMINAL', 'caudalímetro', 'ahorros', 'ventana consultada']) expect(notes).toContain(frag)
  })

  it('el CSV de ciclos usa el volumen nominal de 240 L/h y marca el origen en cada fila', () => {
    const r = buildReport(input())
    const lines = cyclesToCsv(r).trim().split('\n')
    expect(lines[0]).toContain('caudal_nominal_l_h')
    expect(lines.length).toBeGreaterThanOrEqual(2)
    const cols = lines[1]!.split(',')
    expect(cols.slice(0, 3)).toEqual(['simulado', 'true', 'SIM_Jardin_Nodo1'])
    const dur = Number(cols[7]), vol = Number(cols[15])
    expect(vol).toBeCloseTo((dur * 240) / 3600, 6)
    expect(cols[16]).toBe('240')
  })

  it('las secciones desactivadas no se incluyen (ni en JSON ni en CSV)', () => {
    const r = buildReport(input({ sections: { cycles: false, recommendations: false, diagnostics: false } }))
    expect(r.cycles).toBeNull(); expect(r.water).toBeNull(); expect(r.recommendations).toBeNull(); expect(r.diagnostics).toBeNull()
    expect(cyclesToCsv(r).trim().split('\n')).toHaveLength(1)
    expect(buildReport(input({ sections: ALL_SECTIONS })).diagnostics).not.toBeNull()
  })

  it('un valor sin lectura válida se escribe como tal, nunca como 0', () => {
    const base = input()
    const st = { ...base.status, telemetry: { ...base.status.telemetry!, distancia_tanque_cm: null } }
    const r = buildReport({ ...base, status: st })
    expect(r.state.values.find((v) => v.label.startsWith('Distancia'))?.value).toBe('Sin lectura válida')
  })

  it('es determinista: la misma entrada produce el mismo JSON', () => {
    expect(reportToJson(buildReport(input()))).toBe(reportToJson(buildReport(input())))
  })

  it('neutraliza la inyección de fórmulas y escapa comillas y comas en el CSV', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('+1')).toBe("'+1")
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell(-3)).toBe('-3') // números negativos legítimos no se alteran
    expect(csvCell(null)).toBe('')
  })

  it('la nota de alcance usa la ventana real y declara el recorte por tope', () => {
    expect(windowNote({ from: 0, to: 1, rows: 1440, hours: 2 })).toMatch(/últimas 2 h \(1\.?440 mensajes\)/)
    expect(windowNote({ from: 0, to: 1, rows: 1440, hours: 2 })).not.toMatch(/500/)
    const cut = windowNote({ from: 0, to: 1, rows: 20000, hours: 48, truncated: true, total: 34560 })
    expect(cut).toMatch(/tope de la consulta/)
    expect(cut).toMatch(/34\.?560/)
    expect(buildReport(input()).notes.at(-1)).toMatch(/no es un histórico completo/)
  })
})
