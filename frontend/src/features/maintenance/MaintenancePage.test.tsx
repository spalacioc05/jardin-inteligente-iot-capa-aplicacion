import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as download from '@/lib/download'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { device } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import type { MaintenanceEntry } from '@/types/api'
import MaintenancePage from './MaintenancePage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

const entry = (o: Partial<MaintenanceEntry> = {}): MaintenanceEntry => ({
  id: 1, device_id: 'sim-1', simulated: true, type: 'LIMPIEZA', type_label: 'Limpieza', component: 'suelo', detail: 'Limpié la sonda', performed_at: '2026-12-03T15:00:00Z',
  registered_at: '2026-12-03T15:05:00Z', registered_by: 'demo-local', voided: false, voided_at: null, voided_by: null, void_reason: null, ...o,
})
const TYPES = [{ code: 'LIMPIEZA', label: 'Limpieza' }, { code: 'CALIBRACION', label: 'Calibración de un sensor' }]

describe('MaintenancePage', () => {
  beforeEach(() => {
    resetFakeService()
    vi.mocked(svc.listMaintenanceTypes).mockResolvedValue(TYPES as never)
    vi.mocked(svc.listMaintenance).mockResolvedValue([entry()] as never)
  })

  it('lista los registros, rotula el dispositivo simulado y exporta CSV', async () => {
    const spy = vi.spyOn(download, 'downloadText').mockImplementation(() => undefined)
    renderPage(<MaintenancePage />)
    const item = await screen.findByTestId('maint-item')
    expect(within(item).getByText('Limpié la sonda')).toBeInTheDocument()
    expect(within(item).getByText(/Sensor de humedad del suelo/)).toBeInTheDocument()
    expect(screen.getByTestId('maint-sim-note')).toHaveTextContent(/SIMULADO/)
    fireEvent.click(screen.getByTestId('maint-csv'))
    expect(spy).toHaveBeenCalledWith(expect.stringMatching(/^mantenimiento_SIMULADO_.*\.csv$/), 'text/csv', expect.stringContaining('LIMPIEZA'))
  })

  it('valida antes de enviar: no llama al servicio con un formulario incompleto', async () => {
    renderPage(<MaintenancePage />)
    await screen.findByTestId('maint-form')
    fireEvent.click(screen.getByTestId('maint-submit'))
    expect(await screen.findByText('Elija el tipo de mantenimiento.')).toBeInTheDocument()
    expect(screen.getByText('Describa qué se hizo.')).toBeInTheDocument()
    expect(svc.addMaintenance).not.toHaveBeenCalled()
  })

  it('registra un mantenimiento con fecha en UTC y refresca la lista', async () => {
    vi.mocked(svc.addMaintenance).mockResolvedValue(entry({ id: 2 }) as never)
    renderPage(<MaintenancePage />)
    await screen.findByTestId('maint-form')
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'Calibración de un sensor' }).length).toBeGreaterThan(0))
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'CALIBRACION' } })
    fireEvent.change(screen.getByLabelText('Componente (opcional)'), { target: { value: 'tanque' } })
    fireEvent.change(screen.getByLabelText('Qué se hizo'), { target: { value: '  Calibré en seco  ' } })
    fireEvent.change(screen.getByLabelText(/Cuándo se hizo/), { target: { value: '2026-12-01T09:30' } })
    fireEvent.click(screen.getByTestId('maint-submit'))
    await waitFor(() => expect(svc.addMaintenance).toHaveBeenCalledTimes(1))
    expect(svc.addMaintenance).toHaveBeenCalledWith('SIM_Jardin_Nodo1', { type: 'CALIBRACION', detail: 'Calibré en seco', component: 'tanque', performed_at: '2026-12-01T14:30:00.000Z' })
    await waitFor(() => expect(svc.listMaintenance).toHaveBeenCalledTimes(2))
  })

  it('anular exige un motivo, no borra y muestra el motivo del registro anulado', async () => {
    vi.mocked(svc.voidMaintenance).mockResolvedValue(entry({ voided: true, voided_at: '2026-12-03T16:00:00Z', void_reason: 'Duplicado' }) as never)
    renderPage(<MaintenancePage />)
    fireEvent.click(await screen.findByTestId('maint-void'))
    const confirm = await screen.findByTestId('maint-void-confirm')
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Motivo de la anulación'), { target: { value: ' Duplicado ' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(svc.voidMaintenance).toHaveBeenCalledWith(1, 'Duplicado'))
  })

  it('los anulados se muestran tachados con su motivo y se pueden ocultar; no ofrecen anular de nuevo', async () => {
    vi.mocked(svc.listMaintenance).mockResolvedValue([entry({ voided: true, voided_at: '2026-12-03T16:00:00Z', void_reason: 'Duplicado' }), entry({ id: 2, detail: 'Otro' })] as never)
    renderPage(<MaintenancePage />)
    expect(await screen.findAllByTestId('maint-item')).toHaveLength(2)
    expect(screen.getByTestId('maint-void-reason')).toHaveTextContent('Motivo: Duplicado')
    expect(screen.getAllByTestId('maint-void')).toHaveLength(1)
    fireEvent.click(screen.getByLabelText('Mostrar anulados'))
    expect(screen.getAllByTestId('maint-item')).toHaveLength(1)
  })

  it('el filtro por tipo y el estado vacío', async () => {
    vi.mocked(svc.listMaintenance).mockResolvedValue([entry(), entry({ id: 2, type: 'CALIBRACION', type_label: 'Calibración de un sensor', detail: 'Calibrado' })] as never)
    renderPage(<MaintenancePage />)
    await screen.findAllByTestId('maint-item')
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'Calibración de un sensor' }).length).toBeGreaterThan(0))
    fireEvent.change(screen.getByLabelText('Filtrar por tipo'), { target: { value: 'CALIBRACION' } })
    expect(screen.getAllByTestId('maint-item')).toHaveLength(1)
  })

  it('sin registros muestra un estado vacío y desactiva el CSV', async () => {
    vi.mocked(svc.listMaintenance).mockResolvedValue([])
    renderPage(<MaintenancePage />)
    expect(await screen.findByText('Aún no hay mantenimientos registrados')).toBeInTheDocument()
    expect(screen.getByTestId('maint-csv')).toBeDisabled()
  })

  it('un error del servidor se muestra con reintento (p. ej. migración no desplegada)', async () => {
    vi.mocked(svc.listMaintenance).mockRejectedValue(new Error('La bitácora de mantenimiento aún no está desplegada en Supabase'))
    renderPage(<MaintenancePage />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/aún no está desplegada/)
    expect(screen.getByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
  })

  it('un observador sólo consulta: sin formulario ni botón de anular', async () => {
    vi.mocked(svc.auth.init).mockResolvedValue({ principal: { actor: 'ana', role: 'viewer', mode: 'cloud', local_demo: false }, requiresLogin: false, loginKind: 'password' } as never)
    renderPage(<MaintenancePage />)
    await screen.findByTestId('maint-item')
    expect(screen.queryByTestId('maint-form')).toBeNull()
    expect(screen.queryByTestId('maint-void')).toBeNull()
    expect(screen.getByText(/observador/)).toBeInTheDocument()
  })

  it('un dispositivo físico no muestra el aviso de simulación', async () => {
    vi.mocked(svc.listDevices).mockResolvedValue([device({ simulated: false, adapter: 'http', name: 'Nodo real' })])
    renderPage(<MaintenancePage />)
    await screen.findByTestId('maint-item')
    expect(screen.queryByTestId('maint-sim-note')).toBeNull()
  })
})
