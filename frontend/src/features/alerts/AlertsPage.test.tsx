import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { event } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import AlertsPage from './AlertsPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('AlertsPage', () => {
  beforeEach(() => resetFakeService())

  it('filtra por categoría y la envía al servicio', async () => {
    vi.mocked(svc.listEvents).mockResolvedValue({ items: [event()], total: 1, page: 1, page_size: 20 })
    renderPage(<AlertsPage />)
    expect(await screen.findByTestId('event-list')).toHaveTextContent('Emergencia del tanque')
    await userEvent.selectOptions(screen.getByLabelText('Categoría'), 'ACTUADOR')
    await waitFor(() => expect(vi.mocked(svc.listEvents).mock.calls.some(([f]) => f.categoria === 'ACTUADOR')).toBe(true))
  })

  it('estado vacío con filtros sin resultados', async () => {
    renderPage(<AlertsPage />)
    expect(await screen.findByText(/No hay eventos con estos filtros/)).toBeInTheDocument()
  })
})
