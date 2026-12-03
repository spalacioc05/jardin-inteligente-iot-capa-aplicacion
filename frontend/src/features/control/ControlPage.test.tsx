import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { command, status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import ControlPage from './ControlPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

const dry = (over = {}) => telemetry({ humedad_suelo: 20, modo_bomba: 'MANUAL', ...over })

describe('ControlPage', () => {
  beforeEach(() => resetFakeService())

  it('emergencia: banner visible y el riego no puede iniciarse', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry({ distancia_tanque_cm: 7, indicador: 'ROJO', emergencia: true })))
    renderPage(<ControlPage />)
    expect(await screen.findByTestId('emergency-banner')).toBeInTheDocument()
    expect(screen.getByTestId('pump-start')).toBeDisabled()
    expect(screen.getByTestId('lockouts')).toHaveTextContent(/Emergencia del tanque/i)
  })

  it('sin bloqueos el botón se habilita y la orden viaja con UUID y duración', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry()))
    vi.mocked(svc.sendCommand).mockResolvedValue(command({ state: 'ENVIADO' }))
    vi.mocked(svc.getCommand).mockResolvedValue(command({ state: 'ENVIADO' }))
    renderPage(<ControlPage />)
    const start = await screen.findByTestId('pump-start')
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.click(start)
    await waitFor(() => expect(svc.sendCommand).toHaveBeenCalled())
    const req = vi.mocked(svc.sendCommand).mock.calls[0]![1]
    expect(req).toMatchObject({ comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: 10 })
    expect(req.command_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(await screen.findByTestId('command-status')).toHaveTextContent(/Enviado · esperando confirmación/)
  })

  it('valida la duración: máximo 30 s (límite crítico) y no envía', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry()))
    renderPage(<ControlPage />)
    const input = await screen.findByLabelText(/Duración del riego/)
    await userEvent.clear(input)
    await userEvent.type(input, '31')
    await userEvent.click(screen.getByTestId('pump-start'))
    expect(await screen.findByText(/Máximo 30 s/)).toBeInTheDocument()
    expect(svc.sendCommand).not.toHaveBeenCalled()
    await userEvent.clear(input)
    await userEvent.type(input, '0')
    await userEvent.click(screen.getByTestId('pump-start'))
    expect(await screen.findByText(/Mínimo 1 s/)).toBeInTheDocument()
  })

  it('desconectado: todos los controles deshabilitados', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({ connection: 'OFFLINE' }, dry()))
    renderPage(<ControlPage />)
    expect(await screen.findByTestId('pump-start')).toBeDisabled()
    expect(screen.getByText(/dispositivo está desconectado/i)).toBeInTheDocument()
  })

  it('orden rechazada por el backend muestra los motivos y no se da por ejecutada', async () => {
    const { ApiError } = await import('@/services/http')
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry()))
    vi.mocked(svc.sendCommand).mockRejectedValue(new ApiError(409, 'COMMAND_BLOCKED', 'bloqueada', { reasons: ['REPOSO_OBLIGATORIO'], command: command({ state: 'RECHAZADO' }) }))
    renderPage(<ControlPage />)
    const start = await screen.findByTestId('pump-start')
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.click(start)
    expect(await screen.findByTestId('blocked-notice')).toHaveTextContent(/no se envió/i)
  })
})
