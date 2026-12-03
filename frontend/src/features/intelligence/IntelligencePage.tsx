import { Droplets, Lightbulb, Sparkles, TrendingDown } from 'lucide-react'
import { useMemo } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { DataOriginBadge } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { TimeSeriesChart } from '@/components/charts/TimeSeriesChart'
import { useDevices } from '@/hooks/useDevices'
import { useConfig, useRecentTelemetry, useSoilThreshold, useStatus } from '@/hooks/queries'
import { reconstructCycles, type Cycle } from '@/lib/analytics/cycles'
import { predictThresholdCrossing } from '@/lib/analytics/prediction'
import { generateRecommendations, type Recommendation } from '@/lib/analytics/recommendations'
import { splitByOrigin, toSamples } from '@/lib/analytics/samples'
import { NOMINAL_FLOW_L_PER_H, summarizeWater } from '@/lib/analytics/water'
import { fmtDateTime, fmtDuration, fmtNumber } from '@/lib/format'

const SEV = { critical: { tone: 'danger', label: 'Crítica' }, warning: { tone: 'warn', label: 'Advertencia' }, info: { tone: 'neutral', label: 'Información' } } as const
const CYCLE_LABEL: Record<Cycle['status'], { tone: 'ok' | 'warn' | 'water'; label: string }> = {
  completo: { tone: 'ok', label: 'Completo' }, incompleto: { tone: 'warn', label: 'Incompleto' }, activo: { tone: 'water', label: 'Activo' },
}

function RecommendationItem({ r }: { r: Recommendation }) {
  const sev = SEV[r.severity]
  return (
    <li className="rounded-xl border border-line p-4" data-testid={`rec-${r.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={sev.tone}>{sev.label}</Badge>
        <Badge tone="outline">{r.kind === 'hipotesis' ? 'Hipótesis · requiere comprobación' : 'Observación'}</Badge>
        <span className="font-mono text-xs text-ink-2">{r.rule}</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold text-ink">{r.title}</h3>
      <p className="mt-1 text-sm text-ink-2">{r.description}</p>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-brand">Evidencia y acción sugerida</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">{r.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
        <p className="mt-2 text-ink"><span className="font-medium">Acción sugerida:</span> {r.action}</p>
        <p className="mt-1 text-xs text-ink-2">Detectada: {fmtDateTime(new Date(r.detectedAt).toISOString())}</p>
      </details>
    </li>
  )
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-4 py-3">
      <p className="text-xs text-ink-2">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold text-ink">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-2">{hint}</p>}
    </div>
  )
}

export default function IntelligencePage() {
  const { selected } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const tel = useRecentTelemetry(id)
  const config = useConfig(id)
  const soilThreshold = useSoilThreshold(id)
  const lightThreshold = (config.data?.applied ?? config.data?.desired)?.umbral_iluminacion_pct ?? 3
  const simulated = status.data?.simulated ?? selected?.simulated ?? false
  const nowMs = tel.dataUpdatedAt || 0

  const analysis = useMemo(() => {
    if (!tel.data || !status.data) return null
    // un solo origen: el del dispositivo seleccionado (real y simulado jamás se mezclan)
    const split = splitByOrigin(toSamples(tel.data.items))
    const samples = simulated ? split.simulated : split.real
    const cycles = reconstructCycles(samples, { soilThreshold, nowMs })
    const prediction = predictThresholdCrossing(samples, { threshold: soilThreshold, nowMs })
    const recs = generateRecommendations({
      nowMs, connection: status.data.connection, stale: status.data.stale, telemetry: status.data.telemetry, soilThreshold, lightThreshold, prediction, cycles, samples,
    })
    const chart = samples.filter((s) => s.soil !== null).map((s) => ({ t: s.t, v: s.soil }))
    return { samples, cycles, prediction, recs, chart, water: summarizeWater(cycles) }
  }, [tel.data, status.data, simulated, soilThreshold, lightThreshold, nowMs])

  if (!selected) return <EmptyState title="Sin dispositivo seleccionado">Seleccione un dispositivo para ver su análisis.</EmptyState>
  if (tel.error) return <ErrorState error={tel.error} onRetry={() => void tel.refetch()} title="No se pudo cargar la telemetría reciente" />
  if (!analysis) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-72" /><Skeleton className="h-48" /></div>

  const { samples, cycles, prediction, recs, chart, water } = analysis
  const first = samples[0]
  const last = samples[samples.length - 1]
  const completos = cycles.filter((c) => c.status === 'completo')

  return (
    <div className="space-y-6">
      <PageHeader
        title="Centro de inteligencia"
        subtitle="Análisis determinista y explicable sobre la telemetría reciente: reglas, tendencias y ciclos observados. No usa IA externa y no ejecuta órdenes sobre la bomba."
        actions={<DataOriginBadge simulated={simulated} />}
      />
      <p className="-mt-3 text-xs text-ink-2" data-testid="coverage">
        Base del análisis: {samples.length} mediciones{first && last ? ` entre ${fmtDateTime(new Date(first.t).toISOString())} y ${fmtDateTime(new Date(last.t).toISOString())}` : ''} (máximo 500, las más recientes de las últimas 2 h).
      </p>

      <Card>
        <CardHeader title="Recomendaciones" subtitle="Generadas por reglas con evidencia; se distinguen observaciones de hipótesis." icon={<Sparkles className="size-4" />} />
        <CardBody>
          {recs.length === 0 ? (
            <EmptyState icon={<Lightbulb className="size-5" />} title="Sin recomendaciones activas">Ninguna regla se cumple con los datos recientes. Esto no certifica la salud de la planta.</EmptyState>
          ) : (
            <ul className="grid gap-3 lg:grid-cols-2" data-testid="recommendations">{recs.map((r) => <RecommendationItem key={r.id} r={r} />)}</ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Humedad del suelo y próximo cruce del umbral" subtitle={`Indicador relativo derivado del ADC (no es humedad volumétrica) · umbral configurado ${fmtNumber(soilThreshold, 0)} %`} icon={<TrendingDown className="size-4" />} />
        <CardBody className="space-y-3">
          {chart.length < 2 ? (
            <EmptyState title="Sin datos suficientes para graficar">Aún no hay mediciones válidas de humedad en las últimas 2 h.</EmptyState>
          ) : (
            <TimeSeriesChart data={chart} color="var(--jd-green-500)" unit="%" domain={[0, 100]} label="Humedad del suelo con proyección discontinua hacia el umbral" threshold={{ value: soilThreshold, label: `Umbral ${fmtNumber(soilThreshold, 0)} %` }} projection={prediction.line} />
          )}
          <div className="rounded-xl bg-surface-2 p-3 text-sm" data-testid="prediction" data-status={prediction.status}>
            <p className="font-medium text-ink">{prediction.status === 'ok' ? 'Estimación disponible' : 'Sin predicción'}</p>
            <p className="mt-1 text-ink-2">{prediction.message}</p>
            {prediction.slopePerH !== null && <p className="mt-1 text-xs text-ink-2">Pendiente {fmtNumber(prediction.slopePerH, 2)} pp/h · {prediction.samplesUsed} mediciones · {Math.round(prediction.spanS / 60)} min{prediction.r2 !== null ? ` · ajuste lineal R² ${fmtNumber(prediction.r2, 2)} (descriptivo, no es una probabilidad)` : ''}</p>}
            {prediction.etaMs !== null && <p className="mt-1 text-xs text-ink-2">Referencia aproximada: {fmtDateTime(new Date(prediction.etaMs).toISOString())} (extrapolación lineal, no una hora garantizada).</p>}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Ciclos de riego observados y agua nominal" subtitle="Reconstruidos con las transiciones de la bomba reportadas por el dispositivo." icon={<Droplets className="size-4" />} />
        <CardBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="water-kpis">
            <Kpi label="Ciclos completos" value={String(completos.length)} hint={`${cycles.length} observados en total`} />
            <Kpi label="Funcionamiento acumulado" value={water.cyclesCounted ? fmtDuration(water.runtimeS) : '—'} hint="Sólo ciclos con duración conocida" />
            <Kpi label="Volumen nominal estimado" value={water.cyclesCounted ? `${fmtNumber(water.volumeL, 2)} L` : '—'} hint={`Caudal nominal ${NOMINAL_FLOW_L_PER_H} L/h · no es una medición`} />
            <Kpi label="Cobertura del cálculo" value={water.coverage === null ? '—' : `${Math.round(water.coverage * 100)} %`} hint={`${water.cyclesExcluded} ciclo(s) excluidos por duración desconocida`} />
          </div>
          {cycles.length === 0 ? (
            <EmptyState title="Sin ciclos de riego en la ventana">No se observaron transiciones de la bomba en los datos recientes.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm" data-testid="cycles-table">
                <thead className="text-xs uppercase tracking-wide text-ink-2">
                  <tr><th className="pb-2 pr-3 font-medium">Inicio</th><th className="font-medium">Estado</th><th className="font-medium">Duración</th><th className="font-medium">Humedad antes → después</th><th className="font-medium">Volumen nominal</th><th className="font-medium">Arranque / parada</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {[...cycles].reverse().slice(0, 15).map((c) => (
                    <tr key={c.id} className="align-top">
                      <td className="py-2 pr-3 tabular">{c.startMs ? fmtDateTime(new Date(c.startMs).toISOString()) : 'No observado'}</td>
                      <td><Badge tone={CYCLE_LABEL[c.status].tone}>{CYCLE_LABEL[c.status].label}</Badge></td>
                      <td className="tabular">{c.durationS === null ? 'Desconocida' : `${fmtNumber(c.durationS, 0)} s ± ${fmtNumber(c.uncertaintyS, 0)}`}</td>
                      <td className="tabular">{c.soilBefore === null || c.soilAfter === null ? 'N/D' : `${fmtNumber(c.soilBefore)} → ${fmtNumber(c.soilAfter)} % (${c.soilDeltaPp !== null && c.soilDeltaPp >= 0 ? '+' : ''}${fmtNumber(c.soilDeltaPp)} pp)`}</td>
                      <td className="tabular">{c.nominalVolumeL === null ? 'N/D' : `${fmtNumber(c.nominalVolumeL, 2)} L`}</td>
                      <td className="text-xs text-ink-2">{c.startCause}{c.stopCause ? ` · ${c.stopCause.text} (inferida)` : ''}{c.notes.length ? ` · ${c.notes.join('; ')}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Metodología y limitaciones" />
        <CardBody>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-2">
            <li><span className="text-ink">Predicción:</span> regresión lineal por mínimos cuadrados sobre el tiempo real de la última sesión de arranque; exige ≥ 12 mediciones y ≥ 15 min, excluye el riego y los 120 s siguientes, rechaza datos de más de 120 s y no informa cruces a más de 6 h.</li>
            <li><span className="text-ink">Ciclos:</span> sólo «completos» si se observan arranque y parada sin huecos ni reinicios; la duración tiene una incertidumbre de ± un intervalo de muestreo. La causa del arranque es el modo reportado; la de parada siempre es una inferencia.</li>
            <li><span className="text-ink">Agua:</span> volumen nominal = duración × {NOMINAL_FLOW_L_PER_H} L/h ÷ 3600. No hay caudalímetro: no es volumen medido y no se afirma ahorro alguno.</li>
            <li><span className="text-ink">Humedad:</span> porcentaje relativo calibrado desde el ADC; no es humedad volumétrica ni indica salud biológica de la planta.</li>
            <li><span className="text-ink">Recomendaciones:</span> una hipótesis no es un diagnóstico y una correlación no es causalidad. El firmware conserva la autoridad sobre la bomba.</li>
          </ul>
        </CardBody>
      </Card>
    </div>
  )
}
