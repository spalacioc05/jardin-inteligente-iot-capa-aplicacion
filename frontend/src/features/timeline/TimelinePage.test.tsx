import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { command, device, event, status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import type { MaintenanceEntry, Telemetry } from '@/types/api'
import TimelinePage from './TimelinePage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

const NOW = Date.now()
const at = (s: number) => new Date(NOW - 600_000 + s * 1000).toISOString()
function rows(simulated = true): Telemetry[] {
  return Array.from({ length: 20 }, (_, i) => telemetry({
    sesion_arranque: 'b1', secuencia: i + 1, reference_at: at(i * 5), recorded_at: at(i * 5), received_at: at(i * 5), simulated,
    bomba: i >= 6 && i <= 9, humedad_suelo: 41.5, distancia_tanque_cm: 2.5, modo_bomba: 'AUTO',
  }))
}
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 100 })
const maint: MaintenanceEntry = {
  id: 1, device_id: 'SIM_Jardin_Nodo1', simulated: true, type: 'LIMPIEZA', type_label: 'Limpieza', component: 'suelo', detail: 'Limpié la sonda', performed_at: at(-100),
  registered_at: at(-90), registered_by: 'ana', voided: false, voided_at: null, voided_by: null, void_reason: null,
}

describe('TimelinePage', () => {
  beforeEach(() => {
    resetFakeService()
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows()) as never)
    vi.mocked(svc.listEvents).mockResolvedValue(page([
      event({ id: 'p', type: 'PUMP_START', severity: 'info', message: 'Bomba encendida', occurred_at: at(30) }),
      event({ id: 'e', type: 'TANK_EMERGENCY', occurred_at: at(60) }),
    ]) as never)
    vi.mocked(svc.listCommands).mockResolvedValue(page([command({ created_at: at(20) })]) as never)
    vi.mocked(svc.listMaintenance).mockResolvedValue([maint] as never)
  })

  it('une eventos, órdenes, ciclos y mantenimientos y rotula el origen simulado', async () => {
    renderPage(<TimelinePage />)
    await screen.findAllByTestId('tl-item')
    const sources = new Set(screen.getAllByTestId('tl-item').map((n) => n.getAttribute('data-source')))
    expect(sources).toEqual(new Set(['evento', 'orden', 'ciclo', 'mantenimiento']))
    expect(screen.getByTestId('tl-sim-note')).toHaveTextContent('SIMULADOS')
    expect(within(screen.getByTestId('tl-legend')).getByText('Inferido')).toBeInTheDocument()
  })

  it('«¿Por qué?» muestra la explicación con la base de cada frase', async () => {
    renderPage(<TimelinePage />)
    await screen.findAllByTestId('tl-item')
    const emergency = screen.getAllByTestId('tl-item').find((n) => n.textContent?.includes('Emergencia de tanque'))!
    fireEvent.click(within(emergency).getByRole('button'))
    const why = within(emergency).getByTestId('tl-why')
    expect(why).toHaveTextContent('¿Por qué ocurrió esto?')
    expect(why.querySelector('[data-basis="reportado"]')).not.toBeNull()
    expect(why.querySelector('[data-basis="regla"]')).not.toBeNull()
    fireEvent.click(within(emergency).getByRole('button'))
    expect(within(emergency).queryByTestId('tl-why')).toBeNull()
  })

  it('las fuentes se pueden ocultar', async () => {
    renderPage(<TimelinePage />)
    await screen.findAllByTestId('tl-item')
    fireEvent.click(screen.getByTestId('tl-src-mantenimiento'))
    fireEvent.click(screen.getByTestId('tl-src-ciclo'))
    const sources = new Set(screen.getAllByTestId('tl-item').map((n) => n.getAttribute('data-source')))
    expect(sources).toEqual(new Set(['evento', 'orden']))
  })

  it('un dispositivo físico no recibe entradas simuladas', async () => {
    vi.mocked(svc.listDevices).mockResolvedValue([device({ simulated: false, adapter: 'http', name: 'Nodo real' })])
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ simulated: false, adapter: 'http' }), telemetry: telemetry({ simulated: false }) })
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows(false)) as never)
    renderPage(<TimelinePage />)
    await screen.findAllByTestId('tl-item')
    // los eventos, órdenes y mantenimientos simulados quedan fuera: sólo el ciclo de la telemetría física
    expect(screen.getAllByTestId('tl-item').map((n) => n.getAttribute('data-source'))).toEqual(['ciclo'])
    expect(screen.queryByTestId('tl-sim-note')).toBeNull()
  })

  it('un error al cargar eventos se informa con reintento', async () => {
    vi.mocked(svc.listEvents).mockRejectedValue(new Error('sin conexión'))
    renderPage(<TimelinePage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('sin conexión')
  })
})
