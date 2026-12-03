import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Download, Droplets, Timer, Waves } from 'lucide-react'
import { useMemo, useState } from 'react'
import { TimeSeriesChart } from '@/components/charts/TimeSeriesChart'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { useSeries, useSummary } from '@/hooks/queries'
import { PRESETS, useDebounced, usePresetRange, type Preset } from '@/hooks/useRange'
import { useToast } from '@/hooks/useToast'
import { fmtDateTime, fmtDuration, fmtNumber, VARIABLE_KEYS, VARIABLES } from '@/lib/format'
import { service } from '@/services'
import { errorMessage } from '@/services/http'
import { TIMESTAMP_SOURCE_LABEL, telemetryKey, type VariableKey } from '@/types/api'

const PAGE = 15
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

export default function HistoryPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const { toast } = useToast()
  const [variable, setVariable] = useState<VariableKey>('humedad_suelo')
  const [preset, setPreset] = useState<Preset>('24h')
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [page, setPage] = useState(1)
  const [from, setFrom] = useState(() => toLocalInput(new Date(Date.now() - 24 * 3600_000)))
  const [to, setTo] = useState(() => toLocalInput(new Date()))
  const [exporting, setExporting] = useState(false)

  const presetRange = usePresetRange(preset === 'custom' ? '24h' : preset)
  const dFrom = useDebounced(from)
  const dTo = useDebounced(to)
  const range = useMemo(
    () => (preset === 'custom' ? { from: new Date(dFrom).toISOString(), to: new Date(dTo).toISOString() } : presetRange),
    [preset, dFrom, dTo, presetRange],
  )
  const invalidRange = preset === 'custom' && (!dFrom || !dTo || new Date(dFrom) >= new Date(dTo))
  const v = VARIABLES[variable]

  const series = useSeries(id, variable, range, 300)
  const summary = useSummary(id, range)
  const table = useQuery({
    queryKey: ['telemetry-page', id, range.from, range.to, page],
    queryFn: () => service.getTelemetryPage(id!, { ...range, page, pageSize: PAGE }),
    enabled: !!id && view === 'table' && !invalidRange,
    placeholderData: keepPreviousData,
  })

  const chart = useMemo(() => (series.data?.points ?? []).map((p) => ({ t: new Date(p.t).getTime(), v: p.avg, min: p.min, max: p.max })), [series.data])
  const st = summary.data?.variables[variable]
  const pump = summary.data?.pump

  if (!selected) return <EmptyState title="Seleccione un dispositivo" />

  const exportCsv = async () => {
    setExporting(true)
    try {
      const { blob, filename } = await service.exportCsv(selected.id, { ...range, resolutionS: undefined })
      const url = URL.createObjectURL(blob)
      const a = Object.assign(document.createElement('a'), { href: url, download: filename })
      document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url)
      toast({ tone: 'success', title: 'CSV generado', description: filename })
    } catch (e) {
      toast({ tone: 'error', title: 'No se pudo exportar', description: errorMessage(e) })
    } finally { setExporting(false) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Históricos y analítica" subtitle="Consultas agregadas en el servidor: el navegador nunca descarga todos los registros. Rangos grandes se resumen por intervalos."
        actions={<Button onClick={exportCsv} loading={exporting} disabled={invalidRange} data-testid="export-csv"><Download className="size-4" />Exportar CSV</Button>} />

      <Card>
        <CardBody className="grid gap-4 pt-5 md:grid-cols-[1fr_auto]">
          <div className="flex flex-wrap items-end gap-4">
            <Field label="Variable" htmlFor="variable">
              <Select id="variable" value={variable} onChange={(e) => { setVariable(e.target.value as VariableKey); setPage(1) }} className="min-w-56">
                {VARIABLE_KEYS.map((k) => <option key={k} value={k}>{VARIABLES[k].label} ({VARIABLES[k].unit})</option>)}
              </Select>
            </Field>
            {preset === 'custom' && (
              <>
                <Field label="Desde" htmlFor="from" error={invalidRange ? 'El inicio debe ser anterior al fin' : undefined}><Input id="from" type="datetime-local" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1) }} /></Field>
                <Field label="Hasta" htmlFor="to"><Input id="to" type="datetime-local" value={to} onChange={(e) => { setTo(e.target.value); setPage(1) }} /></Field>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Segmented<Preset> label="Período" value={preset} onChange={(p) => { setPreset(p); setPage(1) }}
              options={[...PRESETS.map((p) => ({ value: p.value as Preset, label: p.label })), { value: 'custom', label: 'Personalizado' }]} />
          </div>
        </CardBody>
      </Card>

      <section aria-label="Resumen del período" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'Promedio', val: st?.avg, icon: null },
          { label: 'Mínimo', val: st?.min, icon: null },
          { label: 'Máximo', val: st?.max, icon: null },
        ].map((x) => (
          <Card key={x.label} className="p-4" data-testid={`stat-${x.label}`}>
            <p className="text-xs text-ink-2">{x.label} · {v.short}</p>
            <p className="mt-1 text-2xl font-semibold tabular text-ink">{summary.isLoading ? <Skeleton className="h-7 w-16" /> : x.val == null ? <span className="text-ink-2">N/D</span> : <>{fmtNumber(x.val, v.digits)}<span className="ml-1 text-sm font-normal text-ink-2">{v.unit}</span></>}</p>
          </Card>
        ))}
        <Card className="p-4" data-testid="stat-cycles">
          <p className="flex items-center gap-1.5 text-xs text-ink-2"><Droplets className="size-3.5" />Ciclos de riego</p>
          <p className="mt-1 text-2xl font-semibold tabular text-ink">{summary.isLoading ? <Skeleton className="h-7 w-10" /> : pump ? pump.cycles : <span className="text-ink-2">N/D</span>}</p>
        </Card>
        <Card className="p-4" data-testid="stat-pump-time">
          <p className="flex items-center gap-1.5 text-xs text-ink-2"><Timer className="size-3.5" />Bomba activa</p>
          <p className="mt-1 text-2xl font-semibold tabular text-ink">{summary.isLoading ? <Skeleton className="h-7 w-16" /> : pump ? fmtDuration(pump.active_seconds) : <span className="text-ink-2">N/D</span>}</p>
          {pump && pump.active_seconds > 0 && (
            <p className="mt-1 flex items-start gap-1 text-[11px] text-ink-2" title={pump.note}><Waves className="mt-0.5 size-3 shrink-0" />≈ {fmtNumber(pump.estimated_water_l, 1)} L <span className="font-medium">(estimación, no medición)</span></p>
          )}
        </Card>
      </section>

      <Card>
        <CardHeader title={v.label} subtitle={summary.data ? `${summary.data.rows.toLocaleString('es-CO')} registros consolidados · ${fmtDateTime(range.from)} → ${fmtDateTime(range.to)}` : undefined}
          action={<Segmented<'chart' | 'table'> label="Vista" value={view} onChange={(x) => { setView(x); setPage(1) }} options={[{ value: 'chart', label: 'Gráfica' }, { value: 'table', label: 'Tabla' }]} />} />
        <CardBody>
          {invalidRange ? <EmptyState title="Rango no válido">El inicio debe ser anterior al fin.</EmptyState> : view === 'chart' ? (
            series.isLoading ? <Skeleton className="h-72 w-full" /> : series.error ? <ErrorState error={series.error} onRetry={() => void series.refetch()} /> : chart.length < 2 ? (
              <EmptyState title="Sin información en este período" icon={<Waves className="size-5" />}>No hay mediciones de {v.label.toLowerCase()} entre estas fechas. Pruebe un rango distinto.</EmptyState>
            ) : (
              <>
                <TimeSeriesChart data={chart} color={v.color} unit={v.unit} digits={v.digits} height={300} label={`${v.label}: serie histórica con promedio y rango mínimo-máximo`} spanMs={new Date(range.to).getTime() - new Date(range.from).getTime()}
                  domain={variable === 'humedad_suelo' || variable === 'iluminacion_pct' || variable === 'humedad_ambiente' ? [0, 100] : undefined} />
                <p className="mt-2 text-xs text-ink-2">Línea: promedio por intervalo de {series.data!.bucket_s >= 60 ? `${series.data!.bucket_s / 60} min` : `${series.data!.bucket_s} s`} · banda: mínimo–máximo.</p>
              </>
            )
          ) : table.isLoading ? <Skeleton className="h-72 w-full" /> : table.error ? <ErrorState error={table.error} onRetry={() => void table.refetch()} /> : !table.data?.items.length ? (
            <EmptyState title="Sin registros en este período" />
          ) : (
            <>
              <div className="overflow-x-auto scroll-thin">
                <table className="w-full min-w-[32rem] text-sm" data-testid="history-table">
                  <caption className="sr-only">Registros de {v.label}</caption>
                  <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Medición</th><th className="pr-3 font-medium">Recepción</th><th className="pr-3 text-right font-medium">{v.short} ({v.unit})</th><th className="font-medium">Origen</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {table.data.items.map((r) => (
                      <tr key={telemetryKey(r)}>
                        <td className="py-2 pr-3 tabular text-ink" title={TIMESTAMP_SOURCE_LABEL[r.timestamp_source]}>{r.recorded_at ? fmtDateTime(r.recorded_at) : <span className="text-ink-2">Sin hora UTC</span>}</td>
                        <td className="pr-3 tabular text-ink-2">{fmtDateTime(r.received_at)}</td>
                        <td className="pr-3 text-right tabular text-ink">{fmtNumber(r[variable], v.digits)}</td>
                        <td className="text-ink-2">{r.simulated ? 'Simulado' : 'Real'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm text-ink-2">
                <span>Página {table.data.page} de {Math.max(1, Math.ceil(table.data.total / PAGE))} · {table.data.total.toLocaleString('es-CO')} registros</span>
                <span className="flex gap-2">
                  <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
                  <Button size="sm" disabled={page * PAGE >= table.data.total} onClick={() => setPage((p) => p + 1)}>Siguiente</Button>
                </span>
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  )
}
