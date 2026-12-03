import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Brand } from '@/components/Logo'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/states'
import { TooltipProvider } from '@/components/ui/tooltip'
import { LoginPage } from '@/features/auth/LoginPage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { AuthProvider, useAuth } from '@/hooks/useAuth'
import { DeviceProvider } from '@/hooks/useDevices'
import { RealtimeProvider } from '@/hooks/useRealtime'
import { ThemeProvider } from '@/hooks/useTheme'
import { ToastProvider } from '@/hooks/useToast'
import { AppLayout } from '@/layouts/AppLayout'

const MonitoringPage = lazy(() => import('@/features/monitoring/MonitoringPage'))
const ControlPage = lazy(() => import('@/features/control/ControlPage'))
const ConfigurationPage = lazy(() => import('@/features/configuration/ConfigurationPage'))
const HistoryPage = lazy(() => import('@/features/history/HistoryPage'))
const AlertsPage = lazy(() => import('@/features/alerts/AlertsPage'))
const DevicesPage = lazy(() => import('@/features/devices/DevicesPage'))
const PlantsPage = lazy(() => import('@/features/plants/PlantsPage'))
const TwinPage = lazy(() => import('@/features/twin/TwinPage'))
const IntelligencePage = lazy(() => import('@/features/intelligence/IntelligencePage'))
const DiagnosticsPage = lazy(() => import('@/features/diagnostics/DiagnosticsPage'))
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'))
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage'))
const TimelinePage = lazy(() => import('@/features/timeline/TimelinePage'))
const MaintenancePage = lazy(() => import('@/features/maintenance/MaintenancePage'))
const AnalysisPage = lazy(() => import('@/features/analysis/AnalysisPage'))
const IrrigationPage = lazy(() => import('@/features/irrigation/IrrigationPage'))
const SustainabilityPage = lazy(() => import('@/features/sustainability/SustainabilityPage'))
const LabPage = lazy(() => import('@/features/lab/LabPage'))

const PageFallback = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando página">
    <Skeleton className="h-9 w-64" />
    <Skeleton className="h-40 w-full" />
    <Skeleton className="h-64 w-full" />
  </div>
)

const lazyEl = (el: React.ReactNode) => <Suspense fallback={<PageFallback />}>{el}</Suspense>

export const routes = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'mi-planta', element: lazyEl(<PlantsPage />) },
      { path: 'gemelo', element: lazyEl(<TwinPage />) },
      { path: 'inteligencia', element: lazyEl(<IntelligencePage />) },
      { path: 'linea-de-tiempo', element: lazyEl(<TimelinePage />) },
      { path: 'analisis', element: lazyEl(<AnalysisPage />) },
      { path: 'riego', element: lazyEl(<IrrigationPage />) },
      { path: 'sostenibilidad', element: lazyEl(<SustainabilityPage />) },
      { path: 'diagnostico', element: lazyEl(<DiagnosticsPage />) },
      { path: 'laboratorio', element: lazyEl(<LabPage />) },
      { path: 'notificaciones', element: lazyEl(<NotificationsPage />) },
      { path: 'informes', element: lazyEl(<ReportsPage />) },
      { path: 'mantenimiento', element: lazyEl(<MaintenancePage />) },
      { path: 'monitoreo', element: lazyEl(<MonitoringPage />) },
      { path: 'control', element: lazyEl(<ControlPage />) },
      { path: 'configuracion', element: lazyEl(<ConfigurationPage />) },
      { path: 'historico', element: lazyEl(<HistoryPage />) },
      { path: 'alertas', element: lazyEl(<AlertsPage />) },
      { path: 'dispositivos', element: lazyEl(<DevicesPage />) },
      { path: '*', element: <ErrorState error={new Error('La página que busca no existe.')} title="Página no encontrada" /> },
    ],
  },
]

function Gate() {
  const { phase, error, retry } = useAuth()
  if (phase === 'loading') {
    return (
      <div className="grid min-h-dvh place-items-center text-brand" role="status" aria-label="Cargando">
        <div className="flex flex-col items-center gap-4"><Brand /><Skeleton className="h-2 w-40" /></div>
      </div>
    )
  }
  if (phase === 'error') {
    return (
      <div className="grid min-h-dvh place-items-center p-4">
        <div className="max-w-md rounded-card border border-line bg-surface p-4">
          <ErrorState error={error} title="No se pudo iniciar la aplicación" onRetry={retry} />
          <p className="px-6 pb-4 text-center text-xs text-ink-2">En modo local, inicie el backend (<code>scripts/start</code>); en modo cloud, revise las variables VITE_SUPABASE_*.</p>
        </div>
      </div>
    )
  }
  if (phase === 'login') return <LoginPage />
  return (
    <DeviceProvider>
      <RealtimeProvider>
        <RouterProvider router={router} />
      </RealtimeProvider>
    </DeviceProvider>
  )
}

const router = createBrowserRouter(routes)

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 5_000 },
  },
})

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <ToastProvider>
            <AuthProvider>
              <Gate />
            </AuthProvider>
          </ToastProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

