import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTwinModel } from './twinModel'
import { status, telemetry } from '@/test/fixtures'

const webgl = vi.hoisted(() => ({ ok: false }))
vi.mock('./webgl', () => ({ detectWebGL: () => webgl.ok }))
// el visor real necesita WebGL: aquí se sustituye por una pieza mínima para probar la carga diferida y los errores
const viewer = vi.hoisted(() => ({ mode: 'ok' as 'ok' | 'throw' }))
vi.mock('./three/TwinViewer3D', () => ({
  default: (p: { selected: string | null; onSelect: (id: 'bomba') => void; simulatedLabel?: string; onContextLost?: () => void }) => {
    if (viewer.mode === 'throw') throw new Error('shader roto')
    return (<div data-testid="viewer-stub" data-selected={p.selected ?? ''} data-sim={p.simulatedLabel ?? ''}><button onClick={() => p.onSelect('bomba')}>elegir bomba</button><button onClick={() => p.onContextLost?.()}>perder contexto</button></div>)
  },
}))

import { DigitalTwin3D } from './DigitalTwin3D'

const model = (o: Parameters<typeof status>[0] = {}) => buildTwinModel({ ...status({ connection: 'ONLINE', stale: false, ...o }), telemetry: telemetry() }, [])

describe('DigitalTwin3D', () => {
  beforeEach(() => { webgl.ok = false; viewer.mode = 'ok' })

  it('sin WebGL muestra un aviso claro y el gemelo SVG, sin cargar la escena 3D', () => {
    render(<DigitalTwin3D model={model()} selected="bomba" onSelect={() => undefined} />)
    expect(screen.getByTestId('twin3d-fallback')).toHaveTextContent(/no ofrece WebGL/)
    expect(screen.getByTestId('twin3d-fallback')).toHaveTextContent(/esquema 2D/)
    expect(screen.getByTestId('twin-svg')).toBeInTheDocument()
    expect(screen.queryByTestId('viewer-stub')).toBeNull()
    expect(screen.queryByRole('button', { name: /Reintentar/ })).toBeNull() // sin WebGL no tiene sentido reintentar
  })

  it('el SVG de reserva sigue siendo interactivo y refleja el mismo modelo', () => {
    const onSelect = vi.fn()
    render(<DigitalTwin3D model={model()} selected={null} onSelect={onSelect} />)
    fireEvent.click(screen.getByTestId('twin-bomba'))
    expect(onSelect).toHaveBeenCalledWith('bomba')
  })

  it('con WebGL carga el visor de forma diferida y le pasa el modelo, la selección y el rótulo', async () => {
    webgl.ok = true
    const onSelect = vi.fn()
    render(<DigitalTwin3D model={model()} selected="ldr" onSelect={onSelect} simulatedLabel="SIMULADO" />)
    const v = await screen.findByTestId('viewer-stub')
    expect(v).toHaveAttribute('data-selected', 'ldr')
    expect(v).toHaveAttribute('data-sim', 'SIMULADO')
    fireEvent.click(screen.getByText('elegir bomba'))
    expect(onSelect).toHaveBeenCalledWith('bomba')
    expect(screen.queryByTestId('twin3d-fallback')).toBeNull()
  })

  it('si la escena lanza un error vuelve al SVG con un aviso y permite reintentar', async () => {
    webgl.ok = true
    viewer.mode = 'throw'
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<DigitalTwin3D model={model()} selected={null} onSelect={() => undefined} />)
    expect(await screen.findByTestId('twin3d-fallback')).toHaveTextContent(/shader roto/)
    expect(screen.getByTestId('twin-svg')).toBeInTheDocument()
    viewer.mode = 'ok'
    fireEvent.click(screen.getByRole('button', { name: /Reintentar 3D/ }))
    expect(await screen.findByTestId('viewer-stub')).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('si se pierde el contexto WebGL pasa al SVG con el aviso correspondiente', async () => {
    webgl.ok = true
    render(<DigitalTwin3D model={model()} selected={null} onSelect={() => undefined} />)
    fireEvent.click(await screen.findByText('perder contexto'))
    await waitFor(() => expect(screen.getByTestId('twin3d-fallback')).toHaveTextContent(/contexto gráfico/))
    expect(screen.getByTestId('twin-svg')).toBeInTheDocument()
  })

  it('forceFallback muestra directamente el SVG, sin aviso', () => {
    webgl.ok = true
    render(<DigitalTwin3D model={model()} selected={null} onSelect={() => undefined} forceFallback />)
    expect(screen.getByTestId('twin-svg')).toBeInTheDocument()
    expect(screen.queryByTestId('twin3d-fallback')).toBeNull()
  })
})
