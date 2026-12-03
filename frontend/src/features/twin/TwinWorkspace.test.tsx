import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { status, telemetry } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import type { DeviceStatus } from '@/types/api'
import { resetTwinSelection } from './twinSelection'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))
vi.mock('./webgl', () => ({ detectWebGL: () => true }))
// el visor real necesita WebGL: un doble que cuenta montajes y guarda la identidad de su «lienzo» y de su «cámara»
const probe = vi.hoisted(() => ({ mounts: 0, unmounts: 0, renders: 0, canvas: [] as unknown[], camera: [] as unknown[] }))
vi.mock('./three/TwinViewer3D', () => ({
  default: function Viewer(p: { model: { components: { bomba: { state: string }; sustrato: { value: string | null } } }; selected: string | null; focusNonce?: number; plantFamily?: string; onSelect: (id: 'bomba') => void }) {
    const canvas = useRef<HTMLCanvasElement>(null)
    const camera = useRef({ x: 1, y: 2, z: 3 })
    probe.renders += 1
    useEffect(() => { probe.mounts += 1; probe.canvas.push(canvas.current); probe.camera.push(camera.current); return () => { probe.unmounts += 1 } }, [])
    return (
      <div data-testid="viewer-stub" data-selected={p.selected ?? ''} data-nonce={p.focusNonce} data-family={p.plantFamily}>
        <canvas ref={canvas} data-testid="stub-canvas" />
        <span data-testid="stub-pump">{p.model.components.bomba.state}</span>
        <span data-testid="stub-soil">{p.model.components.sustrato.value}</span>
        <button onClick={() => p.onSelect('bomba')}>elegir bomba en el modelo</button>
      </div>
    )
  },
}))

import { DashboardPage } from '../dashboard/DashboardPage'
import TwinPage from './TwinPage'

const online = (t: Parameters<typeof telemetry>[0] = {}, over: Partial<DeviceStatus> = {}): DeviceStatus => ({ ...status({ connection: 'ONLINE', stale: false, ...over }), telemetry: telemetry(t) })

describe('Resumen y gemelo: mismo componente, misma fuente, selección compartida', () => {
  beforeEach(() => { resetFakeService(); resetTwinSelection(); localStorage.clear(); probe.mounts = 0; probe.unmounts = 0; probe.renders = 0; probe.canvas = []; probe.camera = [] })

  it('el Resumen muestra el gemelo 3D por defecto (no el SVG) con la planta sin identificar', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online())
    renderPage(<DashboardPage />)
    const v = await screen.findByTestId('viewer-stub', undefined, { timeout: 5_000 })
    expect(v).toHaveAttribute('data-family', 'desconocida')
    expect(screen.getByTestId('dashboard-twin')).toBeInTheDocument()
    expect(screen.queryByTestId('twin-svg')).toBeNull()
    expect(screen.getByTestId('twin-workspace')).toHaveAttribute('data-variant', 'dashboard')
  })

  it('tarjeta → modelo: elegir una tarjeta selecciona la pieza, abre su ficha y resalta la tarjeta (aria-current)', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online({ bomba: true }))
    renderPage(<DashboardPage />)
    await screen.findByTestId('viewer-stub')
    const pump = screen.getByTestId('card-pump')
    expect(pump).not.toHaveAttribute('aria-current')
    fireEvent.click(screen.getByTestId('card-pump-select'))
    expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-selected', 'bomba')
    expect(within(screen.getByTestId('twin-info')).getByText('Bomba sumergible 12 V')).toBeInTheDocument()
    expect(pump).toHaveAttribute('aria-current', 'true')
    // otra tarjeta: cambia la selección y se mueve el resaltado
    fireEvent.click(screen.getByTestId('metric-humedad_suelo-select'))
    expect(screen.getByTestId('viewer-stub')).toHaveAttribute('data-selected', 'sustrato')
    expect(screen.getByTestId('metric-humedad_suelo')).toHaveAttribute('aria-current', 'true')
    expect(pump).not.toHaveAttribute('aria-current')
    expect(Number(screen.getByTestId('viewer-stub').getAttribute('data-nonce'))).toBeGreaterThan(0)
  })

  it('modelo → tarjeta: elegir una pieza en el modelo resalta su tarjeta y abre la ficha', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online())
    renderPage(<DashboardPage />)
    fireEvent.click(await screen.findByText('elegir bomba en el modelo'))
    expect(screen.getByTestId('card-pump')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('twin-info')).toHaveAttribute('data-component', 'bomba')
    // dht11 resalta las DOS tarjetas de clima
    fireEvent.click(within(screen.getByTestId('twin-list')).getByRole('button', { name: 'Sensor DHT11' }))
    expect(screen.getByTestId('metric-temperatura_ambiente')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('metric-humedad_ambiente')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('card-pump')).not.toHaveAttribute('aria-current')
  })

  it('las actualizaciones de telemetría NO desmontan ni reinician el visor (mismo lienzo y misma cámara)', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online({ bomba: false, humedad_suelo: 60 }))
    const { client } = renderPage(<DashboardPage />)
    await screen.findByTestId('viewer-stub')
    expect(screen.getByTestId('stub-pump')).toHaveTextContent('inactivo')
    const canvas = screen.getByTestId('stub-canvas')
    const camera = probe.camera[0]
    const camSnapshot = JSON.stringify(camera)
    const rendersBefore = probe.renders
    for (const [i, bomba] of [true, false, true, true, false].entries()) {
      act(() => { client.setQueryData(['status', 'SIM_Jardin_Nodo1'], online({ bomba, humedad_suelo: 41 + i, secuencia: 500 + i })) })
    }
    await waitFor(() => expect(screen.getByTestId('stub-soil')).toHaveTextContent('45,0 %'))
    expect(probe.renders).toBeGreaterThan(rendersBefore) // el visor SÍ recibió los datos nuevos…
    expect(probe.mounts).toBe(1) // …pero no se montó otra vez
    expect(probe.unmounts).toBe(0)
    expect(screen.getByTestId('stub-canvas')).toBe(canvas) // misma identidad del nodo del lienzo
    expect(probe.canvas).toHaveLength(1)
    expect(probe.camera[0]).toBe(camera)
    expect(JSON.stringify(probe.camera[0])).toBe(camSnapshot) // la cámara no se reinicia
  })

  it('un error de refresco con datos previos no desmonta el visor', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online())
    const { client } = renderPage(<TwinPage />)
    await screen.findByTestId('viewer-stub')
    vi.mocked(svc.getStatus).mockRejectedValue(new Error('red caída'))
    await act(async () => { await client.refetchQueries({ queryKey: ['status', 'SIM_Jardin_Nodo1'] }).catch(() => undefined) })
    expect(screen.getByTestId('viewer-stub')).toBeInTheDocument()
    expect(probe.unmounts).toBe(0)
  })

  it('una sola consulta de estado alimenta el Resumen y el gemelo (misma caché, sin duplicados)', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online())
    renderPage(<><DashboardPage /><TwinPage /></>)
    await waitFor(() => expect(screen.getAllByTestId('viewer-stub')).toHaveLength(2))
    expect(svc.getStatus).toHaveBeenCalledTimes(1)
    expect(svc.getInventory).toHaveBeenCalledTimes(1)
  })

  it('la selección es la misma en el Resumen y en la página del gemelo', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online())
    renderPage(<><DashboardPage /><TwinPage /></>)
    await waitFor(() => expect(screen.getAllByTestId('viewer-stub')).toHaveLength(2))
    fireEvent.click(screen.getByTestId('card-light-select'))
    for (const v of screen.getAllByTestId('viewer-stub')) expect(v).toHaveAttribute('data-selected', 'iluminacion')
    for (const i of screen.getAllByTestId('twin-info')) expect(i).toHaveAttribute('data-component', 'iluminacion')
  })

  it('sólo lectura (USB serial): la ficha de la bomba no ofrece controles de actuación', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online({ bomba: true, simulated: false, source: 'serial_usb' }, { adapter: 'serial_usb', simulated: false }))
    renderPage(<DashboardPage />)
    await screen.findByTestId('viewer-stub')
    fireEvent.click(screen.getByTestId('card-pump-select'))
    const a = await screen.findByTestId('twin-actuation')
    expect(a).toHaveAttribute('data-readonly', 'true')
    expect(a).toHaveTextContent(/sólo lectura/i)
    expect(within(a).queryByRole('link')).toBeNull()
    expect(within(a).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Detener bomba' })).toBeDisabled()
  })

  it('con una fuente que admite órdenes la ficha sólo enlaza al control manual (el gemelo no acciona)', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online({ bomba: true }))
    renderPage(<DashboardPage />)
    await screen.findByTestId('viewer-stub')
    fireEvent.click(screen.getByTestId('card-pump-select'))
    const a = await screen.findByTestId('twin-actuation')
    expect(a).toHaveAttribute('data-readonly', 'false')
    expect(within(a).getByRole('link', { name: 'Ir al control manual' })).toHaveAttribute('href', '/control')
  })

  it('la ficha de la planta lleva el aviso de representación estilizada y el grupo desconocido', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online())
    renderPage(<TwinPage />)
    await screen.findByTestId('viewer-stub')
    fireEvent.click(within(screen.getByTestId('twin-list')).getByRole('button', { name: /Matera y planta/ }))
    const info = screen.getByTestId('twin-info')
    expect(within(info).getByTestId('twin-plant-disclaimer')).toHaveTextContent(/representación estilizada/i)
    expect(within(info).getByTestId('twin-plant-disclaimer')).toHaveTextContent('Sin grupo botánico registrado')
  })

  it('el desconectado se rotula DESCONECTADO (con texto) y no «apagado»', async () => {
    vi.mocked(svc.getStatus).mockResolvedValue(online({ bomba: true }, { connection: 'OFFLINE', stale: true }))
    renderPage(<TwinPage />)
    await screen.findByTestId('viewer-stub')
    expect(screen.getByTestId('stub-pump')).toHaveTextContent('desconocido')
    fireEvent.click(within(screen.getByTestId('twin-list')).getByRole('button', { name: /Bomba sumergible/ }))
    expect(screen.getByTestId('twin-origin')).toHaveAttribute('data-origin', 'DESCONECTADO')
    expect(screen.getByTestId('twin-origin')).toHaveTextContent('DESCONECTADO')
    expect(screen.getByTestId('twin-info')).not.toHaveTextContent('Apagada')
    expect(screen.getByTestId('twin-origin-legend')).toHaveTextContent('Desconectado')
  })
})
