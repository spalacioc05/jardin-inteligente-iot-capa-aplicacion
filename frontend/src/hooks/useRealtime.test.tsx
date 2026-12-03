import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { fakeService, resetFakeService } from '@/test/fakeService'
import { telemetry } from '@/test/fixtures'
import { makeClient } from '@/test/utils'
import type { RealtimeMessage, Telemetry } from '@/types/api'
import { RealtimeProvider } from './useRealtime'
import { DeviceProvider } from './useDevices'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('RealtimeProvider · deduplicación por sesión de arranque + secuencia', () => {
  it('descarta repetidos, acepta nuevas secuencias y trata un reinicio (nueva sesión, secuencia 0) como mensaje nuevo', async () => {
    resetFakeService()
    let emit: (m: RealtimeMessage) => void = () => undefined
    vi.mocked(fakeService.subscribe).mockImplementation((_id, onMessage) => { emit = onMessage; return () => undefined })
    const client = makeClient()
    const base = telemetry({ sesion_arranque: 'boot_a', secuencia: 1 })
    client.setQueryData<Telemetry[]>(['live', 'SIM_Jardin_Nodo1'], [base])

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><DeviceProvider><RealtimeProvider><span /></RealtimeProvider></DeviceProvider></MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(fakeService.subscribe).toHaveBeenCalled())
    const live = () => client.getQueryData<Telemetry[]>(['live', 'SIM_Jardin_Nodo1'])!

    act(() => emit({ type: 'telemetry', data: { ...base } }))            // duplicado exacto
    expect(live()).toHaveLength(1)
    act(() => emit({ type: 'telemetry', data: telemetry({ sesion_arranque: 'boot_a', secuencia: 2 }) }))
    expect(live()).toHaveLength(2)
    act(() => emit({ type: 'telemetry', data: telemetry({ sesion_arranque: 'boot_b', secuencia: 1 }) })) // mismo nº, otra sesión
    expect(live()).toHaveLength(3)
    act(() => emit({ type: 'telemetry', data: telemetry({ sesion_arranque: 'boot_b', secuencia: 1 }) }))
    expect(live()).toHaveLength(3)
  })
})
