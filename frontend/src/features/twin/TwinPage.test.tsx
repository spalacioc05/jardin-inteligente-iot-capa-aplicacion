import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { event, status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import TwinPage from './TwinPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('TwinPage', () => {
  beforeEach(() => { resetFakeService(); localStorage.clear() })

  it('muestra la escena, selecciona componentes con teclado y enseña su ficha', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ connection: 'ONLINE', stale: false }), telemetry: telemetry({ humedad_suelo: 41.5, bomba: true, indicador: 'VERDE' }) })
    renderPage(<TwinPage />)
    const soil = await screen.findByTestId('twin-sustrato')
    expect(soil).toHaveAttribute('role', 'button')
    fireEvent.keyDown(screen.getByTestId('twin-ldr'), { key: 'Enter' })
    expect(within(screen.getByTestId('twin-info')).getByText(/Luz relativa/)).toBeInTheDocument()
    fireEvent.click(soil)
    expect(within(screen.getByTestId('twin-info')).getByText('41,5 %')).toBeInTheDocument()
    expect(within(screen.getByTestId('twin-info')).getByText('Sin asignar')).toBeInTheDocument()
    expect(screen.getByTestId('twin-svg')).toHaveAttribute('data-live', 'true')
    expect(screen.getByTestId('twin-led-VERDE')).toHaveAttribute('data-lit', 'true')
    expect(screen.getByTestId('twin-led-ROJO')).toHaveAttribute('data-lit', 'false')
  })

  it('desconectado: avisa que los estados son desconocidos y no ilumina ningún LED', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ connection: 'OFFLINE', stale: true }), telemetry: telemetry({ bomba: true, indicador: 'ROJO', buzzer: true }) })
    renderPage(<TwinPage />)
    expect(await screen.findByTestId('twin-unknown')).toHaveTextContent('desconocidos')
    await waitFor(() => expect(screen.getByTestId('twin-svg')).toHaveAttribute('data-live', 'false'))
    expect(screen.getByTestId('twin-bomba')).toHaveAttribute('data-state', 'desconocido')
    expect(screen.getByTestId('twin-led-ROJO')).toHaveAttribute('data-lit', 'false')
  })

  it('un dispositivo simulado lo declara en la escena', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ simulated: true, connection: 'ONLINE', stale: false }), telemetry: telemetry() })
    renderPage(<TwinPage />)
    expect(await screen.findByText(/dispositivo SIMULADO: no representa el hardware real/)).toBeInTheDocument()
    expect((await screen.findAllByTestId('origin-badge'))[0]).toHaveTextContent('SIMULADO')
  })

  it('por defecto pide el 3D; sin WebGL (jsdom) muestra el aviso y el esquema 2D, y el selector recuerda la elección', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ connection: 'ONLINE', stale: false }), telemetry: telemetry() })
    renderPage(<TwinPage />)
    expect(await screen.findByTestId('twin3d-fallback')).toHaveTextContent(/WebGL/)
    expect(screen.getByTestId('twin-svg')).toBeInTheDocument()
    expect(screen.getByTestId('twin-viewport')).toHaveAttribute('data-mode', '3d')
    fireEvent.click(screen.getByRole('radio', { name: 'Esquema 2D' }))
    expect(screen.getByTestId('twin-viewport')).toHaveAttribute('data-mode', '2d')
    expect(screen.queryByTestId('twin3d-fallback')).toBeNull()
    expect(localStorage.getItem('jardin.twin.view')).toBe('2d')
  })

  it('la lista accesible incluye las piezas nuevas y la ficha de una pasiva no inventa telemetría', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ connection: 'ONLINE', stale: false }), telemetry: telemetry() })
    renderPage(<TwinPage />)
    const list = await screen.findByTestId('twin-list')
    expect(within(list).getAllByRole('button')).toHaveLength(17)
    fireEvent.click(within(list).getByRole('button', { name: 'Módulo de relés' }))
    const info = screen.getByTestId('twin-info')
    expect(info).toHaveAttribute('data-component', 'rele')
    expect(within(info).getAllByText('Sin telemetría propia').length).toBeGreaterThanOrEqual(1)
    expect(within(info).getByText('No aplica (sin telemetría propia)')).toBeInTheDocument()
  })

  it('la ficha muestra umbral vigente, eventos relacionados y «Sin dato» donde no hay información', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ connection: 'ONLINE', stale: false }), telemetry: telemetry({ bomba: true }) })
    vi.mocked(svc.listEvents).mockResolvedValue({ items: [
      event({ id: 'a', type: 'PUMP_START', severity: 'info', message: 'Bomba activada.', occurred_at: '2026-12-02T10:00:00Z' }),
      event({ id: 'b', type: 'TANK_EMERGENCY', severity: 'critical', message: 'Emergencia del tanque: distancia 8,0 cm.' }),
    ], total: 2, page: 1, page_size: 40 })
    renderPage(<TwinPage />)
    fireEvent.click(await screen.findByTestId('twin-bomba'))
    const info = screen.getByTestId('twin-info')
    expect(await within(info).findByText(/Bomba activada\./)).toBeInTheDocument()
    expect(within(info).queryByText(/Emergencia del tanque/)).toBeNull() // no está relacionada con la bomba
    expect(await within(info).findByText('50 %')).toBeInTheDocument() // umbral de humedad vigente
    expect(within(info).getByText('Sin asignar')).toBeInTheDocument()
    // un componente sin eventos ni histórico lo dice
    fireEvent.click(screen.getByTestId('twin-ldr'))
    expect(await within(screen.getByTestId('twin-info')).findByText(/Sin dato: ningún evento reciente relacionado/)).toBeInTheDocument()
    expect(await within(screen.getByTestId('twin-info')).findByText(/Sin dato: no hay muestras/)).toBeInTheDocument()
  })
})
