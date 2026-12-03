import type { GardenEvent } from '@/types/api'
import { EVENT_META, SEVERITY_META } from '@/lib/events'
import { fmtDateTime } from '@/lib/format'
import { cn } from '@/lib/cn'

export function EventItem({ e, showDevice }: { e: GardenEvent; showDevice?: boolean }) {
  const meta = EVENT_META[e.type] ?? EVENT_META.SYSTEM
  const sev = SEVERITY_META[e.severity]
  const Icon = meta.icon
  return (
    <li className="flex items-start gap-3 py-2.5" data-testid="event-item" data-severity={e.severity}>
      <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg', sev.cls)}><Icon className="size-4" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-ink">{e.message}</p>
        <p className="mt-0.5 text-xs text-ink-2">
          {meta.label} · {fmtDateTime(e.occurred_at)}
          {showDevice ? ` · ${e.device_id}` : ''}
          {e.simulated ? ' · simulado' : ''}
        </p>
      </div>
    </li>
  )
}
