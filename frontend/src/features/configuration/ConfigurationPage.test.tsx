import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService as svc, resetFakeService } from '@/test/fakeService'
import { config } from '@/test/fixtures'
import { renderPage } from '@/test/utils'
import ConfigurationPage, { configSchema } from './ConfigurationPage'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('configSchema', () => {
  const ok = { umbral_humedad_suelo_pct: 50, umbral_iluminacion_pct: 3, duracion_manual_s: 10, intervalo_telemetria_s: 5 }
  it('acepta valores válidos', () => expect(configSchema.safeParse(ok).success).toBe(true))
  it.each([
    ['umbral_humedad_suelo_pct', 101], ['umbral_humedad_suelo_pct', -1], ['duracion_manual_s', 31], ['duracion_manual_s', 0],
    ['duracion_manual_s', 2.5], ['intervalo_telemetria_s', 1], ['intervalo_telemetria_s', 301],
  ])('rechaza %s = %s', (k, v) => expect(configSchema.safeParse({ ...ok, [k]: v }).success).toBe(false))
})

describe('ConfigurationPage', () => {
  beforeEach(() => resetFakeService())

  it('muestra versión deseada y aplicada y los límites críticos de sólo lectura', async () => {
    renderPage(<ConfigurationPage />)
    expect(await screen.findByTestId('desired-version')).toHaveTextContent('v2')
    expect(screen.getByTestId('applied-version')).toHaveTextContent('v2')
    expect(screen.getByTestId('critical-limits')).toBeInTheDocument()
  })

  it('deseada ≠ aplicada: estado pendiente de confirmación', async () => {
    vi.mocked(svc.getConfig).mockResolvedValue(config({ desired_version: 3, status: 'PENDIENTE' }))
    renderPage(<ConfigurationPage />)
    expect(await screen.findByTestId('desired-version')).toHaveTextContent('v3')
    expect(screen.getByTestId('applied-version')).toHaveTextContent('v2')
    expect(screen.getByTestId('config-status')).toHaveTextContent(/pendiente/i)
  })

  it('valida el formulario antes de pedir confirmación', async () => {
    renderPage(<ConfigurationPage />)
    const field = await screen.findByLabelText(/Duración de riego manual/)
    await userEvent.clear(field)
    await userEvent.type(field, '45')
    await userEvent.click(screen.getByTestId('config-save'))
    expect(await screen.findByText('Duración manual: máximo 30')).toBeInTheDocument()
    expect(screen.queryByTestId('config-confirm')).not.toBeInTheDocument()
    expect(svc.updateConfig).not.toHaveBeenCalled()
  })

  it('guarda con control de versión optimista', async () => {
    renderPage(<ConfigurationPage />)
    const field = await screen.findByLabelText(/Umbral de humedad del suelo/)
    await userEvent.clear(field)
    await userEvent.type(field, '60')
    await userEvent.click(screen.getByTestId('config-save'))
    await userEvent.click(await screen.findByTestId('config-confirm'))
    await waitFor(() => expect(svc.updateConfig).toHaveBeenCalled())
    const [, values, expected] = vi.mocked(svc.updateConfig).mock.calls[0]!
    expect(values.umbral_humedad_suelo_pct).toBe(60)
    expect(expected).toBe(2)
  })
})
