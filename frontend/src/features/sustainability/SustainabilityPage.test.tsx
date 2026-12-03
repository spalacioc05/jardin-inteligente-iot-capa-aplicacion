import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { renderPage } from '@/test/utils'
import type { EventType, GardenEvent } from '@/types/api'
import SustainabilityPage from './SustainabilityPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

let n = 0
const ev = (type: EventType, at: number, details: Record<string, unknown> = {}): GardenEvent => ({
  id: `e${++n}`, categoria: 'ACTUADOR', event_uid: null, device_id: 'SIM_Jardin_Nodo1', type, severity: 'info', message: '', details,
  occurred_at: new Date(at).toISOString(), received_at: new Date(at).toISOString(), simulated: true, source: 'simulator',
})

describe('SustainabilityPage', () => {
  beforeEach(() => {
    resetFakeService()
    n = 0
    const now = Date.now()
    // 3 ciclos de 30 s y 1 arranque sin parada → 90 s de bomba = 6,00 L nominales
    const items = [1, 2, 3].flatMap((i) => [ev('PUMP_START', now - i * 86_400_000), ev('PUMP_STOP', now - i * 86_400_000 + 30_000, { duration_s: 30 })])
    items.push(ev('PUMP_START', now - 4 * 3600_000))
    vi.mocked(svc.listEvents).mockResolvedValue({ items, total: items.length, page: 1, page_size: 200 } as never)
    vi.mocked(svc.getSeries).mockImplementation((async (_id: string, variable: string, q: { from: string; to: string }) => ({
      device_id: 'SIM_Jardin_Nodo1', variable, unit: '%', from: q.from, to: q.to, bucket_s: 300, empty: false,
      points: Array.from({ length: 100 }, (_, i) => ({ t: new Date(Date.parse(q.from) + i * 300_000).toISOString(), avg: 50, min: 50, max: 50, count: 60 })),
    })) as never)
  })

  it('muestra litros NOMINALES (estimación), cobertura y limitaciones; no afirma ahorro', async () => {
    renderPage(<SustainabilityPage />)
    expect(await screen.findByTestId('sustain-total')).toHaveTextContent('≈ 6,00 L')
    expect(screen.getByTestId('sustain-kpis')).toHaveTextContent('estimación, no medición')
    const cov = screen.getByTestId('sustain-coverage')
    expect(cov).toHaveAttribute('data-level')
    expect(cov).toHaveTextContent('Ciclos sin parada / sin duración')
    expect(cov).toHaveTextContent('1 / 0')
    const lim = screen.getByTestId('sustain-limits')
    expect(lim).toHaveTextContent(/NOMINAL de 240 L\/h/)
    expect(lim).toHaveTextContent(/SIMULADOS/)
    expect(lim).toHaveTextContent(/No se afirma ahorro/)
    expect(screen.getByTestId('weekly-table')).toBeInTheDocument()
    expect(screen.getByTestId('sustain-origin')).toHaveTextContent(/SIMULADOS/)
  })

  it('sin eventos el total es 0 L y la cobertura de ciclos queda sin definir', async () => {
    vi.mocked(svc.listEvents).mockResolvedValue({ items: [], total: 0, page: 1, page_size: 200 } as never)
    renderPage(<SustainabilityPage />)
    expect(await screen.findByTestId('sustain-total')).toHaveTextContent('≈ 0,00 L')
    expect(screen.getByTestId('sustain-coverage')).toHaveTextContent('Sin ciclos')
  })
})
