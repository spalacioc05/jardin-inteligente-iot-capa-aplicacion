import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider, useAuth } from '@/hooks/useAuth'
import { DeviceProvider } from '@/hooks/useDevices'
import { ToastProvider } from '@/hooks/useToast'

function Ready({ children }: { children: ReactNode }) {
  const { phase } = useAuth()
  return phase === 'ready' ? <DeviceProvider>{children}</DeviceProvider> : <p>cargando…</p>
}

export function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, refetchInterval: false } } })
}

/** Renderiza una pantalla con todos los proveedores de la aplicación y espera a que la sesión esté lista. */
export function renderPage(ui: ReactElement, client = makeClient()) {
  const utils = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <MemoryRouter>
            <AuthProvider><Ready>{ui}</Ready></AuthProvider>
          </MemoryRouter>
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...utils, client }
}
