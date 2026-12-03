import { Droplets, Lightbulb, Thermometer, Waves, Wind } from 'lucide-react'
import type { ReactNode } from 'react'
import { timestampPrefix, type Quality, type TimestampSource, type VariableKey } from '@/types/api'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Sparkline } from '@/components/charts/Sparkline'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { cn } from '@/lib/cn'
import { fmtTime, QUALITY_LABEL, VARIABLES } from '@/lib/format'
import { classifyDistance } from '@/lib/rules'

const ICONS: Record<VariableKey, ReactNode> = {
  humedad_suelo: <Droplets className="size-4" />,
  distancia_tanque_cm: <Waves className="size-4" />,
  temperatura_ambiente: <Thermometer className="size-4" />,
  humedad_ambiente: <Wind className="size-4" />,
  iluminacion_pct: <Lightbulb className="size-4" />,
}

interface Props {
  variable: VariableKey
  value: number | null | undefined
  quality?: Quality
  at?: string | null
  /** Origen de la hora: sólo «Medido» si el dispositivo informó una hora UTC fiable. */
  atSource?: TimestampSource | null
  history?: (number | null)[]
  loading?: boolean
  footer?: ReactNode
  /** Si se da, la tarjeta es un botón que elige la pieza correspondiente del gemelo 3D. */
  onSelect?: () => void
  /** La pieza asociada está seleccionada en el gemelo. */
  current?: boolean
}

export function MetricCard({ variable, value, quality, at, atSource, history, loading, footer, onSelect, current }: Props) {
  const v = VARIABLES[variable]
  if (loading) return <Card className="p-4"><Skeleton className="h-4 w-24" /><Skeleton className="mt-4 h-9 w-20" /><Skeleton className="mt-4 h-8 w-full" /></Card>
  const invalid = value === null || value === undefined
  const q: Quality = quality ?? (invalid ? 'SIN_DATO' : 'OK')
  const tank = variable === 'distancia_tanque_cm' ? classifyDistance(value ?? null) : null
  return (
    <Card className={cn('jd-enter jd-lift p-4', onSelect && 'twin-card')} data-testid={`metric-${variable}`} aria-current={onSelect && current ? 'true' : undefined}>
      {onSelect && <button type="button" className="twin-card-hit" data-testid={`metric-${variable}-select`} aria-label={`Ver ${v.label.toLowerCase()} en el gemelo 3D`} onClick={onSelect} />}
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium text-ink-2">
          <span className="grid size-7 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${v.color} 14%, transparent)`, color: v.color }}>{ICONS[variable]}</span>
          {v.short}
        </p>
        {q !== 'OK' ? <Badge tone="danger">{QUALITY_LABEL[q]}</Badge> : tank === 'ADVERTENCIA' ? <Badge tone="warn">Nivel bajo</Badge> : null}
      </div>
      <p className="mt-3 flex items-baseline gap-1 text-[32px] font-semibold leading-none tracking-tight text-ink tabular" aria-label={`${v.label}: ${invalid ? 'sin dato' : `${value.toFixed(v.digits)} ${v.unit}`}`}>
        {invalid ? <span className="text-ink-2">N/D</span> : <AnimatedNumber value={value} digits={v.digits} />}
        {!invalid && <span className="text-base font-normal text-ink-2">{v.unit}</span>}
      </p>
      <div className="mt-2"><Sparkline values={history ?? []} color={v.color} /></div>
      <p className="mt-1 text-xs text-ink-2">{at ? `${timestampPrefix(atSource ?? 'DISPOSITIVO_UTC')} ${fmtTime(at)}` : 'Sin medición'}</p>
      {footer}
    </Card>
  )
}
