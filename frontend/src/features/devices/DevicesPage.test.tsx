import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { renderPage } from '@/test/utils'
import DevicesPage from './DevicesPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('DevicesPage · calidad de datos', () => {
  beforeEach(() => resetFakeService())

  it('sin incidencias muestra estado vacío', async () => {
    renderPage(<DevicesPage />)
    const panel = await screen.findByTestId('quality-panel')
    expect(await within(panel).findByText(/Sin incidencias de calidad/)).toBeInTheDocument()
    expect(panel).toHaveTextContent('nunca se muestra como 0')
  })

  it('muestra conteos por tipo y las últimas incidencias con el valor descartado', async () => {
    vi.mocked(svc.getQualitySummary).mockResolvedValue({ por_tipo: { FUERA_DE_RANGO: 3, DUPLICADO: 1 }, total: 4 })
    vi.mocked(svc.getQualityErrors).mockResolvedValue({
      items: [{ id: '9', tipo: 'FUERA_DE_RANGO', sensor: 'distancia', detalle: 'distancia fuera de 2–400 cm', valor_original: 9999, detected_at: '2026-12-02T10:00:00Z' }],
      total: 1, page: 1, page_size: 10,
    })
    renderPage(<DevicesPage />)
    const summary = await screen.findByTestId('quality-summary')
    expect(summary).toHaveTextContent('Fuera de rango: 3')
    expect(summary).toHaveTextContent('Duplicado: 1')
    expect(await screen.findByTestId('quality-errors')).toHaveTextContent('valor descartado: 9.999')
  })

  it('oculta el panel cuando la fuente no soporta calidad', async () => {
    svc.capabilities.quality = false
    try {
      renderPage(<DevicesPage />)
      await screen.findByTestId('sensor-table')
      expect(screen.queryByTestId('quality-panel')).not.toBeInTheDocument()
    } finally { svc.capabilities.quality = true }
  })

  it('no inventa el cableado: sin GPIO declarado muestra «Sin asignar»', async () => {
    renderPage(<DevicesPage />)
    const table = await screen.findByTestId('sensor-table')
    expect(within(table).getAllByText('Sin asignar')).toHaveLength(5)
    expect(table).not.toHaveTextContent(/GPIO 3[45]|TRIG|ECHO/)
  })

  it('muestra el GPIO sólo cuando el inventario lo declara', async () => {
    vi.mocked(svc.getInventory).mockResolvedValue([
      { clase: 'sensor', componente: 'suelo', tipo: 'suelo', unidad: 'PORCENTAJE', simbolo: '%', modelo: null, activo: true, gpio: 34, modo_gpio: 'ENTRADA_ANALOGICA', funcion: null },
    ])
    renderPage(<DevicesPage />)
    const table = await screen.findByTestId('sensor-table')
    expect(await within(table).findByText('GPIO 34')).toBeInTheDocument()
    expect(within(table).getAllByText('Sin asignar')).toHaveLength(4)
  })
})
