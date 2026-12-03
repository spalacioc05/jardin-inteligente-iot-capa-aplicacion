import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import TwinPage from './TwinPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('TwinPage', () => {
  beforeEach(() => resetFakeService())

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
})
