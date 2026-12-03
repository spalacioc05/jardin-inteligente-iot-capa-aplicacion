import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { event } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import NotificationsPage from './NotificationsPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

const T0 = Date.now() - 3600_000
const at = (s: number) => new Date(T0 + s * 1000).toISOString()
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 100 })

describe('NotificationsPage', () => {
  beforeEach(() => {
    resetFakeService()
    localStorage.clear()
    vi.mocked(svc.listEvents).mockResolvedValue(page([
      event({ id: 'a', type: 'TANK_EMERGENCY', message: 'Tanque casi vacío', occurred_at: at(10) }),
      event({ id: 'b', type: 'SENSOR_FAILURE', severity: 'warning', message: 'Falla el suelo', occurred_at: at(20), details: { sensor: 'suelo' } }),
      event({ id: 'c', type: 'SENSOR_RECOVERED', severity: 'info', occurred_at: at(80), details: { sensor: 'suelo' } }),
      event({ id: 'd', type: 'COMMAND_REJECTED', severity: 'warning', message: 'Orden rechazada', occurred_at: at(30) }),
    ]) as never)
  })

  it('separa abiertas, resueltas y avisos puntuales', async () => {
    renderPage(<NotificationsPage />)
    const open = await screen.findByTestId('notif-open')
    expect(within(open).getAllByTestId('notif-item')).toHaveLength(1)
    expect(within(open).getByText('Tanque casi vacío')).toBeInTheDocument()
    const rest = within(screen.getByTestId('notif-rest')).getAllByTestId('notif-item')
    expect(rest.map((n) => n.getAttribute('data-state')).sort()).toEqual(['informativa', 'resuelta'])
    expect(screen.getByText(/duró/)).toBeInTheDocument()
  })

  it('reconocer NO resuelve: la alerta sigue abierta, marcada como reconocida, y la decisión persiste', async () => {
    const view = renderPage(<NotificationsPage />)
    fireEvent.click(await screen.findByTestId('notif-ack'))
    const item = within(screen.getByTestId('notif-open')).getByTestId('notif-item')
    expect(item).toHaveAttribute('data-state', 'abierta')
    expect(item).toHaveAttribute('data-acked', 'true')
    expect(item).toHaveTextContent('Reconocida · sigue abierta')
    expect(screen.queryByTestId('notif-ack')).toBeNull()
    expect(screen.getByTestId('notif-ack-all')).toBeDisabled()
    expect(JSON.parse(localStorage.getItem('jardin.ack.SIM_Jardin_Nodo1')!)).toEqual(['a'])
    view.unmount()
    renderPage(<NotificationsPage />) // tras recargar sigue reconocida
    await waitFor(() => expect(screen.getByTestId('notif-open').querySelector('[data-acked="true"]')).not.toBeNull())
  })

  it('el texto aclara que reconocer no es resolver', async () => {
    renderPage(<NotificationsPage />)
    expect(await screen.findByTestId('notif-explainer')).toHaveTextContent('Reconocer no es resolver')
  })

  it('sin alertas abiertas lo dice', async () => {
    vi.mocked(svc.listEvents).mockResolvedValue(page([]) as never)
    renderPage(<NotificationsPage />)
    expect(await screen.findByText('Sin alertas abiertas')).toBeInTheDocument()
  })

  it('un error se informa con reintento', async () => {
    vi.mocked(svc.listEvents).mockRejectedValue(new Error('caído'))
    renderPage(<NotificationsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('caído')
  })
})
