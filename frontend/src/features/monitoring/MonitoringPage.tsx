import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { TimeSeriesChart } from '@/components/charts/TimeSeriesChart'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { useLive, useSeries, useSoilThreshold, useStatus } from '@/hooks/queries'
import { usePresetRange, type Preset } from '@/hooks/useRange'
import { fmtDateTime, fmtNumber, QUALITY_LABEL, VARIABLE_KEYS, VARIABLES } from '@/lib/format'
import { timestampPrefix, type Quality, type VariableKey } from '@/types/api'
import { cn } from '@/lib/cn'

type Win = Exclude<Preset, 'custom' | '7d' | '30d'>

function Trend({ values }: { values: { t: number; v: number | null }[] }) {
  const valid = values.filter((x) => x.v !== null)
  if (valid.length < 4) return <span className="text-xs text-ink-2">Tendencia: datos insuficientes</span>
  const last = valid[valid.length - 1]!
  const ref = valid.find((x) => last.t - x.t <= 5 * 60_000) ?? valid[0]!
  const d = (last.v as number) - (ref.v as number)
  const flat = Math.abs(d) < 0.3
  const Icon = flat ? Minus : d > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink-2" data-testid="trend">
      <Icon className="size-3.5" aria-hidden />
      {flat ? 'Estable' : d > 0 ? 'Subiendo' : 'Bajando'}{!flat && ` (${d > 0 ? '+' : ''}${fmtNumber(d, 1)} en ~5 min)`}
    </span>
  )
}

function VariablePanel({ id, k, win, threshold }: { id: string; k: VariableKey; win: Win; threshold: number | null }) {
  const v = VARIABLES[k]
  const range = usePresetRange(win)
  const series = useSeries(id, k, range, 240)
  const live = useLive(id)
  const status = useStatus(id)
  const t = status.data?.telemetry
  const quality: Quality = status.data?.sensor_status[v.sensor] ?? 'SIN_DATO'
  const value = t?.[k] ?? null

  const stats = useMemo(() => {
    const pts = (series.data?.points ?? []).filter((p) => p.avg !== null)
    const n = pts.reduce((a, p) => a + p.count, 0)
    if (n < 3) return null
    return {
      n,
      avg: pts.reduce((a, p) => a + (p.avg ?? 0) * p.count, 0) / n,
      min: Math.min(...pts.map((p) => p.min ?? Infinity)),
      max: Math.max(...pts.map((p) => p.max ?? -Infinity)),
    }
  }, [series.data])

  const chart = useMemo(
    () => (series.data?.points ?? []).map((p) => ({ t: new Date(p.t).getTime(), v: p.avg, min: p.min, max: p.max })),
    [series.data],
  )
  const trend = useMemo(() => (live.data ?? []).map((r) => ({ t: new Date(r.reference_at).getTime(), v: r[k] })), [live.data, k])

  return (
    <Card data-testid={`panel-${k}`} className="jd-enter">
      <CardHeader title={v.label} subtitle={v.hint} action={<Badge tone={quality === 'OK' ? 'ok' : 'danger'}>{QUALITY_LABEL[quality]}</Badge>} />
      <CardBody>
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          <div>
            <p className="flex items-baseline gap-1 text-4xl font-semibold tracking-tight tabular text-ink">
              {value === null ? <span className="text-ink-2">N/D</span> : fmtNumber(value, v.digits)}
              {value !== null && <span className="text-lg font-normal text-ink-2">{v.unit}</span>}
            </p>
            <p className="mt-1 text-xs text-ink-2">{t ? `${timestampPrefix(t.timestamp_source)} ${fmtDateTime(t.reference_at)}` : 'Sin medición'}</p>
            <div className="mt-2"><Trend values={trend} /></div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center" aria-label={`Estadísticas de la ventana (${win})`}>
              {(['min', 'avg', 'max'] as const).map((s) => (
                <div key={s} className="rounded-lg bg-surface-2 px-2 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-ink-2">{{ min: 'Mín', avg: 'Prom', max: 'Máx' }[s]}</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular text-ink">{stats ? fmtNumber(stats[s], v.digits) : '—'}</dd>
                </div>
              ))}
            </dl>
            {!stats && !series.isLoading && <p className="mt-2 text-xs text-ink-2">Aún no hay datos suficientes para estadísticas.</p>}
          </div>
          <div className="min-w-0">
            {series.isLoading ? <Skeleton className="h-[220px] w-full" /> : series.error ? <ErrorState error={series.error} onRetry={() => void series.refetch()} /> : chart.length < 2 ? (
              <EmptyState title="Sin datos en este período">Cambie la ventana de tiempo o espere nuevas mediciones.</EmptyState>
            ) : (
              <TimeSeriesChart data={chart} color={v.color} unit={v.unit} digits={v.digits} height={220} label={`${v.label}: serie temporal`}
                threshold={k === 'humedad_suelo' && threshold !== null ? { value: threshold, label: `Umbral ${fmtNumber(threshold, 0)} %` } : undefined}
                domain={k === 'humedad_suelo' ? [0, 100] : k === 'iluminacion_pct' || k === 'humedad_ambiente' ? [0, 100] : undefined} />
            )}
          </div>
        </div>
      </CardBody>
    </Card>
  )
}

export default function MonitoringPage() {
  const { selected } = useDevices()
  const [win, setWin] = useState<Win>('1h')
  const threshold = useSoilThreshold(selected?.id)
  if (!selected) return <EmptyState title="Seleccione un dispositivo" />
  return (
    <div className="space-y-5">
      <PageHeader title="Monitorización" subtitle="Las cinco variables medidas del jardín, con calidad de lectura, tendencia y estadísticas de la ventana elegida. Un dato inválido se muestra como N/D, nunca como cero."
        actions={<Segmented<Win> label="Ventana de tiempo" value={win} onChange={setWin} options={[{ value: '1h', label: '1 h' }, { value: '6h', label: '6 h' }, { value: '24h', label: '24 h' }]} />} />
      <div className={cn('grid gap-4')}>
        {VARIABLE_KEYS.map((k) => <VariablePanel key={k} id={selected.id} k={k} win={win} threshold={threshold} />)}
      </div>
    </div>
  )
}
