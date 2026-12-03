import { useState } from 'react'
import { EventItem } from '@/components/EventItem'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardBody } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { useEvents } from '@/hooks/queries'
import { useDebounced } from '@/hooks/useRange'
import { EVENT_META, SEVERITY_META } from '@/lib/events'
import { cn } from '@/lib/cn'
import { Bell } from 'lucide-react'
import type { EventCategory, EventType, Severity } from '@/types/api'

const PAGE = 20
const SEVS: Severity[] = ['critical', 'warning', 'info']

export default function AlertsPage() {
  const { selected } = useDevices()
  const [sev, setSev] = useState<Severity[]>([])
  const [type, setType] = useState<EventType | ''>('')
  const [categoria, setCategoria] = useState<EventCategory | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const dFrom = useDebounced(from)
  const dTo = useDebounced(to)
  const bad = !!dFrom && !!dTo && new Date(dFrom) > new Date(dTo)

  const q = useEvents(
    {
      deviceId: selected?.id,
      severities: sev.length ? sev : undefined,
      types: type ? [type] : undefined,
      categoria: categoria || undefined,
      from: dFrom ? new Date(dFrom).toISOString() : undefined,
      to: dTo ? new Date(dTo).toISOString() : undefined,
      page,
      pageSize: PAGE,
    },
    !!selected && !bad,
  )

  if (!selected) return <EmptyState title="Seleccione un dispositivo" />
  const total = q.data?.total ?? 0
  const toggle = (s: Severity) => { setSev((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s])); setPage(1) }

  return (
    <div className="space-y-5">
      <PageHeader title="Alertas y eventos" subtitle="Emergencias de tanque, fallos de sensores, riego, iluminación, conectividad, cambios de parámetros, órdenes rechazadas y bloqueos de seguridad." />
      <Card>
        <CardBody className="space-y-4 pt-5">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink">Severidad</legend>
            <div className="flex flex-wrap gap-2">
              {SEVS.map((s) => (
                <button key={s} aria-pressed={sev.includes(s)} onClick={() => toggle(s)} data-testid={`sev-${s}`}
                  className={cn('rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors', sev.includes(s) ? 'border-brand bg-brand-soft text-brand' : 'border-line text-ink-2 hover:bg-surface-2')}>
                  {SEVERITY_META[s].label}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Categoría" htmlFor="categoria">
              <Select id="categoria" value={categoria} onChange={(e) => { setCategoria(e.target.value as EventCategory | ''); setPage(1) }}>
                <option value="">Todas</option>
                <option value="ALERTA">Alertas</option>
                <option value="ACTUADOR">Actuadores</option>
                <option value="SISTEMA">Sistema</option>
              </Select>
            </Field>
            <Field label="Tipo de evento" htmlFor="type">
              <Select id="type" value={type} onChange={(e) => { setType(e.target.value as EventType | ''); setPage(1) }}>
                <option value="">Todos</option>
                {(Object.keys(EVENT_META) as EventType[]).map((t) => <option key={t} value={t}>{EVENT_META[t].group} · {EVENT_META[t].label}</option>)}
              </Select>
            </Field>
            <Field label="Desde" htmlFor="ev-from"><Input id="ev-from" type="datetime-local" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1) }} /></Field>
            <Field label="Hasta" htmlFor="ev-to" error={bad ? 'El inicio debe ser anterior al fin' : undefined}><Input id="ev-to" type="datetime-local" value={to} onChange={(e) => { setTo(e.target.value); setPage(1) }} /></Field>
          </div>
          {(sev.length > 0 || type || categoria || from || to) && <Button variant="ghost" size="sm" onClick={() => { setSev([]); setType(''); setCategoria(''); setFrom(''); setTo(''); setPage(1) }}>Limpiar filtros</Button>}
        </CardBody>
      </Card>

      <Card>
        <CardBody className="pt-4">
          {q.isLoading ? <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? (
            <EmptyState title="No hay eventos con estos filtros" icon={<Bell className="size-5" />}>Cuando ocurran alertas o actividad aparecerán aquí, ordenadas de la más reciente a la más antigua.</EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-line" data-testid="event-list">{q.data.items.map((e) => <EventItem key={e.id} e={e} />)}</ul>
              <div className="mt-3 flex items-center justify-between text-sm text-ink-2">
                <span>{total.toLocaleString('es-CO')} eventos · página {page} de {Math.max(1, Math.ceil(total / PAGE))}</span>
                <span className="flex gap-2"><Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button><Button size="sm" disabled={page * PAGE >= total} onClick={() => setPage((p) => p + 1)}>Siguiente</Button></span>
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  )
}
