import { useMemo, useState } from 'react'
import { BarsChart, type BarDatum } from '@/components/charts/BarsChart'
import { PageHeader } from '@/components/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { useWindowRange } from '@/hooks/useRange'
import { useSoilThreshold } from '@/hooks/queries'
import { chooseBucketS, previousRange, toPoints } from '@/lib/analytics/history'
import {
  compareCycleSummaries, dailyFrequency, durationDistribution, humidityVariations, summarizeCycles, summarizeHumidity,
} from '@/lib/analytics/irrigation'
import { fmtDateTime, fmtDuration, fmtNumber } from '@/lib/format'
import { service } from '@/services'
import { useQuery } from '@tanstack/react-query'
import { useIrrigationCycles } from './useIrrigationData'

const DAY = 86_400_000
const WINDOWS = [
  { value: '24h', label: '24 h', ms: DAY },
  { value: '7d', label: '7 días', ms: 7 * DAY },
  { value: '30d', label: '30 días', ms: 30 * DAY },
  { value: '90d', label: '90 días', ms: 90 * DAY },
] as const
type WindowKey = (typeof WINDOWS)[number]['value']
const dayLabel = (d: string) => new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const signed = (v: number, d = 0) => `${v >= 0 ? '+' : '−'}${fmtNumber(Math.abs(v), d)}`

export default function IrrigationPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const sim = selected?.simulated ?? false
  const [win, setWin] = useState<WindowKey>('7d')
  const ms = WINDOWS.find((w) => w.value === win)!.ms
  const range = useWindowRange(ms)
  const prev = useMemo(() => previousRange(range.from, range.to), [range])
  const threshold = useSoilThreshold(id)

  const cur = useIrrigationCycles(id, range, sim)
  const old = useIrrigationCycles(id, prev, sim)

  // humedad del suelo: serie agregada con el intervalo más fino que respeta el tope de puntos (≤ 4900)
  const bucketS = chooseBucketS(ms, 4900, 30)
  const soil = useQuery({
    queryKey: ['irrigation-soil', id, range.from, range.to, bucketS],
    queryFn: () => service.getSeries(id!, 'humedad_suelo', { from: range.from, to: range.to, bucketS }),
    enabled: !!id,
    staleTime: 60_000,
  })

  const fromMs = Date.parse(range.from)
  const toMs = Date.parse(range.to)
  const complete = useMemo(() => cur.cycles?.complete ?? [], [cur.cycles])
  const daily = useMemo(() => dailyFrequency(complete, fromMs, toMs), [complete, fromMs, toMs])
  const dist = useMemo(() => durationDistribution(complete), [complete])
  const summary = useMemo(() => summarizeCycles(complete, ms), [complete, ms])
  const comparison = useMemo(() => (old.cycles ? compareCycleSummaries(summary, summarizeCycles(old.cycles.complete, ms)) : null), [summary, old.cycles, ms])
  const hum = useMemo(() => humidityVariations(complete, toPoints(soil.data), bucketS), [complete, soil.data, bucketS])
  const humSummary = useMemo(() => summarizeHumidity(hum), [hum])
  const latest = useMemo(() => [...complete].sort((a, b) => b.endMs - a.endMs), [complete])

  if (!selected) return <EmptyState title="Seleccione un dispositivo" />

  const dailyBars: BarDatum[] = daily.map((d) => ({ label: dayLabel(d.day), value: d.cycles, detail: `${fmtDuration(d.runtimeS)} activa · ≈ ${fmtNumber(d.nominalL, 2)} L nominales` }))
  const distBars: BarDatum[] = dist.bins.map((b) => ({ label: b.label, value: b.count }))
  const perCycle: BarDatum[] = latest.slice(0, 40).reverse().map((c) => ({ label: fmtDateTime(new Date(c.endMs).toISOString()), value: c.durationS, detail: `≈ ${fmtNumber(c.nominalL, 3)} L nominales` }))
  const incomplete = (cur.cycles?.incomplete ?? 0) + (cur.cycles?.withoutDuration ?? 0)

  const body = () => {
    if (cur.isLoading) return <Skeleton className="h-72 w-full" />
    if (cur.error) return <ErrorState error={cur.error} onRetry={() => void cur.refetch()} />
    if (!complete.length) return <EmptyState title="Sin ciclos de riego con duración en este período">{incomplete ? `Hay ${incomplete} evento(s) de bomba sin duración derivable.` : 'No se registraron ciclos entre estas fechas. Pruebe una ventana más amplia.'}</EmptyState>
    return (
      <div className="space-y-5">
        <section aria-label="Resumen de ciclos" className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="irrigation-kpis">
          {[
            ['Ciclos con duración', summary.cycles.toLocaleString('es-CO')],
            ['Frecuencia', summary.perDay === null ? 'N/D' : `${fmtNumber(summary.perDay, 1)} / día`],
            ['Bomba activa', fmtDuration(summary.runtimeS)],
            ['Duración mediana', dist.stats ? fmtDuration(dist.stats.median) : 'N/D'],
            ['Agua nominal', `≈ ${fmtNumber(summary.nominalL, 2)} L`],
          ].map(([k, v]) => (
            <Card key={k} className="p-4"><p className="text-xs text-ink-2">{k}</p><p className="mt-1 text-xl font-semibold tabular text-ink">{v}</p></Card>
          ))}
        </section>

        <Card>
          <CardHeader title="Frecuencia diaria" subtitle="Ciclos por día (hora de Bogotá). Un día en cero es un dato; la ausencia de telemetría se mide en Análisis → Cobertura." />
          <CardBody><BarsChart data={dailyBars} color="var(--jd-water)" unit="ciclos" height={220} label="Ciclos de riego por día" /></CardBody>
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Distribución de duraciones" subtitle="Duración observada de cada ciclo (± un intervalo de muestreo)." />
            <CardBody>
              <BarsChart data={distBars} color="var(--jd-green-700)" unit="ciclos" height={220} label="Distribución de la duración de los ciclos" />
              {dist.stats && (
                <dl className="mt-2 grid grid-cols-4 gap-2 text-xs" data-testid="duration-stats">
                  {[['Mín.', dist.stats.min], ['Mediana', dist.stats.median], ['P90', dist.stats.p90], ['Máx.', dist.stats.max]].map(([k, v]) => (
                    <div key={k as string}><dt className="text-ink-2">{k}</dt><dd className="font-semibold tabular text-ink">{fmtDuration(v as number)}</dd></div>
                  ))}
                </dl>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Comparación con el período anterior" subtitle={`${fmtDateTime(prev.from)} → ${fmtDateTime(prev.to)}`} />
            <CardBody>
              {old.isLoading || !comparison ? <Skeleton className="h-40 w-full" /> : (
                <div className="overflow-x-auto scroll-thin"><table className="w-full text-sm" data-testid="cycle-compare">
                  <caption className="sr-only">Ciclos de riego: período actual frente al anterior</caption>
                  <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Medida</th><th className="pr-3 text-right font-medium">Actual</th><th className="pr-3 text-right font-medium">Anterior</th><th className="text-right font-medium">Diferencia</th></tr></thead>
                  <tbody className="divide-y divide-line tabular">
                    <tr><td className="py-2 pr-3">Ciclos</td><td className="pr-3 text-right">{comparison.a.cycles}</td><td className="pr-3 text-right text-ink-2">{comparison.b.cycles}</td><td className="text-right font-medium">{signed(comparison.dCycles)}</td></tr>
                    <tr><td className="py-2 pr-3">Bomba activa</td><td className="pr-3 text-right">{fmtDuration(comparison.a.runtimeS)}</td><td className="pr-3 text-right text-ink-2">{fmtDuration(comparison.b.runtimeS)}</td><td className="text-right font-medium">{signed(comparison.dRuntimeS)} s</td></tr>
                    <tr><td className="py-2 pr-3">Duración media</td><td className="pr-3 text-right">{comparison.a.meanS === null ? 'N/D' : fmtDuration(comparison.a.meanS)}</td><td className="pr-3 text-right text-ink-2">{comparison.b.meanS === null ? 'N/D' : fmtDuration(comparison.b.meanS)}</td><td className="text-right font-medium">{comparison.dMeanS === null ? 'N/D' : `${signed(comparison.dMeanS, 1)} s`}</td></tr>
                    <tr><td className="py-2 pr-3">Agua nominal</td><td className="pr-3 text-right">≈ {fmtNumber(comparison.a.nominalL, 2)} L</td><td className="pr-3 text-right text-ink-2">≈ {fmtNumber(comparison.b.nominalL, 2)} L</td><td className="text-right font-medium">{signed(comparison.dNominalL, 2)} L</td></tr>
                  </tbody>
                </table></div>
              )}
              {old.cycles && old.cycles.complete.length === 0 && <p className="mt-2 text-xs text-warn">El período anterior no tiene ciclos con duración: la comparación no es concluyente.</p>}
            </CardBody>
          </Card>
        </div>

        <Card>
          <CardHeader title="Comparación entre ciclos" subtitle={`Duración de los ${Math.min(40, latest.length)} ciclos más recientes`} />
          <CardBody><BarsChart data={perCycle} color="var(--jd-green-700)" unit="s" height={200} label="Duración de cada ciclo reciente" /></CardBody>
        </Card>

        <Card>
          <CardHeader title="Variación de la humedad del suelo por ciclo" subtitle={`Indicador relativo (%). Antes = último intervalo previo al arranque; después = primer intervalo ≥ 60 s tras la parada. Resolución: ${bucketS >= 60 ? `${bucketS / 60} min` : `${bucketS} s`}.`} />
          <CardBody>
            {soil.isLoading ? <Skeleton className="h-24 w-full" /> : soil.error ? <ErrorState error={soil.error} onRetry={() => void soil.refetch()} /> : (
              <>
                <p className="text-sm text-ink" data-testid="humidity-summary">
                  {humSummary.n === 0 ? 'Ningún ciclo tiene lecturas de humedad cercanas antes y después: no se puede calcular la variación.'
                    : <>Variación media: <b className="tabular">{signed(humSummary.mean ?? 0, 1)} pp</b> en {humSummary.n} de {hum.length} ciclos con datos; la humedad subió en {humSummary.rising} ({fmtNumber((humSummary.share ?? 0) * 100, 0)} %). {threshold === null ? 'Umbral no disponible.' : `Umbral configurado: ${threshold} %.`}</>}
                </p>
                {bucketS > 300 && <p className="mt-1 text-xs text-warn">Con intervalos de {bucketS / 60} min varios ciclos comparten intervalo: lea la variación como tendencia, no como el efecto de un ciclo concreto.</p>}
                <div className="mt-3 overflow-x-auto scroll-thin"><table className="w-full min-w-[34rem] text-sm" data-testid="cycle-table">
                  <caption className="sr-only">Ciclos recientes con la variación de humedad</caption>
                  <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Parada</th><th className="pr-3 text-right font-medium">Duración</th><th className="pr-3 text-right font-medium">Agua nominal</th><th className="pr-3 text-right font-medium">Antes</th><th className="pr-3 text-right font-medium">Después</th><th className="text-right font-medium">Variación</th></tr></thead>
                  <tbody className="divide-y divide-line tabular">
                    {latest.slice(0, 15).map((c) => {
                      const h = hum.find((x) => x.cycleId === c.id)
                      return (
                        <tr key={c.id}>
                          <td className="py-2 pr-3 text-ink">{fmtDateTime(new Date(c.endMs).toISOString())}</td>
                          <td className="pr-3 text-right text-ink">{fmtDuration(c.durationS)}</td>
                          <td className="pr-3 text-right text-ink-2">≈ {fmtNumber(c.nominalL, 3)} L</td>
                          <td className="pr-3 text-right text-ink-2">{h?.before == null ? 'N/D' : `${fmtNumber(h.before, 1)} %`}</td>
                          <td className="pr-3 text-right text-ink-2">{h?.after == null ? 'N/D' : `${fmtNumber(h.after, 1)} %`}</td>
                          <td className="text-right font-medium text-ink">{h?.deltaPp == null ? 'N/D' : `${signed(h.deltaPp, 1)} pp`}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table></div>
              </>
            )}
          </CardBody>
        </Card>

        <p className="text-xs text-ink-2">Duraciones derivadas de las marcas de tiempo de dos muestras consecutivas (no hay temporizador independiente del actuador ni caudalímetro): el agua es nominal (240 L/h), no medida.{incomplete ? ` ${incomplete} evento(s) de bomba sin parada o sin duración no se incluyen.` : ''}{cur.truncated ? ` Se analizaron ${cur.data?.items.length.toLocaleString('es-CO')} de ${cur.totalEvents.toLocaleString('es-CO')} eventos (tope de consulta): reduzca la ventana.` : ''}</p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Análisis de riego" subtitle="Frecuencia, duración, comparación entre ciclos y variación de humedad. Se construye con los eventos de la bomba (paginados) y series agregadas: sin límite de 2 h." />
      <Card>
        <CardBody className="flex flex-wrap items-end justify-between gap-4 pt-5">
          <Segmented<WindowKey> label="Ventana" value={win} onChange={setWin} options={WINDOWS.map((w) => ({ value: w.value, label: w.label }))} />
          <p className="text-xs text-ink-2" data-testid="irrigation-origin">{sim ? <span className="font-medium text-sim">Datos SIMULADOS · </span> : null}{fmtDateTime(range.from)} → {fmtDateTime(range.to)}</p>
        </CardBody>
      </Card>
      {body()}
    </div>
  )
}
