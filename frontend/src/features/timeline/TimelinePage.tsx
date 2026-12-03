import { useQuery } from '@tanstack/react-query'
import { ChevronDown, CircleHelp, ClipboardList, Droplets, History, Send, Wrench } from 'lucide-react'
import { useMemo, useState } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useCommands, useEvents } from '@/hooks/queries'
import { cn } from '@/lib/cn'
import { BASIS_LABEL, buildTimeline, type Basis, type TimelineItem, type TimelineSource } from '@/lib/analytics/timeline'
import { fmtDateTime } from '@/lib/format'
import { useIntelligence } from '@/features/intelligence/useIntelligence'
import { SEVERITY_META } from '@/lib/events'
import { service } from '@/services'

const SOURCES: Record<TimelineSource, { label: string; icon: typeof History }> = {
  evento: { label: 'Eventos', icon: ClipboardList },
  orden: { label: 'Órdenes', icon: Send },
  ciclo: { label: 'Ciclos de riego', icon: Droplets },
  mantenimiento: { label: 'Mantenimiento', icon: Wrench },
}
const BASIS_TONE: Record<Basis, 'ok' | 'warn' | 'water' | 'neutral'> = { reportado: 'ok', inferido: 'warn', regla: 'water', registrado: 'neutral' }

function Item({ item, open, onToggle }: { item: TimelineItem; open: boolean; onToggle: () => void }) {
  const Icon = SOURCES[item.source].icon
  const sev = SEVERITY_META[item.severity]
  return (
    <li className="py-2" data-testid="tl-item" data-source={item.source}>
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={`why-${item.id}`}
        className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-2"><Icon className="size-4" aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-ink">{item.title}</span>
            {item.severity !== 'info' && <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', sev.cls)}>{sev.label}</span>}
          </span>
          {item.detail && <span className="block truncate text-sm text-ink-2">{item.detail}</span>}
          <span className="block text-xs text-ink-2">{fmtDateTime(new Date(item.t).toISOString())} · {SOURCES[item.source].label}</span>
        </span>
        <span className="mt-1 flex shrink-0 items-center gap-1 text-xs text-brand"><CircleHelp className="size-3.5" aria-hidden />¿Por qué?<ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden /></span>
      </button>
      {open && (
        <div id={`why-${item.id}`} className="ml-11 mt-1 rounded-xl border border-line bg-surface-2/60 p-3" data-testid="tl-why">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">¿Por qué ocurrió esto?</p>
          <ul className="space-y-1.5 text-sm">
            {item.explanation.map((l, i) => (
              <li key={i} className="flex items-start gap-2" data-basis={l.basis}>
                <Badge tone={BASIS_TONE[l.basis]} className="mt-0.5 shrink-0">{BASIS_LABEL[l.basis]}</Badge>
                <span className="text-ink">{l.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  )
}

export default function TimelinePage() {
  const { selected, analysis, soilThreshold, simulated, tel } = useIntelligence()
  const id = selected?.id
  const events = useEvents({ deviceId: id, page: 1, pageSize: 100 }, !!id)
  const commands = useCommands(id, 1, 50)
  const maintenance = useQuery({ queryKey: ['maintenance', id], queryFn: () => service.listMaintenance(id!), enabled: !!id })
  const [enabled, setEnabled] = useState<Record<TimelineSource, boolean>>({ evento: true, orden: true, ciclo: true, mantenimiento: true })
  const [openId, setOpenId] = useState<string | null>(null)

  const items = useMemo(() => {
    if (!events.data || !commands.data) return null
    return buildTimeline({
      simulated, events: events.data.items, commands: commands.data.items, cycles: analysis?.cycles ?? [],
      maintenance: maintenance.data ?? [], samples: analysis?.samples ?? [], soilThreshold,
    })
  }, [events.data, commands.data, maintenance.data, analysis, simulated, soilThreshold])

  if (!selected) return <EmptyState title="Seleccione un dispositivo">Elija un dispositivo para ver su línea de tiempo.</EmptyState>
  const error = events.error ?? commands.error
  if (error) return <ErrorState error={error} onRetry={() => { void events.refetch(); void commands.refetch() }} />
  const visible = items?.filter((i) => enabled[i.source]) ?? []
  const first = analysis?.samples[0]

  return (
    <div className="space-y-6">
      <PageHeader title="Línea de tiempo" subtitle="Eventos, órdenes, ciclos de riego y mantenimientos en un solo orden cronológico. Abra cualquier línea para ver «¿Por qué ocurrió esto?»." />
      {simulated && <p role="note" className="rounded-xl border border-sim/50 bg-sim-soft px-4 py-2.5 text-sm font-medium text-sim" data-testid="tl-sim-note">Datos SIMULADOS: no describen el prototipo físico.</p>}

      <Card>
        <CardHeader title="Cómo leer las explicaciones" subtitle="Cada frase indica de dónde sale, para no confundir lo medido con lo supuesto." />
        <CardBody>
          <dl className="grid gap-2 text-sm sm:grid-cols-2" data-testid="tl-legend">
            {(Object.keys(BASIS_LABEL) as Basis[]).map((b) => (
              <div key={b} className="flex items-start gap-2"><dt><Badge tone={BASIS_TONE[b]}>{BASIS_LABEL[b]}</Badge></dt>
                <dd className="text-ink-2">{{
                  reportado: 'Lo informó el dispositivo (telemetría, evento o confirmación).',
                  inferido: 'Lo deduce esta aplicación; puede ser incorrecto.',
                  regla: 'Regla documentada del firmware; no es una medición del momento.',
                  registrado: 'Lo escribió una persona; no es una medición.',
                }[b]}</dd></div>
            ))}
          </dl>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Cronología" subtitle={items ? `${visible.length} de ${items.length} entradas` : undefined}
          action={
            <div className="flex flex-wrap gap-2" role="group" aria-label="Fuentes">
              {(Object.keys(SOURCES) as TimelineSource[]).map((k) => (
                <button key={k} type="button" aria-pressed={enabled[k]} onClick={() => setEnabled((e) => ({ ...e, [k]: !e[k] }))} data-testid={`tl-src-${k}`}
                  className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', enabled[k] ? 'border-brand bg-brand-soft text-brand' : 'border-line text-ink-2 hover:bg-surface-2')}>{SOURCES[k].label}</button>
              ))}
            </div>
          } />
        <CardBody>
          {!items || tel.isLoading ? <Skeleton className="h-48" />
            : visible.length === 0 ? <EmptyState icon={<History className="size-5" />} title="Sin entradas">No hay entradas con las fuentes elegidas.</EmptyState>
            : <ol className="divide-y divide-line" data-testid="tl-list">{visible.map((i) => <Item key={i.id} item={i} open={openId === i.id} onToggle={() => setOpenId(openId === i.id ? null : i.id)} />)}</ol>}
          <p className="mt-4 text-xs text-ink-2" data-testid="tl-context-note">
            Contexto de telemetría: {first ? `desde ${fmtDateTime(new Date(first.t).toISOString())} (${analysis?.samples.length ?? 0} mensajes recientes)` : 'sin telemetría reciente'}. Las entradas anteriores o sin telemetría cercana se explican sin ese contexto y lo declaran.
          </p>
        </CardBody>
      </Card>
    </div>
  )
}
