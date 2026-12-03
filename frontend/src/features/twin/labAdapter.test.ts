import { describe, expect, it } from 'vitest'
import { labFrameToTwinModel } from './labAdapter'
import { deriveVisuals } from './twinVisuals'
import { runScenario } from '@/lib/lab/engine'
import { SCENARIOS } from '@/lib/lab/scenarios'
import type { LabSample } from '@/lib/lab/engine'

const sample = (o: Partial<LabSample> = {}): LabSample => ({
  t: 10, soilTrue: 40, soil: 40, dist: 3, light: 50, pump: false, lamp: false, led: 'VERDE', buzzer: false, lockout: false, rest: 0, pumpMode: 'AUTO', lightMode: 'AUTO', ...o,
})

describe('adaptador laboratorio → gemelo', () => {
  it('siempre es SIMULADO y vigente, con el estado de la muestra', () => {
    const m = labFrameToTwinModel(sample({ pump: true, lamp: true, led: 'AMARILLO', dist: 4.4 }))
    expect(m.simulated).toBe(true)
    expect(m.live).toBe(true)
    expect(m.pumpOn && m.lightOn && !m.buzzerOn).toBe(true)
    expect(m.led).toBe('AMARILLO')
    expect(m.tank.zone).toBe('ADVERTENCIA')
    expect(m.components.manguera.state).toBe('activo')
    expect(m.lastUpdate).toBeNull()
  })

  it('una lectura sin valor es «Sin lectura válida», no cero, y el DHT11 (que el laboratorio no modela) queda sin lectura', () => {
    const m = labFrameToTwinModel(sample({ soil: null, dist: null, light: null, led: 'ROJO', buzzer: true }))
    expect(m.components.sustrato.value).toBe('Sin lectura válida')
    expect(m.components.ultrasonico.value).toBe('Sin lectura válida')
    expect(m.readings.soilPct).toBeNull()
    expect(m.readings.tempC).toBeNull()
    expect(m.components.sustrato.quality).toBe('INVALIDA')
    const v = deriveVisuals(m)
    expect(v.emergency).toBe(true)
    expect(v.buzzer).toBe('on')
  })

  it('alimenta la escena a lo largo de una ejecución completa del laboratorio sin romperse', () => {
    const run = runScenario(SCENARIOS[0]!)
    for (const s of run.samples.filter((_, i) => i % 25 === 0)) {
      const m = labFrameToTwinModel(s)
      expect(m.live && m.simulated).toBe(true)
      expect(m.pumpOn).toBe(s.pump)
      expect(m.lightOn).toBe(s.lamp)
      expect(m.led).toBe(s.led)
    }
  })
})
