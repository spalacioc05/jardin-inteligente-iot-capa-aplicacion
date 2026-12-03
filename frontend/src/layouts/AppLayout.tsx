import {
  type LucideIcon, Activity, Bell, BellRing, Boxes, ChartLine, ChartScatter, Droplets, Leaf, Cpu, FileText, FlaskConical, LayoutDashboard, LogOut, Menu, Moon, Power, Settings2, Sparkles, History, Stethoscope, Sun, Wrench, X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useNotifications } from '@/features/notifications/useNotifications'
import { Brand } from '@/components/Logo'
import { ConnectionPill, DataOriginBadge, LiveDot, SimulationBanner } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { useAuth } from '@/hooks/useAuth'
import { useDevices } from '@/hooks/useDevices'
import { useRealtimeState } from '@/hooks/useRealtime'
import { useStatus } from '@/hooks/queries'
import { useTheme } from '@/hooks/useTheme'
import { service } from '@/services'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'

interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean }
const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  { title: 'Operación', items: [
    { to: '/', label: 'Resumen', icon: LayoutDashboard, end: true },
    { to: '/gemelo', label: 'Gemelo digital', icon: Boxes },
    { to: '/monitoreo', label: 'Monitorización', icon: Activity },
    { to: '/control', label: 'Control manual', icon: Power },
    { to: '/configuracion', label: 'Configuración', icon: Settings2 },
  ] },
  { title: 'Inteligencia', items: [
    { to: '/inteligencia', label: 'Centro de inteligencia', icon: Sparkles },
    { to: '/linea-de-tiempo', label: 'Línea de tiempo', icon: History },
    { to: '/diagnostico', label: 'Diagnóstico de datos', icon: Stethoscope },
    { to: '/laboratorio', label: 'Laboratorio virtual', icon: FlaskConical },
    { to: '/historico', label: 'Históricos', icon: ChartLine },
    { to: '/analisis', label: 'Análisis avanzado', icon: ChartScatter },
    { to: '/riego', label: 'Análisis de riego', icon: Droplets },
    { to: '/sostenibilidad', label: 'Sostenibilidad', icon: Leaf },
  ] },
  { title: 'Gestión', items: [
    { to: '/alertas', label: 'Alertas y eventos', icon: Bell },
    { to: '/notificaciones', label: 'Notificaciones', icon: BellRing },
    { to: '/mantenimiento', label: 'Mantenimiento', icon: Wrench },
    { to: '/informes', label: 'Informes', icon: FileText },
    { to: '/dispositivos', label: 'Dispositivos', icon: Cpu },
  ] },
]
const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items)

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Navegación principal" className="flex flex-col gap-4">
      {NAV_GROUPS.map((g) => (
        <div key={g.title} role="group" aria-label={g.title} className="flex flex-col gap-1">
          <p className="px-3 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-sidebar-ink/45">{g.title}</p>
          {g.items.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-sidebar-ink/75 transition-colors hover:bg-white/10 hover:text-white',
                    isActive && 'bg-white/14 text-white shadow-[inset_3px_0_0_var(--jd-green-500)]',
                  )
                }
              >
                <Icon className="size-[18px] shrink-0" aria-hidden />
                {item.label}
              </NavLink>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { principal } = useAuth()
  return (
    <div className="flex h-full flex-col gap-6 bg-sidebar p-4 text-sidebar-ink">
      <Brand className="px-1.5 pt-1 text-white" />
      <NavList onNavigate={onNavigate} />
      <div className="mt-auto space-y-2 rounded-xl bg-white/6 p-3 text-xs text-sidebar-ink/80">
        <p className="font-medium text-white">{service.label}</p>
        <p>
          {principal?.local_demo
            ? 'Modo local de demostración (sólo este equipo).'
            : principal
              ? `${principal.actor} · ${{ admin: 'Administrador', operator: 'Operador', viewer: 'Observador' }[principal.role]}`
              : ''}
        </p>
      </div>
    </div>
  )
}

export function AppLayout() {
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  const { devices, selected, select, isLoading, error, refetch } = useDevices()
  const status = useStatus(selected?.id)
  const rt = useRealtimeState()
  const { theme, toggle } = useTheme()
  const { principal, logout } = useAuth()
  const qc = useQueryClient()
  const { pending } = useNotifications()

  useEffect(() => setOpen(false), [loc.pathname])
  useEffect(() => {
    document.title = `${NAV.find((n) => (n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)))?.label ?? 'Jardín IoT'} · Jardín IoT`
  }, [loc.pathname])

  const simulated = status.data?.simulated ?? selected?.simulated ?? false

  return (
    <div className="jd-print-root min-h-dvh lg:grid lg:grid-cols-[260px_1fr]">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lg">Saltar al contenido</a>
      <aside className="jd-no-print hidden lg:block">
        <div className="sticky top-0 h-dvh"><Sidebar /></div>
      </aside>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
          <button aria-label="Cerrar menú" className="absolute inset-0 bg-black/45" onClick={() => setOpen(false)} />
          <div className="jd-enter absolute inset-y-0 left-0 w-[280px] max-w-[85vw]">
            <Sidebar onNavigate={() => setOpen(false)} />
            <button onClick={() => setOpen(false)} className="absolute right-3 top-4 rounded-lg p-1.5 text-white/80 hover:bg-white/10" aria-label="Cerrar menú"><X className="size-5" /></button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-col">
        <header className="jd-no-print sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur">
          <div className="flex items-center gap-2 px-4 py-2.5 sm:gap-3 sm:px-6">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Abrir menú"><Menu className="size-5" /></Button>
            <div className="min-w-0 flex-1">
              {isLoading ? (
                <Skeleton className="h-9 w-56" />
              ) : devices.length ? (
                <div className="flex items-center gap-2">
                  <Select aria-label="Dispositivo" className="max-w-[16rem] truncate font-medium" value={selected?.id ?? ''} onChange={(e) => select(e.target.value)}>
                    {devices.map((d) => (<option key={d.id} value={d.id}>{d.name}{d.simulated ? ' · simulado' : ''}</option>))}
                  </Select>
                  {simulated && <span className="md:hidden"><DataOriginBadge simulated /></span>}
                  <span className="hidden items-center gap-2 md:flex">
                    {status.data && <ConnectionPill connection={status.data.connection} reason={status.data.connection_reason} />}
                    <DataOriginBadge simulated={simulated} />
                  </span>
                </div>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-ink-2 sm:flex" title={rt === 'open' ? 'Actualizaciones en tiempo real activas' : 'Reconectando actualizaciones en tiempo real…'}>
                <LiveDot on={rt === 'open'} />
                {rt === 'open' ? 'En vivo' : rt === 'connecting' ? 'Conectando…' : 'Sin conexión en vivo'}
              </span>
              <Link to="/notificaciones" className="relative inline-flex size-9 items-center justify-center rounded-xl text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                aria-label={pending.length ? `Notificaciones: ${pending.length} sin reconocer` : 'Notificaciones'} data-testid="notif-bell">
                <Bell className="size-[18px]" aria-hidden />
                {pending.length > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-4 text-white" data-testid="notif-count">{pending.length > 9 ? '9+' : pending.length}</span>}
              </Link>
              <Button variant="ghost" size="icon" onClick={toggle} aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}>
                {theme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
              </Button>
              {principal && !principal.local_demo && (
                <Button variant="ghost" size="icon" onClick={() => { void qc.cancelQueries(); void logout() }} aria-label="Cerrar sesión"><LogOut className="size-[18px]" /></Button>
              )}
            </div>
          </div>
        </header>
        {principal?.local_demo && (
          <div className="jd-no-print flex items-center gap-2 border-t border-line bg-warn-soft px-4 py-1.5 text-xs text-warn sm:px-6" data-testid="local-demo-banner">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            Modo local de demostración: sin autenticación, accesible sólo desde este equipo (localhost).
          </div>
        )}
        {simulated && <SimulationBanner />}

        <main id="contenido" className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:py-8" tabIndex={-1}>
          {error ? <ErrorState error={error} onRetry={refetch} title="No se pudo cargar la lista de dispositivos" /> : <Outlet />}
        </main>
      </div>
    </div>
  )
}
