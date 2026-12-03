import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import type { Telemetry } from '@/types/api'
import DiagnosticsPage from './DiagnosticsPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

/** n mensajes cada 5 s terminando hace 2 s. */
function rows(n: number, over: (i: number) => Partial<Telemetry> = () => ({}), skip: (i: number) => boolean = () => false): Telemetry[] {
  const end = Date.now() - 2000
  const out: Telemetry[] = []
  for (let i = 0; i < n; i++) {
    if (skip(i)) continue
    const t = new Date(end - (n - 1 - i) * 5000).toISOString()
    out.push(telemetry({ sesion_arranque: 'boot_x', secuencia: i + 1, reference_at: t, recorded_at: t, received_at: t, humedad_suelo: 60 + Math.sin(i) * 2, distancia_tanque_cm: 3 + (i % 3) * 0.05, iluminacion_pct: 40 + Math.cos(i), temperatura_ambiente: 24 + (i % 2), humedad_ambiente: 60 + (i % 3), ...over(i) }))
  }
  return out
}
const page = (items: Telemetry[]) => ({ items, total: items.length, page: 1, page_size: 500 })

describe('DiagnosticsPage', () => {
  beforeEach(() => resetFakeService())

  it('datos sanos: veredicto sin hallazgos y todos los sensores en buen estado', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows(80)) as never)
    renderPage(<DiagnosticsPage />)
    const verdict = await screen.findByTestId('diag-verdict')
    await waitFor(() => expect(verdict).toHaveAttribute('data-verdict', 'ok'))
    expect(screen.getByTestId('kpi-completeness')).toHaveTextContent('100 %')
    for (const key of ['suelo', 'distancia', 'luz', 'temperatura', 'humedad_aire']) expect(screen.getByTestId(`sensor-${key}`)).toHaveAttribute('data-verdict', 'ok')
    expect(screen.getByTestId('diag-no-gaps')).toBeInTheDocument()
    expect(screen.getByTestId('diag-coverage')).toHaveTextContent('80 mensajes')
  })

  it('un sensor sin lecturas válidas y un hueco aparecen como hallazgos con su explicación', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows(100, () => ({ distancia_tanque_cm: null, calidad: { suelo: 'OK', distancia: 'SIN_DATO', luz: 'OK', temperatura: 'OK', humedad_aire: 'OK' } }), (i) => i >= 40 && i < 60)) as never)
    renderPage(<DiagnosticsPage />)
    const findings = await screen.findByTestId('diag-findings')
    expect(screen.getByTestId('diag-verdict')).toHaveAttribute('data-verdict', 'fallo')
    expect(within(findings).getByTestId('finding-D-HUECO-01')).toBeInTheDocument()
    expect(within(findings).getByTestId('finding-D-SEC-01')).toBeInTheDocument()
    expect(screen.getByTestId('sensor-distancia')).toHaveAttribute('data-verdict', 'fallo')
    expect(screen.getByTestId('sensor-distancia')).toHaveTextContent('Ninguna lectura válida')
    expect(screen.getByTestId('sensor-suelo')).toHaveAttribute('data-verdict', 'ok')
    expect(screen.getByTestId('diag-gaps')).toBeInTheDocument()
  })

  it('sin mensajes: dice «sin datos» y no afirma nada sobre los sensores', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page([]) as never)
    renderPage(<DiagnosticsPage />)
    await waitFor(() => expect(screen.getByTestId('diag-verdict')).toHaveAttribute('data-verdict', 'sin_datos'))
    expect(screen.getByTestId('finding-D-DATOS-00')).toHaveTextContent('No se afirma nada sobre el estado de los sensores')
    for (const key of ['suelo', 'distancia', 'luz', 'temperatura', 'humedad_aire']) expect(screen.getByTestId(`sensor-${key}`)).toHaveAttribute('data-verdict', 'sin_datos')
  })

  it('sólo diagnostica el origen del dispositivo seleccionado (jamás mezcla real y simulado)', async () => {
    const mixed = [...rows(30), ...rows(30, () => ({ simulated: false })).map((r, i) => ({ ...r, sesion_arranque: 'real', secuencia: i + 1 }))]
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(mixed) as never)
    renderPage(<DiagnosticsPage />)
    await screen.findByTestId('diag-verdict')
    expect(screen.getByTestId('diag-coverage')).toHaveTextContent('30 mensajes') // el dispositivo de prueba es simulado
  })

  it('muestra errores de calidad registrados y el estado de sincronización', async () => {
    vi.mocked(svc.getTelemetryPage).mockResolvedValue(page(rows(20)) as never)
    vi.mocked(svc.getQualitySummary).mockResolvedValue({ por_tipo: { FUERA_DE_RANGO: 3, DUPLICADO: 1 }, total: 4 } as never)
    vi.mocked(svc.getSystem).mockResolvedValue({ adapters: [], real_adapter_options: {}, ws_clients: 0, retention_days: 30, persist_interval_s: 10, cloud_sync: { enabled: true, online: false, pending: 7, dead: 1, last_error: 'timeout', last_success_at: null } } as never)
    renderPage(<DiagnosticsPage />)
    expect(await screen.findByText('FUERA_DE_RANGO')).toBeInTheDocument()
    const sync = await screen.findByTestId('diag-sync')
    await waitFor(() => expect(sync).toHaveTextContent('Sin conexión'))
    expect(sync).toHaveTextContent('Pendientes: 7')
    expect(sync).toHaveTextContent('timeout')
  })

  it('ya no recorta a 500 filas: pagina la ventana completa y permite ampliarla', async () => {
    const all = rows(2600)
    vi.mocked(svc.getTelemetryPage).mockImplementation((async (_id: string, q: { page: number; pageSize: number }) => ({
      items: all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: all.length, page: q.page, page_size: q.pageSize,
    })) as never)
    renderPage(<DiagnosticsPage />)
    await waitFor(() => expect(screen.getByTestId('diag-coverage')).toHaveTextContent('2600 mensajes'))
    const calls = vi.mocked(svc.getTelemetryPage).mock.calls.map((c) => c[1] as { page: number; pageSize: number; from?: string })
    expect(calls.every((c) => c.pageSize === 1000)).toBe(true)
    expect(calls.map((c) => c.page).sort()).toEqual([1, 2, 3])
    expect(screen.getByTestId('diag-coverage')).toHaveTextContent('últimas 2 h')
    expect(screen.queryByTestId('window-truncated')).toBeNull()
    vi.mocked(svc.getTelemetryPage).mockClear()
    fireEvent.click(screen.getByRole('radio', { name: '24 h' }))
    await waitFor(() => expect(screen.getByTestId('diag-coverage')).toHaveTextContent('últimas 24 h'))
    const from = Date.parse((vi.mocked(svc.getTelemetryPage).mock.calls[0]![1] as { from: string }).from)
    expect(Date.now() - from).toBeGreaterThan(23.9 * 3600_000)
  })
})
