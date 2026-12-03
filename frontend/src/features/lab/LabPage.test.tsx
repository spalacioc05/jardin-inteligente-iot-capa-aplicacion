import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SCENARIOS } from '@/lib/lab/scenarios'
import * as download from '@/lib/download'
import LabPage from './LabPage'

const renderPage = (ui: React.ReactElement) => render(ui) // sin proveedores: el laboratorio no depende de sesión, servicios ni dispositivos

describe('LabPage', () => {
  it('declara que es una simulación local y renderiza sin proveedores de sesión ni de servicios', () => {
    renderPage(<LabPage />)
    expect(screen.getByTestId('lab-banner')).toHaveTextContent(/no lee telemetría real/i)
    expect(screen.getByTestId('lab-origin')).toHaveTextContent('SIMULACIÓN DE LABORATORIO')
  })

  it('aislamiento estático: ningún módulo del laboratorio importa servicios, hooks de datos ni el cliente HTTP', () => {
    const files = import.meta.glob(['./*.{ts,tsx}', '../../lib/lab/*.ts', '!./*.test.*', '!../../lib/lab/*.test.*', '!../../lib/lab/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
    expect(Object.keys(files).length).toBeGreaterThanOrEqual(4)
    for (const [f, src] of Object.entries(files)) {
      expect(src, f).not.toMatch(/from '@\/(services|hooks)|fetch\(|supabase|localStorage|XMLHttpRequest|WebSocket/)
    }
  })

  it('ofrece los 12 escenarios y cambia el resultado al elegir otro', () => {
    renderPage(<LabPage />)
    const select = screen.getByLabelText('Escenario') as HTMLSelectElement
    expect(select.options).toHaveLength(12)
    const fp1 = screen.getByTestId('lab-fingerprint').textContent
    fireEvent.change(select, { target: { value: 'emergencia-tanque' } })
    expect(screen.getByTestId('lab-expectation')).toHaveTextContent(/LED rojo y buzzer/)
    expect(screen.getByTestId('lab-fingerprint').textContent).not.toBe(fp1)
    expect(within(screen.getByTestId('lab-kpis')).getByText('Activaciones de la bomba').parentElement).toHaveTextContent('0')
  })

  it('muestra las invariantes cumplidas y los eventos del riego automático', () => {
    renderPage(<LabPage />)
    fireEvent.change(screen.getByLabelText('Escenario'), { target: { value: 'riego-automatico' } })
    for (const el of screen.getByTestId('invariants').querySelectorAll('li')) expect(el).toHaveAttribute('data-ok', 'true')
    expect(within(screen.getByTestId('lab-events')).getAllByText(/Riego automático iniciado/).length).toBeGreaterThanOrEqual(1)
  })

  it('valida los parámetros y no cae ante valores fuera de rango', () => {
    renderPage(<LabPage />)
    fireEvent.change(screen.getByLabelText(/Duración/), { target: { value: '99999' } })
    expect(screen.getByTestId('lab-error')).toHaveTextContent(/entre 1 y 3600/)
    fireEvent.change(screen.getByLabelText(/Duración/), { target: { value: '' } })
    expect(screen.queryByTestId('lab-error')).toBeNull()
  })

  it('exporta CSV y JSON rotulados como laboratorio, sin servidor', () => {
    const spy = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
    renderPage(<LabPage />)
    fireEvent.click(screen.getByTestId('lab-export-csv'))
    fireEvent.click(screen.getByTestId('lab-export-json'))
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[0]![0]).toMatch(/^laboratorio_operacion-normal_[0-9a-f]{8}\.csv$/)
    expect(spy.mock.calls[0]![2]).toMatch(/^origen,simulado,/)
    expect(JSON.parse(spy.mock.calls[1]![2])).toMatchObject({ origen: 'laboratorio_virtual', simulado: true })
    spy.mockRestore()
  })

  it('compara con otro umbral y muestra diferencias', () => {
    renderPage(<LabPage />)
    fireEvent.change(screen.getByLabelText('Escenario'), { target: { value: SCENARIOS[1]!.id } })
    fireEvent.click(screen.getByTestId('lab-compare-toggle'))
    const table = screen.getByTestId('lab-compare')
    expect(within(table).getByText('Volumen nominal')).toBeInTheDocument()
    expect(within(table).getByText(/B · umbral 70 %/)).toBeInTheDocument()
  })
})
