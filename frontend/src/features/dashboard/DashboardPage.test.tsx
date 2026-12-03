import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { device, event, status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import { DashboardPage } from './DashboardPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('DashboardPage', () => {
  beforeEach(() => resetFakeService())

  it('muestra los valores medidos y el estado general', async () => {
    renderPage(<DashboardPage />)
    const soil = await screen.findByTestId('metric-humedad_suelo')
    expect(within(soil).getByText('62,5')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('garden-health')).toHaveAttribute('data-level', 'healthy'))
  })

  it('lecturas inválidas se muestran como N/D, nunca como 0', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, telemetry({ distancia_tanque_cm: null, humedad_suelo: null, calidad: { suelo: 'INVALIDA', distancia: 'INVALIDA' } })))
    renderPage(<DashboardPage />)
    const soil = await screen.findByTestId('metric-humedad_suelo')
    expect(within(soil).getByText('N/D')).toBeInTheDocument()
    expect(within(soil).queryByText('0')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('garden-health')).toHaveAttribute('data-level', 'emergency'))
  })

  it('dispositivo desconectado', async () => {
    vi.mocked(svc.listDevices).mockResolvedValue([device({ connection: 'OFFLINE' })])
    vi.mocked(svc.getStatus).mockResolvedValue(status({ connection: 'OFFLINE', connection_reason: 'sin mensajes' }))
    renderPage(<DashboardPage />)
    await waitFor(() => expect(screen.getByTestId('garden-health')).toHaveAttribute('data-level', 'offline'))
    expect(screen.getAllByTestId('connection-pill')[0]).toHaveTextContent('Desconectado')
  })

  it('identifica de forma permanente los datos simulados y los reales', async () => {
    renderPage(<DashboardPage />)
    expect((await screen.findAllByTestId('origin-badge'))[0]).toHaveTextContent('SIMULADO')
  })

  it('datos reales no llevan la etiqueta de simulación', async () => {
    vi.mocked(svc.listDevices).mockResolvedValue([device({ id: 'ESP32_Jardin_Nodo1', simulated: false, adapter: 'mqtt' })])
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ simulated: false, adapter: 'mqtt', device_id: 'ESP32_Jardin_Nodo1' }), telemetry: telemetry({ simulated: false, source: 'mqtt' }) })
    renderPage(<DashboardPage />)
    expect((await screen.findAllByTestId('origin-badge'))[0]).toHaveTextContent('Dispositivo físico')
  })

  it('lista eventos recientes', async () => {
    vi.mocked(svc.listEvents).mockResolvedValue({ items: [event()], total: 1, page: 1, page_size: 6 })
    renderPage(<DashboardPage />)
    expect(await screen.findAllByText(/Emergencia del tanque/)).not.toHaveLength(0)
  })
})
