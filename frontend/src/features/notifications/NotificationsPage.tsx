import { BellRing, CheckCheck, Eye } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { EVENT_META, SEVERITY_META } from '@/lib/events'
import { fmtDateTime, fmtDuration } from '@/lib/format'
import type { Notification } from '@/lib/notifications'
import { useNotifications } from './useNotifications'

function Row({ n, acked, onAck }: { n: Notification; acked: boolean; onAck: () => void }) {
  const meta = EVENT_META[n.event.type]
  const sev = SEVERITY_META[n.severity]
  const Icon = meta.icon
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between" data-testid="notif-item" data-state={n.state} data-acked={acked}>
      <div className="flex min-w-0 items-start gap-3">
        <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg', sev.cls)}><Icon className="size-4" aria-hidden /></span>
        <div className="min-w-0 space-y-0.5">
          <p className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium text-ink">{meta.label}</span><Badge tone={sev.tone}>{sev.label}</Badge>
            {n.state === 'abierta' && acked && <Badge tone="water">Reconocida · sigue abierta</Badge>}
            {n.state === 'resuelta' && <Badge tone="ok">Resuelta</Badge>}
          </p>
          <p className="text-sm text-ink-2">{n.event.message}</p>
          <p className="text-xs text-ink-2">
            {fmtDateTime(new Date(n.t).toISOString())}
            {n.resolvedAt !== null && ` · el dispositivo informó la recuperación ${fmtDateTime(new Date(n.resolvedAt).toISOString())} (duró ${fmtDuration(Math.round((n.resolvedAt - n.t) / 1000))})`}
          </p>
        </div>
      </div>
      {n.state === 'abierta' && !acked && (
        <Button size="sm" onClick={onAck} aria-label={`Reconocer: ${meta.label}`} data-testid="notif-ack"><Eye className="size-3.5" aria-hidden />Reconocer</Button>
      )}
    </li>
  )
}

export default function NotificationsPage() {
  const { selected, simulated, events, list, pending, acknowledged, acknowledge, acknowledgeAll } = useNotifications()
  if (!selected) return <EmptyState title="Seleccione un dispositivo">Elija un dispositivo para ver sus notificaciones.</EmptyState>
  if (events.error) return <ErrorState error={events.error} onRetry={() => void events.refetch()} title="No se pudieron cargar las notificaciones" />
  const open = list.filter((n) => n.state === 'abierta')
  const rest = list.filter((n) => n.state !== 'abierta')

  return (
    <div className="space-y-6">
      <PageHeader title="Notificaciones" subtitle="Avisos internos derivados de los eventos del dispositivo. No se envían mensajes fuera de esta aplicación."
        actions={<Button onClick={acknowledgeAll} disabled={pending.length === 0} data-testid="notif-ack-all"><CheckCheck className="size-4" aria-hidden />Reconocer todas</Button>} />
      {simulated && <p role="note" className="rounded-xl border border-sim/50 bg-sim-soft px-4 py-2.5 text-sm font-medium text-sim">Notificaciones de un dispositivo SIMULADO.</p>}
      <p className="rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-ink-2" data-testid="notif-explainer">
        <strong className="text-ink">Reconocer no es resolver.</strong> Reconocer indica que usted vio el aviso (se guarda sólo en este navegador). La alerta sigue
        <em> abierta</em> hasta que el dispositivo informa la recuperación; nadie puede cerrarla a mano. Consulte <Link to="/linea-de-tiempo" className="text-brand underline">la línea de tiempo</Link> para ver por qué ocurrió.
      </p>

      <Card>
        <CardHeader icon={<BellRing className="size-4" aria-hidden />} title="Abiertas" subtitle={events.data ? `${open.length} abierta${open.length === 1 ? '' : 's'} · ${pending.length} sin reconocer` : undefined} />
        <CardBody>
          {events.isLoading ? <Skeleton className="h-24" /> : open.length === 0
            ? <EmptyState title="Sin alertas abiertas">Ninguna condición está activa según los últimos eventos.</EmptyState>
            : <ul className="divide-y divide-line" data-testid="notif-open">{open.map((n) => <Row key={n.id} n={n} acked={acknowledged.has(n.id)} onAck={() => acknowledge(n.id)} />)}</ul>}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Resueltas y avisos puntuales" subtitle="Condiciones ya recuperadas y avisos sin cierre (órdenes rechazadas, bloqueos de seguridad)." />
        <CardBody>
          {events.isLoading ? <Skeleton className="h-24" /> : rest.length === 0
            ? <EmptyState title="Nada que mostrar" />
            : <ul className="divide-y divide-line" data-testid="notif-rest">{rest.map((n) => <Row key={n.id} n={n} acked onAck={() => undefined} />)}</ul>}
        </CardBody>
      </Card>
    </div>
  )
}
