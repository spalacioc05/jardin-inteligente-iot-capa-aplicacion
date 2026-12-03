import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetFakeService } from '@/test/fakeService'
import { renderPage } from '@/test/utils'
import { ThemeProvider } from '@/hooks/useTheme'
import { CommandPalette } from './CommandPalette'

vi.mock('@/services', async () => ({ service: (await import('@/test/fakeService')).fakeService }))

describe('CommandPalette', () => {
  beforeEach(() => resetFakeService())

  it('filtra páginas sin distinguir acentos y se maneja con el teclado', async () => {
    const onOpenChange = vi.fn()
    renderPage(<ThemeProvider><CommandPalette open onOpenChange={onOpenChange} /></ThemeProvider>)
    const input = await screen.findByRole('combobox', { name: 'Buscar' })
    await userEvent.type(input, 'configuracion')
    const items = screen.getAllByTestId('palette-item')
    expect(items).toHaveLength(1)
    expect(items[0]).toHaveTextContent('Configuración')
    await userEvent.keyboard('{Enter}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('sin coincidencias lo dice y no ofrece acciones sobre el dispositivo', async () => {
    renderPage(<ThemeProvider><CommandPalette open onOpenChange={() => {}} /></ThemeProvider>)
    await userEvent.type(await screen.findByRole('combobox', { name: 'Buscar' }), 'regar bomba')
    expect(screen.queryAllByTestId('palette-item')).toHaveLength(0)
    expect(screen.getByText(/Sin resultados/)).toBeInTheDocument()
  })
})
