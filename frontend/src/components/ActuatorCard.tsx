import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/cn'
import type { Mode } from '@/types/api'

interface Props {
  icon: ReactNode
  title: string
  on: boolean | null
  onLabel: string
  offLabel: string
  mode?: Mode | null
  tone?: 'brand' | 'water' | 'danger' | 'light'
  detail?: ReactNode
  loading?: boolean
  pulse?: boolean
  testId?: string
}

export function ActuatorCard({ icon, title, on, onLabel, offLabel, mode, tone = 'brand', detail, loading, pulse, testId }: Props) {
  if (loading) return <Card className="p-4"><Skeleton className="h-4 w-24" /><Skeleton className="mt-4 h-8 w-28" /></Card>
  const color = { brand: 'var(--jd-green-700)', water: 'var(--jd-water)', danger: 'var(--jd-danger)', light: 'var(--jd-light)' }[tone]
  return (
    <Card className="jd-enter p-4" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium text-ink-2">
          <span className={cn('grid size-8 place-items-center rounded-lg transition-colors', pulse && on && 'jd-alarm')} style={{ background: on ? `color-mix(in srgb, ${color} 16%, transparent)` : 'var(--jd-surface-2)', color: on ? color : 'var(--jd-ink-2)' }}>{icon}</span>
          {title}
        </p>
        {mode && <Badge tone="outline">{mode === 'AUTO' ? 'Automático' : 'Manual'}</Badge>}
      </div>
      <p className="mt-3 flex items-center gap-2 text-xl font-semibold text-ink">
        <span aria-hidden className="size-2.5 rounded-full" style={{ background: on === null ? 'var(--jd-border)' : on ? color : 'var(--jd-ink-2)', opacity: on ? 1 : 0.45 }} />
        {on === null ? 'Sin dato' : on ? onLabel : offLabel}
      </p>
      {detail && <div className="mt-2 text-xs text-ink-2">{detail}</div>}
    </Card>
  )
}
