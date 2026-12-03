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
    // el riego exige confirmación explícita antes de enviar nada
    expect(svc.sendCommand).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByTestId('pump-confirm'))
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
    await userEvent.click(await screen.findByTestId('pump-confirm'))
    expect(await screen.findByTestId('blocked-notice')).toHaveTextContent(/no se envió/i)
  })

  it('la confirmación del riego muestra dispositivo, duración y agua NOMINAL; cancelar no envía nada', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry()))
    renderPage(<ControlPage />)
    const start = await screen.findByTestId('pump-start')
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.click(start)
    const dlg = await screen.findByTestId('pump-confirm-dialog')
    expect(dlg).toHaveTextContent('10 s')
    expect(dlg).toHaveTextContent('≈ 0,67 L') // 10 s × 240 L/h / 3600
    expect(dlg).toHaveTextContent(/SIMULADO/)
    expect(dlg).toHaveTextContent(/estimación/)
    await userEvent.click(screen.getByTestId('pump-cancel'))
    expect(svc.sendCommand).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('pump-confirm-dialog')).toBeNull())
  })

  it('separa lo solicitado de lo reportado: orden enviada ≠ bomba encendida', async () => {
    const now = Date.now()
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry({ bomba: false })))
    vi.mocked(svc.listCommands).mockResolvedValue({ items: [command({ comando: 'RIEGO_MANUAL', estado_solicitado: 'ON', duracion_s: 10, state: 'ENVIADO', created_at: new Date(now - 2000).toISOString(), expires_at: new Date(now + 18_000).toISOString() })], total: 1, page: 1, page_size: 8 } as never)
    renderPage(<ControlPage />)
    const strip = await screen.findByTestId('pump-state')
    await waitFor(() => expect(strip).toHaveAttribute('data-phase', 'esperando_confirmacion'))
    expect(screen.getByTestId('pump-state-requested')).toHaveTextContent('Regar 10 s')
    expect(screen.getByTestId('pump-state-confirmed')).toHaveTextContent('Apagada')
    expect(strip).toHaveTextContent(/no cambia hasta que el dispositivo la confirme/)
  })

  it('sin telemetría el reportado es «Desconocido», no «Apagada»', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, null))
    renderPage(<ControlPage />)
    expect(await screen.findByTestId('pump-state-confirmed')).toHaveTextContent('Desconocido')
    expect(screen.getByTestId('light-state-confirmed')).toHaveTextContent('Desconocido')
  })

  it('explica por qué cada botón está bloqueado (suelo húmedo, luz en automático)', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, telemetry({ humedad_suelo: 80, modo_bomba: 'MANUAL', modo_iluminacion: 'AUTO', bomba: false })))
    renderPage(<ControlPage />)
    expect(await screen.findByTestId('pump-block-reasons')).toHaveTextContent(/ya alcanzó el umbral/)
    expect(screen.getByTestId('pump-start')).toBeDisabled()
    expect(screen.getByTestId('pump-start')).toHaveAttribute('aria-describedby', 'pump-block-reasons')
    expect(screen.getByTestId('light-block-reasons')).toHaveTextContent(/modo automático/)
    expect(screen.getByTestId('pump-stop-reasons')).toHaveTextContent(/no está en marcha/)
    expect(screen.getByTestId('light-on')).toBeDisabled()
  })

  it('muestra la capacidad real del adaptador y su advertencia (simulador)', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({}, dry()))
    renderPage(<ControlPage />)
    const card = await screen.findByTestId('adapter-capability')
    expect(card).toHaveAttribute('data-adapter', 'simulator')
    expect(screen.getByTestId('cap-MODO_BOMBA')).toHaveAttribute('data-supported', 'true')
    expect(screen.getByTestId('capability-warning')).toHaveTextContent(/SIMULADO/)
  })

  it('RainMaker: no permite cambiar el modo y lo declara', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({ adapter: 'rainmaker', simulated: false }, dry({ source: 'rainmaker', simulated: false })))
    renderPage(<ControlPage />)
    await waitFor(() => expect(screen.getByTestId('adapter-capability')).toHaveAttribute('data-adapter', 'rainmaker'))
    expect(screen.getByTestId('cap-MODO_BOMBA')).toHaveAttribute('data-supported', 'false')
    expect(screen.getByTestId('cap-MODO_BOMBA')).toHaveTextContent(/no soportado/)
    expect(screen.getByTestId('capability-warning')).toHaveTextContent(/sin validación con hardware real/)
    for (const r of screen.getAllByRole('radio', { name: 'Manual' })) expect(r).toBeDisabled()
  })

  it('USB serial (sólo lectura): bloquea riego, luz y modos y explica por qué; nunca envía una orden', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({ adapter: 'serial_usb', simulated: false }, dry({ source: 'serial_usb', simulated: false })))
    renderPage(<ControlPage />)
    await waitFor(() => expect(screen.getByTestId('adapter-capability')).toHaveAttribute('data-adapter', 'serial_usb'))
    for (const k of ['RIEGO_MANUAL', 'ILUMINACION_MANUAL', 'MODO_BOMBA', 'MODO_ILUMINACION']) expect(screen.getByTestId(`cap-${k}`)).toHaveAttribute('data-supported', 'false')
    expect(screen.getByTestId('capability-warning')).toHaveTextContent(/sólo lectura/)
    for (const r of screen.getAllByRole('radio', { name: 'Manual' })) expect(r).toBeDisabled()
    for (const b of screen.getAllByRole('button', { name: /Regar|Encender|Apagar|Detener/ })) expect(b).toBeDisabled()
    expect(svc.sendCommand).not.toHaveBeenCalled()
  })

  it('USB serial bidireccional: habilita el riego sólo si el firmware lo declaró y las reglas lo permiten', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(status({ adapter: 'serial_usb', simulated: false }, dry({ source: 'serial_usb', simulated: false })))
    vi.mocked(svc.getSystem).mockResolvedValue({
      adapters: [{ device_id: 'SIM_Jardin_Nodo1', kind: 'serial_usb', simulated: false, state: 'running', connected: true, last_message_at: null, last_error: null, messages_received: 5, invalid_messages: 0, duplicates: 0, reconnects: 0, note: null, read_only: false, details: { protocol: { capabilities: { cmds: ['RIEGO_MANUAL', 'MODO_BOMBA'] } } } }],
      real_adapter_options: {}, ws_clients: 0, cloud_sync: { enabled: false }, retention_days: 30, persist_interval_s: 10,
    } as never)
    renderPage(<ControlPage />)
    await waitFor(() => expect(screen.getByTestId('adapter-capability')).toHaveAttribute('data-adapter', 'serial_usb'))
    await waitFor(() => expect(screen.getByTestId('cap-ILUMINACION_MANUAL')).toHaveAttribute('data-supported', 'false'))
    expect(screen.getByTestId('cap-RIEGO_MANUAL')).toHaveAttribute('data-supported', 'true')
    await waitFor(() => expect(screen.getByTestId('pump-start')).toBeEnabled())
  })
})
