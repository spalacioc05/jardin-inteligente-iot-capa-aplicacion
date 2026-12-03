import { describe, expect, it } from 'vitest'
import { runScenario } from './engine'
import { addExperiment, compareExperiments, comparisonToCsv, comparisonToJson, experimentName, MAX_EXPERIMENTS, type Experiment } from './experiments'
import { scenarioById } from './scenarios'

const run = (id: string, o = {}) => runScenario(scenarioById(id)!, o)
const exp = (id: string, o = {}, seq = 1): Experiment => {
  const r = addExperiment([], run(id, o), seq)
  if (!r.ok) throw new Error('no se pudo agregar')
  return r.added
}

describe('experimentos del laboratorio', () => {
  it('nombra la ejecución con escenario y parámetros', () => {
    expect(experimentName(run('riego-automatico', { soilThreshold: 60 }))).toBe('Riego automático por suelo seco · humedad 60 % · luz 3 % · 300 s')
  })
  it('no duplica ejecuciones idénticas y respeta el máximo', () => {
    const first = addExperiment([], run('riego-automatico'), 1)
    expect(first.ok).toBe(true)
    const dup = addExperiment(first.list, run('riego-automatico'), 2)
    expect(dup).toMatchObject({ ok: false, reason: 'duplicado' })
    let list = first.list
    for (let i = 0; list.length < MAX_EXPERIMENTS; i++) {
      const r = addExperiment(list, run('riego-automatico', { soilThreshold: 40 + i }), i + 3)
      if (r.ok) list = r.list
    }
    expect(addExperiment(list, run('riego-automatico', { soilThreshold: 99 }), 99)).toMatchObject({ ok: false, reason: 'lleno' })
  })
  it('compara dos umbrales del mismo escenario y explica qué cambió', () => {
    const a = exp('riego-automatico', { soilThreshold: 50 })
    const b = exp('riego-automatico', { soilThreshold: 70 }, 2)
    const c = compareExperiments(a, b)
    expect(c.sameScenario).toBe(true)
    expect(c.identical).toBe(false)
    expect(c.paramDiffs).toEqual([{ param: 'Umbral de humedad (%)', a: 50, b: 70 }])
    const water = c.rows.find((r) => r.metric === 'Volumen nominal')!
    expect(water.delta).toBeCloseTo(water.b - water.a, 2)
    expect(c.soil.length).toBe(a.run.samples.length)
    expect(c.soil[0]).toMatchObject({ t: 0 })
  })
  it('compara escenarios distintos y alinea trazas de distinta duración', () => {
    const a = exp('riego-automatico')
    const b = exp('operacion-normal', {}, 2)
    const c = compareExperiments(a, b)
    expect(c.sameScenario).toBe(false)
    expect(c.paramDiffs[0]!.param).toBe('Escenario')
    const tail = c.soil[c.soil.length - 1]!
    // A dura 300 s y B 180 s: tras 180 s sólo existe A
    expect(tail.t).toBe(Math.max(a.run.samples.at(-1)!.t, b.run.samples.at(-1)!.t))
    expect(c.soil.find((r) => r.t === 250)).toMatchObject({ b: null })
  })
  it('exporta CSV y JSON rotulados como simulación de laboratorio', () => {
    const a = exp('riego-automatico')
    const b = exp('riego-automatico', { soilThreshold: 70 }, 2)
    const csv = comparisonToCsv(a, b)
    const lines = csv.trim().split('\n')
    expect(lines[0]).toBe('origen,simulado,tipo,clave,experimento_a,experimento_b,diferencia_b_menos_a,unidad')
    expect(lines.slice(1).every((l) => l.startsWith('laboratorio_virtual,true,'))).toBe(true)
    expect(csv).toContain('metrica,"Volumen nominal"')
    expect(csv).toContain(a.run.fingerprint)
    const json = JSON.parse(comparisonToJson(a, b))
    expect(json).toMatchObject({ origen: 'laboratorio_virtual', simulado: true })
    expect(json.aviso).toMatch(/No son mediciones/)
    expect(json.parametros_distintos).toHaveLength(1)
    expect(json.a.huella).toBe(a.run.fingerprint)
  })
})
