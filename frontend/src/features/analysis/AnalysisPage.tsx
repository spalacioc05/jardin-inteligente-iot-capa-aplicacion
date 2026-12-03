import { useMemo, useState } from 'react'
import { CompareChart } from '@/components/charts/CompareChart'
import { CorrelationMatrix } from '@/components/charts/CorrelationMatrix'
import { HeatmapChart } from '@/components/charts/HeatmapChart'
import { ScatterPlot } from '@/components/charts/ScatterPlot'
import { PageHeader } from '@/components/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Field, Select } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { useWindowRange } from '@/hooks/useRange'
import {
  buildHeatmap, comparePeriods, correlationMatrix, coverageHeatmap, describeCorrelation, linearFit, overlayByElapsed, pairSeries, pearson,
  previousRange, temporalCoverage, type HeatmapMode,
} from '@/lib/analytics/history'
import { fmtDateTime, fmtDuration, fmtNumber, VARIABLE_KEYS, VARIABLES } from '@/lib/format'
import type { VariableKey } from '@/types/api'
import { useAnalysisSeries } from './useAnalysisData'

type Tab = 'calor' | 'dispersion' | 'correlacion' | 'comparar' | 'cobertura'
const DAY = 86_400_000
const WINDOWS = [
  { value: '24h', label: '24 h', ms: DAY },
  { value: '7d', label: '7 días', ms: 7 * DAY },
  { value: '30d', label: '30 días', ms: 30 * DAY },
  { value: '90d', label: '90 días', ms: 90 * DAY },
] as const
type WindowKey = (typeof WINDOWS)[number]['value']
const PCT: VariableKey[] = ['humedad_suelo', 'humedad_ambiente', 'iluminacion_pct']
const LABELS = Object.fromEntries(VARIABLE_KEYS.map((k) => [k, VARIABLES[k].short])) as Record<VariableKey, string>
const bucketText = (s: number) => (s >= 3600 ? `${s / 3600} h` : s >= 60 ? `${s / 60} min` : `${s} s`)

function VarSelect({ id, label, value, onChange }: { id: string; label: string; value: VariableKey; onChange: (v: VariableKey) => void }) {
  return (
    <Field label={label} htmlFor={id}>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value as VariableKey)} className="min-w-52">
        {VARIABLE_KEYS.map((k) => <option key={k} value={k}>{VARIABLES[k].label} ({VARIABLES[k].unit})</option>)}
      </Select>
    </Field>
  )
}

export default function AnalysisPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const [win, setWin] = useState<WindowKey>('7d')
  const [tab, setTab] = useState<Tab>('calor')
  const [variable, setVariable] = useState<VariableKey>('humedad_suelo')
  const [xVar, setXVar] = useState<VariableKey>('temperatura_ambiente')
  const [yVar, setYVar] = useState<VariableKey>('humedad_suelo')
  const [mode, setMode] = useState<HeatmapMode>('semana')
  const [against, setAgainst] = useState<'anterior' | 'semana'>('anterior')

  const ms = WINDOWS.find((w) => w.value === win)!.ms
  const range = useWindowRange(ms)
  const prevRange = useMemo(() => {
    if (against === 'anterior') return previousRange(range.from, range.to)
    return { from: new Date(Date.parse(range.from) - 7 * DAY).toISOString(), to: new Date(Date.parse(range.to) - 7 * DAY).toISOString() }
  }, [against, range])

  const cur = useAnalysisSeries(id, range)
  const prev = useAnalysisSeries(id, prevRange, [variable])

  const v = VARIABLES[variable]
  const heat = useMemo(() => buildHeatmap(cur.points[variable], mode), [cur.points, variable, mode])
  const pairs = useMemo(() => pairSeries(cur.points[xVar], cur.points[yVar]), [cur.points, xVar, yVar])
  const r = useMemo(() => (xVar === yVar ? 1 : pearson(pairs)), [pairs, xVar, yVar])
  const fit = useMemo(() => (xVar === yVar ? null : linearFit(pairs)), [pairs, xVar, yVar])
  const matrix = useMemo(() => correlationMatrix(cur.points, VARIABLE_KEYS), [cur.points])
  const comparison = useMemo(() => comparePeriods(cur.points[variable], prev.points[variable]), [cur.points, prev.points, variable])
  const overlay = useMemo(
    () => overlayByElapsed(cur.points[variable], Date.parse(range.from), prev.points[variable], Date.parse(prevRange.from)),
    [cur.points, prev.points, variable, range.from, prevRange.from],
  )
  const fromMs = Date.parse(range.from)
  const toMs = Date.parse(range.to)
  const cov = useMemo(() => VARIABLE_KEYS.map((k) => ({ k, c: temporalCoverage(cur.points[k], fromMs, toMs, cur.bucketS) })), [cur.points, cur.bucketS, fromMs, toMs])
  const covHeat = useMemo(() => coverageHeatmap(cur.points[variable], fromMs, toMs, cur.bucketS), [cur.points, variable, fromMs, toMs, cur.bucketS])

  if (!selected) return <EmptyState title="Seleccione un dispositivo" />
  const empty = !cur.loading && VARIABLE_KEYS.every((k) => cur.points[k].length === 0)
  const sim = selected.simulated

  const body = () => {
    if (cur.loading) return <Skeleton className="h-72 w-full" />
    if (cur.error) return <ErrorState error={cur.error} onRetry={cur.refetch} />
    if (empty) return <EmptyState title="Sin información en este período">No hay mediciones entre estas fechas. Pruebe una ventana más amplia.</EmptyState>
    switch (tab) {
      case 'calor':
        return (
          <>
            <div className="mb-4 flex flex-wrap items-end gap-4">
              <VarSelect id="heat-var" label="Variable" value={variable} onChange={setVariable} />
              <Segmented<HeatmapMode> label="Agrupación" value={mode} onChange={setMode} options={[{ value: 'semana', label: 'Día de la semana' }, { value: 'fecha', label: 'Fecha' }]} />
            </div>
            <HeatmapChart heat={heat} unit={v.unit} digits={v.digits} color={v.color} domain={PCT.includes(variable) ? [0, 100] : undefined}
              label={`${v.label}: promedio por hora local y ${mode === 'semana' ? 'día de la semana' : 'fecha'}`} />
            <p className="mt-3 text-xs text-ink-2">Promedio por hora local (America/Bogotá, UTC−5) calculado en el servidor con intervalos de {bucketText(cur.bucketS)}; las celdas rayadas no tienen datos (no son cero). {v.hint}</p>
          </>
        )
      case 'dispersion':
        return (
          <>
            <div className="mb-4 flex flex-wrap items-end gap-4">
              <VarSelect id="sx" label="Eje horizontal (X)" value={xVar} onChange={setXVar} />
              <VarSelect id="sy" label="Eje vertical (Y)" value={yVar} onChange={setYVar} />
            </div>
            {pairs.length < 3 ? (
              <EmptyState title="Pocos pares de datos">Hacen falta al menos 3 intervalos con ambas variables para dibujar la dispersión.</EmptyState>
            ) : (
              <>
                <ScatterPlot data={pairs} xLabel={VARIABLES[xVar].short} yLabel={VARIABLES[yVar].short} xUnit={VARIABLES[xVar].unit} yUnit={VARIABLES[yVar].unit} color="var(--jd-green-700)" fit={fit}
                  label={`Dispersión de ${VARIABLES[yVar].label} frente a ${VARIABLES[xVar].label}`} />
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4" data-testid="scatter-stats">
                  <div><dt className="text-xs text-ink-2">Correlación (r)</dt><dd className="font-semibold tabular text-ink">{r === null ? 'N/D' : fmtNumber(r, 2)}</dd></div>
                  <div><dt className="text-xs text-ink-2">Lectura</dt><dd className="font-semibold text-ink">{describeCorrelation(r)}</dd></div>
                  <div><dt className="text-xs text-ink-2">R² del ajuste</dt><dd className="font-semibold tabular text-ink">{fit ? fmtNumber(fit.r2, 2) : 'N/D'}</dd></div>
                  <div><dt className="text-xs text-ink-2">Pares (intervalos)</dt><dd className="font-semibold tabular text-ink">{pairs.length.toLocaleString('es-CO')}</dd></div>
                </dl>
              </>
            )}
            <p className="mt-3 text-xs text-ink-2">Cada punto es un intervalo de {bucketText(cur.bucketS)} (promedios). La asociación estadística no demuestra causalidad.</p>
          </>
        )
      case 'correlacion':
        return (
          <>
            <CorrelationMatrix cells={matrix} keys={VARIABLE_KEYS} labels={LABELS} label="Matriz de correlación de Pearson entre variables" selected={{ a: xVar, b: yVar }}
              onSelect={(a, b) => { setXVar(a); setYVar(b); setTab('dispersion') }} />
            <p className="mt-3 text-xs text-ink-2">Pearson sobre promedios por intervalo de {bucketText(cur.bucketS)}. Pulse una celda para ver su dispersión. La distancia al agua no es un nivel de llenado y la luz y la humedad del suelo son indicadores relativos.</p>
          </>
        )
      case 'comparar':
        return (
          <>
            <div className="mb-4 flex flex-wrap items-end gap-4">
              <VarSelect id="cmp-var" label="Variable" value={variable} onChange={setVariable} />
              <Segmented<'anterior' | 'semana'> label="Comparar con" value={against} onChange={setAgainst} options={[{ value: 'anterior', label: 'Período anterior' }, { value: 'semana', label: 'Misma ventana, semana anterior' }]} />
            </div>
            {prev.loading ? <Skeleton className="h-64 w-full" /> : comparison.a.count === 0 || comparison.b.count === 0 ? (
              <EmptyState title="No hay datos en uno de los períodos">Para comparar hacen falta mediciones en ambos: A = {fmtDateTime(range.from)} → {fmtDateTime(range.to)}; B = {fmtDateTime(prevRange.from)} → {fmtDateTime(prevRange.to)}.</EmptyState>
            ) : (
              <>
                <CompareChart data={overlay} aLabel="Actual (A)" bLabel="Comparado (B)" unit={v.unit} digits={v.digits} color={v.color} label={`${v.label}: período actual frente al comparado`} />
                <div className="overflow-x-auto scroll-thin"><table className="mt-3 w-full text-sm" data-testid="compare-table">
                  <caption className="sr-only">Estadísticos de {v.label} por período</caption>
                  <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Estadístico</th><th className="pr-3 text-right font-medium">A (actual)</th><th className="pr-3 text-right font-medium">B (comparado)</th><th className="text-right font-medium">A − B</th></tr></thead>
                  <tbody className="divide-y divide-line tabular">
                    {([['Promedio', comparison.a.avg, comparison.b.avg], ['Mínimo', comparison.a.min, comparison.b.min], ['Máximo', comparison.a.max, comparison.b.max]] as const).map(([name, a, b]) => (
                      <tr key={name}><td className="py-2 pr-3 text-ink">{name}</td><td className="pr-3 text-right text-ink">{fmtNumber(a, v.digits)} {v.unit}</td><td className="pr-3 text-right text-ink-2">{fmtNumber(b, v.digits)} {v.unit}</td><td className="text-right font-medium text-ink">{a === null || b === null ? 'N/D' : `${a - b >= 0 ? '+' : ''}${fmtNumber(a - b, v.digits)} ${PCT.includes(variable) ? 'pp' : v.unit}`}</td></tr>
                    ))}
                    <tr><td className="py-2 pr-3 text-ink">Muestras</td><td className="pr-3 text-right text-ink">{comparison.a.count.toLocaleString('es-CO')}</td><td className="pr-3 text-right text-ink-2">{comparison.b.count.toLocaleString('es-CO')}</td><td className="text-right text-ink-2">{comparison.b.count ? `${fmtNumber(((comparison.a.count - comparison.b.count) / comparison.b.count) * 100, 0)} %` : 'N/D'}</td></tr>
                  </tbody>
                </table></div>
                <p className="mt-2 text-xs text-ink-2">A: {fmtDateTime(range.from)} → {fmtDateTime(range.to)} · B: {fmtDateTime(prevRange.from)} → {fmtDateTime(prevRange.to)}. En indicadores relativos la diferencia son puntos porcentuales (pp). Una diferencia en el número de muestras indica huecos de datos, no un cambio del jardín.</p>
              </>
            )}
          </>
        )
      case 'cobertura':
        return (
          <>
            <div className="mb-4"><VarSelect id="cov-var" label="Variable del mapa de presencia" value={variable} onChange={setVariable} /></div>
            <div className="overflow-x-auto scroll-thin"><table className="mb-4 w-full text-sm" data-testid="coverage-table">
              <caption className="sr-only">Cobertura temporal por variable</caption>
              <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Variable</th><th className="pr-3 text-right font-medium">Intervalos con datos</th><th className="pr-3 text-right font-medium">Cobertura</th><th className="text-right font-medium">Hueco más largo</th></tr></thead>
              <tbody className="divide-y divide-line tabular">
                {cov.map(({ k, c }) => (
                  <tr key={k}><td className="py-2 pr-3 text-ink">{VARIABLES[k].label}</td><td className="pr-3 text-right text-ink-2">{c.present.toLocaleString('es-CO')} / {c.expected.toLocaleString('es-CO')}</td><td className="pr-3 text-right font-medium text-ink" data-testid={`cov-${k}`}>{c.fraction === null ? 'N/D' : `${fmtNumber(c.fraction * 100, 1)} %`}</td><td className="text-right text-ink-2">{c.longestGapMs ? fmtDuration(c.longestGapMs / 1000) : 'Ninguno'}</td></tr>
                ))}
              </tbody>
            </table></div>
            <HeatmapChart heat={covHeat} unit="" digits={2} color="var(--jd-green-700)" domain={[0, 1]} label={`Presencia de datos de ${v.label} por hora y fecha`} />
            <p className="mt-3 text-xs text-ink-2">Intervalos de {bucketText(cur.bucketS)}: un intervalo cuenta si contiene al menos una medición (no se supone una cadencia fija). Color claro = hora con huecos.</p>
            {(() => { const g = cov.find((x) => x.k === variable)!.c.gaps.slice(0, 5); return g.length ? (
              <div className="mt-3"><p className="text-sm font-medium text-ink">Huecos más largos de {v.label.toLowerCase()}</p>
                <ul className="mt-1 space-y-0.5 text-sm text-ink-2">{g.map((x) => <li key={x.fromMs} className="tabular">{fmtDateTime(new Date(x.fromMs).toISOString())} → {fmtDateTime(new Date(x.toMs).toISOString())} · {fmtDuration((x.buckets * cur.bucketS))}</li>)}</ul></div>
            ) : null })()}
          </>
        )
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Análisis histórico avanzado" subtitle="Mapas de calor, dispersión, correlación, comparación de períodos y cobertura. Todo se calcula con series agregadas en el servidor: no hay tope de 2 h ni de 500 filas." />
      <Card>
        <CardBody className="flex flex-wrap items-end justify-between gap-4 pt-5">
          <Segmented<WindowKey> label="Ventana" value={win} onChange={setWin} options={WINDOWS.map((w) => ({ value: w.value, label: w.label }))} />
          <p className="text-xs text-ink-2" data-testid="analysis-origin">
            {sim ? <span className="font-medium text-sim">Datos SIMULADOS · </span> : null}
            {fmtDateTime(range.from)} → {fmtDateTime(range.to)} · intervalos de {bucketText(cur.bucketS)}
          </p>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Análisis" action={
          <Segmented<Tab> label="Análisis" value={tab} onChange={setTab} options={[
            { value: 'calor', label: 'Mapa de calor' }, { value: 'dispersion', label: 'Dispersión' }, { value: 'correlacion', label: 'Correlación' },
            { value: 'comparar', label: 'Comparar períodos' }, { value: 'cobertura', label: 'Cobertura' },
          ]} />} />
        <CardBody>{body()}</CardBody>
      </Card>
    </div>
  )
}
