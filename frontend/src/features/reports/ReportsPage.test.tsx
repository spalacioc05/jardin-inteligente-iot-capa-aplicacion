import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as download from '@/lib/download'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { device, status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import type { Telemetry } from '@/types/api'
import ReportsPage from './ReportsPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

function rows(simulated = true): Telemetry[] {
  const end = Date.now() - 2000
  return Array.from({ length: 40 }, (_, i) => {
    const t = new Date(end - (39 - i) * 5000).toISOString()
    const pumping = i >= 10 && i <= 15
    return telemetry({ sesion_arranque: 'b1', secuencia: i + 1, reference_at: t, recorded_at: t, received_at: t, simulated, bomba: pumping, humedad_suelo: i < 10 ? 40 : i <= 15 ? 40 + (i - 9) * 3.5 : 62, modo_bomba: 'AUTO' })
  })
}
const page = (items: Telemetry[]) => ({ items, total: items.length, page: 1, page_size: 500 })

describe('ReportsPage', () => {
  beforeEach(() => resetFakeService())

  it('genera el informe con etiqueta SIMULADO, agua nominal y notas de limitaciones', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows()) as never)
    renderPage(<ReportsPage />)
    const doc = await screen.findByTestId('report-document')
    expect(doc).toHaveAttribute('data-origin', 'simulado')
    expect(screen.getByTestId('report-origin')).toHaveTextContent(/DATOS SIMULADOS/)
    await waitFor(() => expect(screen.getByTestId('report-water')).toHaveTextContent(/volumen nominal ≈ [\d,]+ L/))
    expect(screen.getByTestId('report-water')).toHaveTextContent('240 L/h')
    expect(within(screen.getByTestId('report-notes')).getByText(/NOMINAL/)).toBeInTheDocument()
    expect(within(doc).getByText('Universidad de Antioquia')).toBeInTheDocument()
  })

  it('un dispositivo físico produce un informe sin la etiqueta de simulación', async () => {
    vi.mocked(svc.listDevices).mockResolvedValue([device({ simulated: false, adapter: 'http', name: 'Nodo real' })])
    vi.mocked(svc.getStatus).mockResolvedValue({ ...status({ simulated: false, adapter: 'http' }), telemetry: telemetry({ simulated: false }) })
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows(false)) as never)
    renderPage(<ReportsPage />)
    const doc = await screen.findByTestId('report-document')
    expect(doc).toHaveAttribute('data-origin', 'dispositivo_fisico')
    expect(screen.getByTestId('report-origin')).not.toHaveTextContent(/SIMULADOS/)
  })

  it('las secciones se pueden quitar y desaparecen del documento', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows()) as never)
    renderPage(<ReportsPage />)
    await screen.findByTestId('report-document')
    expect(screen.getByTestId('report-diagnostics')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Calidad de los datos'))
    expect(screen.queryByTestId('report-diagnostics')).toBeNull()
    fireEvent.click(screen.getByLabelText('Riego y agua nominal'))
    expect(screen.queryByTestId('report-water')).toBeNull()
    expect(screen.getByTestId('report-csv')).toBeDisabled()
  })

  it('imprime con window.print y exporta JSON y CSV con nombres rotulados', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows()) as never)
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const dl = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
    renderPage(<ReportsPage />)
    await screen.findByTestId('report-document')
    fireEvent.click(screen.getByTestId('report-print'))
    fireEvent.click(screen.getByTestId('report-json'))
    fireEvent.click(screen.getByTestId('report-csv'))
    expect(print).toHaveBeenCalledOnce()
    expect(dl.mock.calls[0]![0]).toMatch(/^informe_SIMULADO_SIM_Jardin_Nodo1_\d{4}-\d{2}-\d{2}\.json$/)
    expect(JSON.parse(dl.mock.calls[0]![2])).toMatchObject({ origen: 'simulado', simulado: true })
    expect(dl.mock.calls[1]![0]).toMatch(/_ciclos\.csv$/)
    expect(dl.mock.calls[1]![2]).toMatch(/^origen,simulado,dispositivo,ciclo_id/)
    print.mockRestore(); dl.mockRestore()
  })

  it('sin telemetría el informe lo dice y no inventa ciclos', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page([]) as never)
    renderPage(<ReportsPage />)
    await screen.findByTestId('report-document')
    expect(screen.getByText('No se observaron ciclos de riego en la ventana.')).toBeInTheDocument()
  })
})
