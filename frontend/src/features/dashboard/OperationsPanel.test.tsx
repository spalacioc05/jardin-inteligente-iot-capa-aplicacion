import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import type { Telemetry } from '@/types/api'
import { OperationsPanel } from './OperationsPanel'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

/** 30 mensajes cada 5 s terminando hace 2 s, con un riego entre los mensajes 8 y 14. */
function irrigationRows(): Telemetry[] {
  const end = Date.now() - 2000
  return Array.from({ length: 30 }, (_, i) => {
    const t = new Date(end - (29 - i) * 5000).toISOString()
    const pumping = i >= 8 && i <= 14
    const soil = i < 8 ? 38 : i <= 14 ? 38 + (i - 7) * 3.5 : 60
    return telemetry({ sesion_arranque: 'b1', secuencia: i + 1, reference_at: t, recorded_at: t, received_at: t, bomba: pumping, humedad_suelo: soil, modo_bomba: 'AUTO' })
  })
}
const page = (items: Telemetry[]) => ({ items, total: items.length, page: 1, page_size: 500 })

function Where() { return <p data-testid="where">{useLocation().pathname}</p> }

describe('OperationsPanel', () => {
  beforeEach(() => resetFakeService())

  it('muestra el último ciclo de riego observado con su volumen nominal y el gemelo compacto', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(irrigationRows()) as never)
    renderPage(<OperationsPanel />)
    const cycle = await screen.findByTestId('ops-last-cycle')
    await waitFor(() => expect(cycle).toHaveTextContent(/L nominales/))
    expect(cycle).toHaveTextContent(/humedad \+/)
    expect(screen.getByTestId('twin-svg')).toBeInTheDocument()
    expect(screen.getByTestId('ops-prediction')).toHaveAttribute('data-status')
  })

  it('una emergencia del tanque aparece como la recomendación principal con su regla', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ connection: 'ONLINE', stale: false }), telemetry: telemetry({ distancia_tanque_cm: 7.5, indicador: 'ROJO', buzzer: true }) })
    renderPage(<OperationsPanel />)
    const recs = await screen.findByTestId('ops-recs')
    expect(within(recs).getByTestId('ops-rec-R-TANQUE-02')).toHaveTextContent('Crítica')
    expect(within(recs).getByTestId('ops-rec-R-TANQUE-02')).toHaveTextContent('R-TANQUE-02')
  })

  it('sin ciclos ni reglas activas lo dice sin inventar nada', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page([]) as never)
    renderPage(<OperationsPanel />)
    expect(await screen.findByTestId('ops-no-recs')).toBeInTheDocument()
    expect(screen.getByTestId('ops-last-cycle')).toHaveTextContent('Sin ciclos de riego')
  })

  it('al elegir una pieza del gemelo compacto navega al gemelo completo', async () => {
    renderPage(<><OperationsPanel /><Where /></>)
    expect(await screen.findByTestId('where')).toHaveTextContent('/')
    fireEvent.click(await screen.findByTestId('twin-bomba'))
    expect(screen.getByTestId('where')).toHaveTextContent('/gemelo')
  })
})
