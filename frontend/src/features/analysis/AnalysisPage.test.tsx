import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { renderPage } from '@/test/utils'
import AnalysisPage from './AnalysisPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

/** 48 intervalos horarios: la temperatura sube y la humedad del suelo baja linealmente (correlación −1). */
function series(variable: string, from: string) {
  const t0 = Date.parse(from)
  const points = Array.from({ length: 48 }, (_, i) => {
    const v = variable === 'temperatura_ambiente' ? 20 + i / 4 : variable === 'humedad_suelo' ? 80 - i : 50
    return { t: new Date(t0 + i * 3600_000).toISOString(), avg: v, min: v - 1, max: v + 1, count: 60 }
  })
  return { device_id: 'SIM_Jardin_Nodo1', variable, unit: '%', from, to: from, bucket_s: 3600, points, empty: false }
}

describe('AnalysisPage', () => {
  beforeEach(() => {
    resetFakeService()
    vi.mocked(svc.getSeries).mockImplementation((async (_id: string, variable: string, q: { from: string }) => series(variable, q.from)) as never)
  })

  it('consulta cada variable con intervalo explícito y acotado (nunca filas crudas)', async () => {
    renderPage(<AnalysisPage />)
    await screen.findAllByTestId('heat-cell')
    const calls = vi.mocked(svc.getSeries).mock.calls
    expect(calls.length).toBeGreaterThanOrEqual(5)
    for (const [, , q] of calls) {
      const bucket = (q as { bucketS?: number }).bucketS!
      expect(bucket).toBeGreaterThanOrEqual(10)
      const span = (Date.parse(q.to!) - Date.parse(q.from!)) / 1000
      expect(span / bucket).toBeLessThanOrEqual(5000)
    }
    expect(vi.mocked(svc.getTelemetryPage)).not.toHaveBeenCalled()
    expect(screen.getByTestId('analysis-origin')).toHaveTextContent(/SIMULADOS/)
  })

  it('mapa de calor: tabla accesible con celdas coloreadas y celdas vacías rotuladas', async () => {
    renderPage(<AnalysisPage />)
    const cells = await screen.findAllByTestId('heat-cell')
    expect(cells.length).toBeGreaterThan(0)
    expect(screen.getByRole('table', { name: /Humedad del suelo/ })).toBeInTheDocument()
    expect(screen.getByText(/rayadas no tienen datos \(no son cero\)/)).toBeInTheDocument()
  })

  it('la matriz de correlación calcula −1 y abre la dispersión de ese par', async () => {
    renderPage(<AnalysisPage />)
    await screen.findAllByTestId('heat-cell')
    fireEvent.click(screen.getByRole('radio', { name: 'Correlación' }))
    const cell = await screen.findByTestId('corr-temperatura_ambiente-humedad_suelo')
    expect(Number(cell.getAttribute('data-r'))).toBeCloseTo(-1, 2)
    // la humedad ambiente es constante: no calculable, jamás un número inventado
    expect(screen.getByTestId('corr-humedad_ambiente-humedad_suelo').getAttribute('data-r')).toBe('')
    fireEvent.click(cell)
    expect(await screen.findByTestId('scatter-stats')).toHaveTextContent(/muy fuerte negativa/)
    expect(screen.getByTestId('scatter-stats')).toHaveTextContent('48')
  })

  it('compara con el período anterior y declara cuando falta uno', async () => {
    renderPage(<AnalysisPage />)
    await screen.findAllByTestId('heat-cell')
    fireEvent.click(screen.getByRole('radio', { name: 'Comparar períodos' }))
    expect(await screen.findByTestId('compare-table')).toHaveTextContent('Promedio')
    // período B vacío
    vi.mocked(svc.getSeries).mockImplementation((async (_id: string, variable: string, q: { from: string; to: string }) => {
      const s = series(variable, q.from)
      return Date.parse(q.to) < Date.now() - 8 * 86_400_000 ? { ...s, points: [], empty: true } : s
    }) as never)
    fireEvent.click(screen.getByRole('radio', { name: '30 días' }))
    await waitFor(() => expect(screen.getByText('No hay datos en uno de los períodos')).toBeInTheDocument())
  })

  it('cobertura: fracción por variable y hueco más largo', async () => {
    renderPage(<AnalysisPage />)
    await screen.findAllByTestId('heat-cell')
    fireEvent.click(screen.getByRole('radio', { name: 'Cobertura' }))
    const cov = await screen.findByTestId('cov-humedad_suelo')
    expect(cov.textContent).toMatch(/\d+,\d %/)
    expect(screen.getByTestId('coverage-table')).toBeInTheDocument()
  })

  it('sin mediciones muestra un estado vacío (sin gráficas inventadas)', async () => {
    vi.mocked(svc.getSeries).mockImplementation((async (_id: string, variable: string, q: { from: string }) => ({ ...series(variable, q.from), points: [], empty: true })) as never)
    renderPage(<AnalysisPage />)
    expect(await screen.findByText('Sin información en este período')).toBeInTheDocument()
    expect(screen.queryByTestId('heatmap')).toBeNull()
  })
})
