import { describe, expect, it } from 'vitest'
import type { InventoryItem, MaintenanceEntry } from '@/types/api'
import { componentLabel, componentOptions, fromLocalInput, maintenanceFileName, maintenanceToCsv, toLocalInput, validateForm } from './maintenance'

const entry = (o: Partial<MaintenanceEntry> = {}): MaintenanceEntry => ({
  id: 1, device_id: 'sim-1', simulated: true, type: 'LIMPIEZA', type_label: 'Limpieza', component: 'suelo', detail: 'Limpié el sensor', performed_at: '2026-12-03T15:00:00Z',
  registered_at: '2026-12-03T15:05:00Z', registered_by: 'demo', voided: false, voided_at: null, voided_by: null, void_reason: null, ...o,
})
const item = (componente: string): InventoryItem => ({ clase: 'sensor', componente, tipo: componente, unidad: null, simbolo: null, modelo: null, activo: true, gpio: null, modo_gpio: null, funcion: null })

describe('fechas de la bitácora (hora de Colombia, UTC−5)', () => {
  it('convierte datetime-local a UTC y de vuelta', () => {
    expect(fromLocalInput('2026-12-03T10:00')).toBe('2026-12-03T15:00:00.000Z')
    expect(toLocalInput(new Date('2026-12-03T15:00:00Z'))).toBe('2026-12-03T10:00')
    expect(toLocalInput(new Date('2026-12-03T02:30:00Z'))).toBe('2026-12-02T21:30') // cruza de día
  })
  it('rechaza formatos y fechas inexistentes', () => {
    expect(fromLocalInput('')).toBeNull()
    expect(fromLocalInput('2026-02-31T10:00')).toBeNull()
    expect(fromLocalInput('2026-12-03 10:00')).toBeNull()
  })
})

describe('validateForm', () => {
  const now = new Date('2026-12-03T15:00:00Z')
  const ok = { type: 'LIMPIEZA', component: '', detail: 'Hecho', performedAt: '2026-12-03T10:00' }
  it('acepta un formulario correcto (componente opcional)', () => expect(validateForm(ok, now)).toEqual({}))
  it('exige tipo, detalle y fecha válida', () => {
    const e = validateForm({ type: '', component: '', detail: '   ', performedAt: 'x' }, now)
    expect(Object.keys(e).sort()).toEqual(['detail', 'performedAt', 'type'])
  })
  it('rechaza el futuro (con 5 min de margen), el pasado remoto y el detalle largo', () => {
    expect(validateForm({ ...ok, performedAt: '2026-12-03T10:04' }, now)).toEqual({}) // +4 min: dentro del margen
    expect(validateForm({ ...ok, performedAt: '2026-12-03T10:10' }, now).performedAt).toMatch(/futura/)
    expect(validateForm({ ...ok, performedAt: '2019-12-31T10:00' }, now).performedAt).toMatch(/2020/)
    expect(validateForm({ ...ok, detail: 'x'.repeat(1001) }, now).detail).toMatch(/1000/)
  })
})

describe('componentes', () => {
  it('une inventario y piezas estructurales sin duplicar', () => {
    const o = componentOptions([item('suelo'), item('suelo'), item('tanque')])
    expect(o.map((c) => c.code)).toEqual(['suelo', 'tanque', 'manguera', 'caja_circuitos', 'estructura', 'esp32'])
  })
  it('etiqueta con nombres legibles y tolera códigos desconocidos', () => {
    expect(componentLabel('distancia')).toMatch(/ultrasónico/)
    expect(componentLabel(null)).toBe('Sin componente específico')
    expect(componentLabel('otro_x')).toBe('otro_x')
  })
})

describe('CSV', () => {
  it('rotula el origen, escapa y neutraliza fórmulas', () => {
    const csv = maintenanceToCsv([entry({ detail: '=cmd|"x", y', voided: true, void_reason: 'error' })])
    const [head, row] = csv.trim().split('\n')
    expect(head).toContain('simulado')
    expect(row).toContain('true,LIMPIEZA')
    expect(row).toContain(`"'=cmd|""x"", y"`)
  })
  it('el nombre de archivo marca lo simulado', () => {
    expect(maintenanceFileName('sim 1', true, '2026-12-03')).toBe('mantenimiento_SIMULADO_sim_1_2026-12-03.csv')
    expect(maintenanceFileName('esp32', false, '2026-12-03')).toBe('mantenimiento_esp32_2026-12-03.csv')
  })
})
