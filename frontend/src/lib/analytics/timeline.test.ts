import { describe, expect, it } from 'vitest'
import { command, event } from '@/test/fixtures'
import type { MaintenanceEntry } from '@/types/api'
import { reconstructCycles } from './cycles'
import type { Sample } from './samples'
import { buildTimeline, sampleBefore, type TimelineInput } from './timeline'

const T0 = Date.parse('2026-12-02T10:00:00Z')
const iso = (s: number) => new Date(T0 + s * 1000).toISOString()
const smp = (s: number, o: Partial<Sample> = {}): Sample => ({ t: T0 + s * 1000, session: 'b1', seq: s, simulated: true, pump: false, light: false, soil: 40, distance: 2.5, mode: 'AUTO', lockout: false, ...o })
const maint = (o: Partial<MaintenanceEntry> = {}): MaintenanceEntry => ({
  id: 1, device_id: 'SIM_Jardin_Nodo1', simulated: true, type: 'CALIBRACION', type_label: 'Calibración de un sensor', component: 'suelo', detail: 'Calibré en seco', performed_at: iso(-300),
  registered_at: iso(-290), registered_by: 'ana', voided: false, voided_at: null, voided_by: null, void_reason: null, ...o,
})
const base = (o: Partial<TimelineInput> = {}): TimelineInput => ({ simulated: true, events: [], commands: [], cycles: [], maintenance: [], samples: [], soilThreshold: 50, ...o })
const basesOf = (item: { explanation: { basis: string }[] }) => item.explanation.map((x) => x.basis)

describe('línea de tiempo', () => {
  it('une las fuentes y ordena de la más reciente a la más antigua, de forma determinista', () => {
    const input = base({
      events: [event({ id: 'e1', type: 'PUMP_START', severity: 'info', occurred_at: iso(10) })],
      commands: [command({ created_at: iso(5) })],
      maintenance: [maint()],
    })
    const a = buildTimeline(input)
    expect(a.map((x) => x.source)).toEqual(['evento', 'orden', 'mantenimiento'])
    expect(buildTimeline(input)).toEqual(a)
  })

  it('nunca mezcla datos reales y simulados', () => {
    const items = buildTimeline(base({
      simulated: false,
      events: [event({ id: 'sim', simulated: true }), event({ id: 'real', simulated: false })],
      commands: [command({ simulated: true })],
      maintenance: [maint({ simulated: true })],
    }))
    expect(items.map((x) => x.id)).toEqual(['evento:real'])
  })

  it('arranque automático: cita humedad y modo REPORTADOS y la regla, sin inventar una orden', () => {
    const [it0] = buildTimeline(base({
      events: [event({ id: 'p', type: 'PUMP_START', severity: 'info', occurred_at: iso(20) })],
      samples: [smp(15, { soil: 41.5 }), smp(20, { soil: 41.5, pump: true })],
    }))
    const text = it0!.explanation.map((x) => x.text).join(' ')
    expect(text).toContain('Modo reportado: AUTO')
    expect(text).toContain('41,5 %')
    expect(text).toContain('umbral configurado: 50 %')
    expect(basesOf(it0!)).toEqual(expect.arrayContaining(['reportado', 'regla']))
  })

  it('arranque manual: usa la orden confirmada si existe; si no, lo declara como inferido', () => {
    const ev = event({ id: 'p', type: 'PUMP_START', severity: 'info', occurred_at: iso(20) })
    const samples = [smp(20, { mode: 'MANUAL', pump: true })]
    const withCmd = buildTimeline(base({ events: [ev], samples, commands: [command({ created_at: iso(18), requested_by: 'luis' })] })).find((x) => x.id === 'evento:p')!
    expect(withCmd.explanation[0]).toMatchObject({ basis: 'reportado' })
    expect(withCmd.explanation[0]!.text).toContain('luis')
    const without = buildTimeline(base({ events: [ev], samples })).find((x) => x.id === 'evento:p')!
    expect(without.explanation[0]).toMatchObject({ basis: 'inferido' })
    expect(without.explanation[0]!.text).toContain('No hay una orden confirmada')
  })

  it('una orden rechazada o expirada no se presenta como ejecutada', () => {
    const items = buildTimeline(base({ commands: [
      command({ id: 'r', state: 'RECHAZADO', reason_text: 'Suelo húmedo', created_at: iso(1) }),
      command({ id: 'x', state: 'EXPIRADO', created_at: iso(2) }),
    ] }))
    const rej = items.find((x) => x.id === 'orden:r')!
    const exp = items.find((x) => x.id === 'orden:x')!
    expect(rej.severity).toBe('warning')
    expect(rej.explanation.map((e) => e.text).join(' ')).toContain('Suelo húmedo')
    expect(exp.explanation.map((e) => e.text).join(' ')).toContain('NO se asume ejecutada')
  })

  it('emergencia del tanque: distancia reportada + regla; sin telemetría lo dice en vez de inventar', () => {
    const ev = event({ id: 't', type: 'TANK_EMERGENCY', occurred_at: iso(30) })
    const ctx = buildTimeline(base({ events: [ev], samples: [smp(29, { distance: 6.2 })] }))[0]!
    expect(ctx.explanation[0]!.text).toContain('6,2 cm')
    expect(ctx.explanation[0]!.text).toContain('emergencia')
    expect(basesOf(ctx)).toContain('regla')
    const none = buildTimeline(base({ events: [ev] }))[0]!
    expect(none.explanation[0]).toMatchObject({ basis: 'inferido' })
    expect(none.explanation[0]!.text).toContain('Sin telemetría cercana')
  })

  it('la telemetría lejana (>30 s) no se usa como contexto', () => {
    expect(sampleBefore([smp(0)], T0 + 31_000)).toBeNull()
    expect(sampleBefore([smp(0)], T0 + 30_000)).not.toBeNull()
    expect(sampleBefore([smp(10)], T0 + 5_000)).toBeNull() // una muestra posterior no explica un evento previo
  })

  it('parada: separa la causa informada, la inferida del ciclo y la duración observada', () => {
    const samples = [smp(0), smp(5, { pump: true }), smp(10, { pump: true }), smp(15, { pump: false, soil: 55 }), smp(30, { soil: 56 })]
    const cycles = reconstructCycles(samples, { soilThreshold: 50, nowMs: T0 + 40_000 })
    const [stop] = buildTimeline(base({
      events: [event({ id: 's', type: 'PUMP_STOP', severity: 'info', occurred_at: iso(15), details: { causa: 'SEGURIDAD', motivo: 'SUELO_HUMEDO' } })],
      cycles, samples,
    })).filter((x) => x.source === 'evento')
    const lines = stop!.explanation
    expect(lines.find((l) => l.basis === 'reportado')!.text).toContain('SEGURIDAD')
    expect(lines.some((l) => l.basis === 'inferido' && /umbral/.test(l.text))).toBe(true)
    expect(lines.some((l) => /Duración observada: 10 s/.test(l.text))).toBe(true)
  })

  it('los ciclos sin arranque observado no se ubican en el tiempo', () => {
    const samples = [smp(0, { pump: true }), smp(5, { pump: true })]
    const cycles = reconstructCycles(samples, { nowMs: T0 + 1_000_000 })
    expect(cycles[0]!.startMs).toBeNull()
    expect(buildTimeline(base({ cycles, samples })).filter((x) => x.source === 'ciclo')).toHaveLength(0)
  })

  it('ciclo completo: volumen nominal marcado como inferido (no medido)', () => {
    const samples = [smp(0), smp(5, { pump: true }), smp(10, { pump: true }), smp(15), smp(30, { soil: 52 })]
    const cycles = reconstructCycles(samples, { nowMs: T0 + 40_000 })
    const cyc = buildTimeline(base({ cycles, samples })).find((x) => x.source === 'ciclo')!
    const vol = cyc.explanation.find((l) => /NOMINAL/.test(l.text))!
    expect(vol.basis).toBe('inferido')
    expect(vol.text).toContain('no medido')
  })

  it('mantenimiento: «registrado por una persona», con el motivo si fue anulado', () => {
    const [m] = buildTimeline(base({ maintenance: [maint({ voided: true, void_reason: 'Duplicado' })] }))
    expect(m!.title).toContain('(anulado)')
    expect(basesOf(m!).every((b) => b === 'registrado')).toBe(true)
    expect(m!.explanation.at(-1)!.text).toContain('Duplicado')
  })

  it('desconexión: reconoce que no se sabe la causa', () => {
    const [d] = buildTimeline(base({ events: [event({ id: 'o', type: 'DEVICE_OFFLINE', severity: 'warning', occurred_at: iso(50) })] }))
    expect(d!.explanation.some((l) => l.basis === 'inferido' && /No se sabe/.test(l.text))).toBe(true)
  })

  it('ignora instantes inválidos sin romper', () => {
    expect(buildTimeline(base({ events: [event({ id: 'bad', occurred_at: 'no-fecha' })] }))).toEqual([])
  })
})
