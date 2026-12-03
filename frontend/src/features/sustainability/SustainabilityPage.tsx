import { Droplets, Info } from 'lucide-react'
import { useMemo, useState } from 'react'
import { BarsChart, type BarDatum } from '@/components/charts/BarsChart'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useAnalysisSeries } from '@/features/analysis/useAnalysisData'
import { useIrrigationCycles } from '@/features/irrigation/useIrrigationData'
import { useDevices } from '@/hooks/useDevices'
import { useWindowRange } from '@/hooks/useRange'
import { temporalCoverage } from '@/lib/analytics/history'
import { dailyFrequency } from '@/lib/analytics/irrigation'
import { buildSustainability, weekLabel, type CoverageLevel } from '@/lib/analytics/sustainability'
import { fmtDateTime, fmtDuration, fmtNumber } from '@/lib/format'

const DAY = 86_400_000
const WINDOWS = [
  { value: '7d', label: '7 días', ms: 7 * DAY },
  { value: '30d', label: '30 días', ms: 30 * DAY },
  { value: '90d', label: '90 días', ms: 90 * DAY },
] as const
type WindowKey = (typeof WINDOWS)[number]['value']
const dayLabel = (d: string) => new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const LEVEL: Record<CoverageLevel, { label: string; tone: string }> = {
  alta: { label: 'Cobertura alta', tone: 'ok' }, media: { label: 'Cobertura media', tone: 'warn' }, baja: { label: 'Cobertura baja', tone: 'danger' }, sin_datos: { label: 'Sin datos', tone: 'neutral' },
}

export default function SustainabilityPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const sim = selected?.simulated ?? false
  const [win, setWin] = useState<WindowKey>('7d')
  const ms = WINDOWS.find((w) => w.value === win)!.ms
  const range = useWindowRange(ms)
  const fromMs = Date.parse(range.from)
  const toMs = Date.parse(range.to)

  const ev = useIrrigationCycles(id, range, sim)
  const tel = useAnalysisSeries(id, range, ['humedad_suelo'])

  const model = useMemo(() => {
    if (!ev.cycles) return null
    const daily = dailyFrequency(ev.cycles.complete, fromMs, toMs)
    const cov = temporalCoverage(tel.points.humedad_suelo, fromMs, toMs, tel.bucketS)
    return buildSustainability(ev.cycles, daily, cov, { simulated: sim })
  }, [ev.cycles, tel.points, tel.bucketS, fromMs, toMs, sim])

  if (!selected) return <EmptyState title="Seleccione un dispositivo" />

  const dailyBars: BarDatum[] = (model?.daily ?? []).map((d) => ({ label: dayLabel(d.day), value: d.nominalL, detail: `${d.cycles} ciclo(s) · ${fmtDuration(d.runtimeS)} activa` }))
  const weeklyBars: BarDatum[] = (model?.weekly ?? []).map((w) => ({ label: weekLabel(w.weekStart), value: w.nominalL, muted: w.partial, detail: `${w.cycles} ciclo(s) · ${w.days} de 7 días en el rango${w.partial ? ' (semana parcial)' : ''}` }))
  const loading = ev.isLoading || tel.loading
  const error = ev.error ?? tel.error

  return (
    <div className="space-y-5">
      <PageHeader title="Sostenibilidad: agua nominal" subtitle="Consumo estimado de agua por día y por semana a partir de los ciclos de bomba observados, con la cobertura de datos y las limitaciones a la vista. No es una medición." />
      <Card>
        <CardBody className="flex flex-wrap items-end justify-between gap-4 pt-5">
          <Segmented<WindowKey> label="Ventana" value={win} onChange={setWin} options={WINDOWS.map((w) => ({ value: w.value, label: w.label }))} />
          <p className="text-xs text-ink-2" data-testid="sustain-origin">{sim ? <span className="font-medium text-sim">Datos SIMULADOS · </span> : null}{fmtDateTime(range.from)} → {fmtDateTime(range.to)}</p>
        </CardBody>
      </Card>

      {loading ? <Skeleton className="h-72 w-full" /> : error ? <ErrorState error={error} onRetry={() => { void ev.refetch(); tel.refetch() }} /> : !model ? null : (
        <>
          <section aria-label="Consumo nominal" className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="sustain-kpis">
            <Card className="p-4"><p className="flex items-center gap-1.5 text-xs text-ink-2"><Droplets className="size-3.5" />Agua nominal total</p><p className="mt-1 text-2xl font-semibold tabular text-ink" data-testid="sustain-total">≈ {fmtNumber(model.totalNominalL, 2)} L</p><p className="mt-1 text-[11px] text-ink-2">estimación, no medición</p></Card>
            <Card className="p-4"><p className="text-xs text-ink-2">Promedio diario</p><p className="mt-1 text-2xl font-semibold tabular text-ink">{model.meanDailyL === null ? 'N/D' : `≈ ${fmtNumber(model.meanDailyL, 2)} L`}</p><p className="mt-1 text-[11px] text-ink-2">incluye días sin riego</p></Card>
            <Card className="p-4"><p className="text-xs text-ink-2">Día de mayor consumo</p><p className="mt-1 text-2xl font-semibold tabular text-ink">{model.maxDay && model.maxDay.nominalL > 0 ? `≈ ${fmtNumber(model.maxDay.nominalL, 2)} L` : 'N/D'}</p><p className="mt-1 text-[11px] text-ink-2">{model.maxDay && model.maxDay.nominalL > 0 ? dayLabel(model.maxDay.day) : 'sin riegos'}</p></Card>
            <Card className="p-4"><p className="text-xs text-ink-2">Ciclos con duración</p><p className="mt-1 text-2xl font-semibold tabular text-ink">{model.cycles}</p><p className="mt-1 text-[11px] text-ink-2">{fmtDuration(model.totalRuntimeS)} de bomba activa</p></Card>
          </section>

          <Card data-testid="sustain-coverage" data-level={model.coverage.level}>
            <CardHeader title="Cobertura de los datos" action={<Badge tone={LEVEL[model.coverage.level].tone as 'ok'}>{LEVEL[model.coverage.level].label}</Badge>} subtitle="Qué parte del rango sustenta la estimación." />
            <CardBody>
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-ink-2">Telemetría presente</dt><dd className="font-semibold tabular text-ink">{model.coverage.telemetry === null ? 'N/D' : `${fmtNumber(model.coverage.telemetry * 100, 1)} %`}</dd></div>
                <div><dt className="text-xs text-ink-2">Ciclos con duración</dt><dd className="font-semibold tabular text-ink">{model.coverage.cycleCompleteness === null ? 'Sin ciclos' : `${fmtNumber(model.coverage.cycleCompleteness * 100, 0)} %`}</dd></div>
                <div><dt className="text-xs text-ink-2">Ciclos sin parada / sin duración</dt><dd className="font-semibold tabular text-ink">{model.coverage.incomplete} / {model.coverage.withoutDuration}</dd></div>
                <div><dt className="text-xs text-ink-2">Hueco de datos más largo</dt><dd className="font-semibold tabular text-ink">{model.coverage.longestGapMs ? fmtDuration(model.coverage.longestGapMs / 1000) : 'Ninguno'}</dd></div>
              </dl>
              {ev.truncated && <p className="mt-2 text-xs text-warn">Se analizaron {ev.data?.items.length.toLocaleString('es-CO')} de {ev.totalEvents.toLocaleString('es-CO')} eventos (tope de consulta): el total está subestimado. Reduzca la ventana.</p>}
            </CardBody>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card><CardHeader title="Consumo nominal diario" subtitle="Litros estimados por día (hora de Bogotá)" /><CardBody><BarsChart data={dailyBars} color="var(--jd-water)" unit="L" digits={2} height={240} label="Litros nominales por día" /></CardBody></Card>
            <Card><CardHeader title="Consumo nominal semanal" subtitle="Semanas de lunes a domingo; la tenue es parcial" /><CardBody><BarsChart data={weeklyBars} color="var(--jd-water)" unit="L" digits={2} height={240} label="Litros nominales por semana" /></CardBody></Card>
          </div>

          <Card>
            <CardHeader title="Detalle semanal" />
            <CardBody>
              <div className="overflow-x-auto scroll-thin"><table className="w-full min-w-[28rem] text-sm" data-testid="weekly-table">
                <caption className="sr-only">Consumo nominal por semana</caption>
                <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Semana</th><th className="pr-3 text-right font-medium">Días</th><th className="pr-3 text-right font-medium">Ciclos</th><th className="pr-3 text-right font-medium">Bomba activa</th><th className="text-right font-medium">Agua nominal</th></tr></thead>
                <tbody className="divide-y divide-line tabular">
                  {model.weekly.map((w) => (
                    <tr key={w.weekStart}><td className="py-2 pr-3 text-ink">{weekLabel(w.weekStart)}{w.partial && <span className="ml-2 text-xs text-ink-2">(parcial)</span>}</td><td className="pr-3 text-right text-ink-2">{w.days}</td><td className="pr-3 text-right text-ink">{w.cycles}</td><td className="pr-3 text-right text-ink">{fmtDuration(w.runtimeS)}</td><td className="text-right font-medium text-ink">≈ {fmtNumber(w.nominalL, 2)} L</td></tr>
                  ))}
                </tbody>
              </table></div>
            </CardBody>
          </Card>

          <Card className="border-warn/40" data-testid="sustain-limits">
            <CardHeader icon={<Info className="size-4" />} title="Limitaciones" subtitle="Léalas antes de citar estas cifras." />
            <CardBody><ul className="list-disc space-y-1 pl-5 text-sm text-ink">{model.limitations.map((l) => <li key={l}>{l}</li>)}</ul></CardBody>
          </Card>
        </>
      )}
    </div>
  )
}
