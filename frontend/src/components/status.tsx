import { Cloud, FlaskConical, Radio, ShieldCheck, Wifi, WifiOff } from 'lucide-react'
import type { Connection, DeviceStatus } from '@/types/api'
import { ADAPTER_LABEL, fmtAgo } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/cn'

export function ConnectionPill({ connection, reason }: { connection: Connection; reason?: string | null }) {
  const map = {
    ONLINE: { tone: 'ok' as const, label: 'En línea', icon: <Wifi className="size-3.5" /> },
    OFFLINE: { tone: 'danger' as const, label: 'Desconectado', icon: <WifiOff className="size-3.5" /> },
    UNKNOWN: { tone: 'neutral' as const, label: 'Sin datos aún', icon: <Radio className="size-3.5" /> },
  }[connection]
  return (
    <Badge tone={map.tone} title={reason ?? undefined} data-testid="connection-pill">
      {map.icon}
      {map.label}
    </Badge>
  )
}

/** Identificación PERMANENTE de datos simulados frente a datos reales. */
export function DataOriginBadge({ simulated, className }: { simulated: boolean; className?: string }) {
  return simulated ? (
    <Badge tone="sim" className={className} data-testid="origin-badge">
      <FlaskConical className="size-3.5" />
      SIMULADO
    </Badge>
  ) : (
    <Badge tone="ok" className={className} data-testid="origin-badge">
      <ShieldCheck className="size-3.5" />
      Dispositivo físico
    </Badge>
  )
}

export function SourceBadge({ adapter }: { adapter: DeviceStatus['adapter'] }) {
  return (
    <Badge tone="outline">
      <Cloud className="size-3.5" />
      {ADAPTER_LABEL[adapter] ?? adapter}
    </Badge>
  )
}

export function LiveDot({ on, className }: { on: boolean; className?: string }) {
  return <span aria-hidden className={cn('inline-block size-2 rounded-full', on ? 'jd-live-dot bg-accent text-accent' : 'bg-ink-2/40', className)} />
}

export const LastUpdate = ({ iso }: { iso: string | null | undefined }) => <span className="tabular">{fmtAgo(iso)}</span>

export function SimulationBanner() {
  return (
    <div role="note" data-testid="sim-banner" className="jd-no-print flex items-center gap-2 border-b border-line bg-sim-soft px-4 py-2 text-sm text-sim sm:px-6">
      <FlaskConical className="size-4 shrink-0" aria-hidden />
      <p><strong className="font-semibold">Simulación.</strong> Estos datos los genera el simulador de software: no provienen del montaje físico ni son evidencia experimental.</p>
    </div>
  )
}
