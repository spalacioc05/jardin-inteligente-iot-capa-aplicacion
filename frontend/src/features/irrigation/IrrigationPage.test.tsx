import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { renderPage } from '@/test/utils'
import type { EventType, GardenEvent } from '@/types/api'
import IrrigationPage from './IrrigationPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

let n = 0
const ev = (type: EventType, at: number, details: Record<string, unknown> = {}): GardenEvent => ({
  id: `e${++n}`, categoria: 'ACTUADOR', event_uid: null, device_id: 'SIM_Jardin_Nodo1', type, severity: 'info', message: '', details,
  occurred_at: new Date(at).toISOString(), received_at: new Date(at).toISOString(), simulated: true, source: 'simulator',
})
const HOUR = 3600_000

describe('IrrigationPage', () => {
  beforeEach(() => {
    resetFakeService()
    n = 0
    const now = Date.now()
    const mine = [10, 20].flatMap((d, i) => [ev('PUMP_START', now - (30 + i * 5) * HOUR), ev('PUMP_STOP', now - (30 + i * 5) * HOUR + d * 1000, { duration_s: d })])
    vi.mocked(svc.listEvents).mockImplementation((async (f: { from?: string }) => {
      const items = Date.parse(f.from ?? '0') > now - 8 * 24 * HOUR ? mine : []
      return { items, total: items.length, page: 1, page_size: 200 }
    }) as never)
    vi.mocked(svc.getSeries).mockImplementation((async (_id: string, variable: string, q: { from: string; to: string }) => ({
      device_id: 'SIM_Jardin_Nodo1', variable, unit: '%', from: q.from, to: q.to, bucket_s: 300, empty: false,
      points: Array.from({ length: 400 }, (_, i) => ({ t: new Date(Date.parse(q.from) + i * 300_000).toISOString(), avg: 40 + (i % 7), min: 40, max: 47, count: 60 })),
    })) as never)
  })

  it('pide sólo eventos de bomba, paginados y acotados, y resume los ciclos con agua nominal', async () => {
    renderPage(<IrrigationPage />)
    const kpis = await screen.findByTestId('irrigation-kpis')
    expect(kpis).toHaveTextContent('Ciclos con duración')
    expect(kpis).toHaveTextContent('2')
    expect(kpis).toHaveTextContent('≈ 2,00 L') // 30 s × 240 L/h / 3600 = 2 L nominales
    const call = vi.mocked(svc.listEvents).mock.calls[0]![0] as { types: string[]; pageSize: number; deviceId: string }
    expect(call.types).toEqual(['PUMP_START', 'PUMP_STOP'])
    expect(call.pageSize).toBe(200)
    expect(screen.getByTestId('irrigation-origin')).toHaveTextContent(/SIMULADOS/)
  })

  it('muestra distribución, comparación con el período anterior y variación de humedad con su resolución', async () => {
    renderPage(<IrrigationPage />)
    await screen.findByTestId('irrigation-kpis')
    expect(screen.getByTestId('duration-stats')).toHaveTextContent('Mediana')
    await waitFor(() => expect(screen.getByTestId('cycle-compare')).toBeInTheDocument())
    expect(screen.getByText(/Variación de la humedad del suelo por ciclo/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('cycle-table')).toBeInTheDocument())
    expect(screen.getByText(/Resolución:/)).toBeInTheDocument()
    expect(screen.getByText(/no es medida|no medida|nominal \(240 L\/h\)/)).toBeInTheDocument()
  })

  it('sin ciclos declara el estado vacío', async () => {
    vi.mocked(svc.listEvents).mockResolvedValue({ items: [], total: 0, page: 1, page_size: 200 } as never)
    renderPage(<IrrigationPage />)
    expect(await screen.findByText('Sin ciclos de riego con duración en este período')).toBeInTheDocument()
  })
})
