import { CheckCircle2, Download, FlaskConical, GitCompare, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/field'
import { TimeSeriesChart } from '@/components/charts/TimeSeriesChart'
import { downloadText } from '@/lib/download'
import { fmtDuration, fmtNumber } from '@/lib/format'
import { DEFAULT_PARAMS, compareRuns, runScenario, runToCsv, runToJson, type LabParams, type LabRun, type LabSample } from '@/lib/lab/engine'
import { SCENARIOS, scenarioById } from '@/lib/lab/scenarios'
import { NOMINAL_FLOW_L_PER_H } from '@/lib/analytics/water'

const secFmt = (t: number) => `${Math.round(t / 1000)} s`
const LED_COLOR = { VERDE: 'var(--jd-green-500)', AMARILLO: 'var(--jd-warn)', ROJO: 'var(--jd-danger)' } as const

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-4 py-3">
      <p className="text-xs text-ink-2">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold text-ink">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-2">{hint}</p>}
    </div>
  )
}

/** Franja de estados: agrupa muestras consecutivas iguales en segmentos proporcionales al tiempo. */
function Strip({ label, samples, pick, color }: { label: string; samples: LabSample[]; pick: (s: LabSample) => string; color: (v: string) => string | null }) {
  const segs = useMemo(() => {
    const out: Array<{ v: string; n: number; from: number }> = []
    for (const s of samples) {
      const v = pick(s)
      const last = out[out.length - 1]
      if (last && last.v === v) last.n++
      else out.push({ v, n: 1, from: s.t })
    }
    return out
  }, [samples, pick])
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs">
      <span className="text-ink-2">{label}</span>
      <div className="flex h-5 overflow-hidden rounded-md bg-surface-2" role="img" aria-label={`${label}: ${segs.map((g) => `${g.v} desde ${g.from} s`).join(', ')}`}>
        {segs.map((g) => {
          const c = color(g.v)
          return <span key={g.from} title={`${g.v} · desde ${g.from} s · ${g.n} s`} style={{ width: `${(g.n / samples.length) * 100}%`, background: c ?? 'transparent' }} />
        })}
      </div>
    </div>
  )
}

function InvariantList({ run }: { run: LabRun }) {
  return (
    <ul className="space-y-2" data-testid="invariants">
      {run.invariants.map((i) => (
        <li key={i.id} className="flex items-start gap-2 text-sm" data-testid={`inv-${i.id}`} data-ok={i.ok}>
          {i.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand" aria-label="Se cumple" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Se incumple" />}
          <span><span className="font-mono text-xs text-ink-2">{i.id}</span> {i.title}{!i.ok && i.firstViolationS !== null ? <span className="text-danger"> · primer incumplimiento a los {i.firstViolationS} s</span> : null}</span>
        </li>
      ))}
    </ul>
  )
}

function numberOr(v: string, fallback: number): number { const n = Number(v); return Number.isFinite(n) ? n : fallback }

export default function LabPage() {
  const [id, setId] = useState(SCENARIOS[0]!.id)
  const scenario = scenarioById(id)!
  const [soilThr, setSoilThr] = useState<string>('')
  const [lightThr, setLightThr] = useState<string>('')
  const [dur, setDur] = useState<string>('')
  const [cmpOn, setCmpOn] = useState(false)
  const [cmpSoilThr, setCmpSoilThr] = useState('70')

  const params: Partial<LabParams> = useMemo(() => {
    const o: Partial<LabParams> = {}
    if (soilThr !== '') o.soilThreshold = numberOr(soilThr, DEFAULT_PARAMS.soilThreshold)
    if (lightThr !== '') o.lightThreshold = numberOr(lightThr, DEFAULT_PARAMS.lightThreshold)
    if (dur !== '') o.durationS = numberOr(dur, DEFAULT_PARAMS.durationS)
    return o
  }, [soilThr, lightThr, dur])

  const result = useMemo((): { run: LabRun; error: null } | { run: null; error: string } => {
    try { return { run: runScenario(scenario, params), error: null } } catch (e) { return { run: null, error: e instanceof Error ? e.message : 'Parámetros inválidos' } }
  }, [scenario, params])

  const cmp = useMemo(() => {
    if (!cmpOn || !result.run) return null
    try { return runScenario(scenario, { ...params, soilThreshold: numberOr(cmpSoilThr, 70) }) } catch { return null }
  }, [cmpOn, result.run, scenario, params, cmpSoilThr])

  const effective = { ...DEFAULT_PARAMS, ...scenario.params }
  const run = result.run
  const exportName = `laboratorio_${scenario.id}_${run?.fingerprint ?? 'sin-datos'}`

  return (
    <div className="space-y-6">
      <PageHeader
        title="Laboratorio virtual"
        subtitle="Ejecute escenarios deterministas del firmware sin tocar el sistema real: ideal para entender y demostrar las reglas de seguridad."
        actions={<Badge tone="sim" data-testid="lab-origin">SIMULACIÓN DE LABORATORIO</Badge>}
      />
      <div role="note" data-testid="lab-banner" className="-mt-3 rounded-xl border border-sim/40 bg-sim-soft px-4 py-3 text-sm text-ink">
        <strong>Todo ocurre en su navegador.</strong> Esta página no lee telemetría real, no envía órdenes al jardín, no escribe en la base de datos y no guarda resultados.
        Es un modelo ideal sin ruido: las tasas de secado, riego y vaciado del tanque son del modelo, no mediciones del prototipo.
      </div>

      <Card>
        <CardHeader title="Escenario y parámetros" subtitle="Los parámetros vacíos usan el valor por defecto del escenario." icon={<FlaskConical className="size-4" />} />
        <CardBody className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="md:col-span-2">
              <Field label="Escenario" htmlFor="lab-scenario" hint={scenario.description}>
                <Select id="lab-scenario" value={id} onChange={(e) => setId(e.target.value)}>
                  {SCENARIOS.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.title}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Umbral de humedad (%)" htmlFor="lab-soil" hint={`Por defecto ${effective.soilThreshold} %`}>
              <Input id="lab-soil" inputMode="decimal" value={soilThr} placeholder={String(effective.soilThreshold)} onChange={(e) => setSoilThr(e.target.value)} />
            </Field>
            <Field label="Duración (s)" htmlFor="lab-dur" hint={`Por defecto ${effective.durationS} s · máx. 3600`}>
              <Input id="lab-dur" inputMode="numeric" value={dur} placeholder={String(effective.durationS)} onChange={(e) => setDur(e.target.value)} />
            </Field>
            <Field label="Umbral de luz (%)" htmlFor="lab-light" hint={`Por defecto ${effective.lightThreshold} %`}>
              <Input id="lab-light" inputMode="decimal" value={lightThr} placeholder={String(effective.lightThreshold)} onChange={(e) => setLightThr(e.target.value)} />
            </Field>
          </div>
          <p className="rounded-xl bg-surface-2 p-3 text-sm text-ink-2" data-testid="lab-expectation"><span className="font-medium text-ink">Qué debería observarse:</span> {scenario.expectation}</p>
          {result.error && <p role="alert" className="text-sm text-danger" data-testid="lab-error">{result.error}</p>}
        </CardBody>
      </Card>

      {run && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="lab-kpis">
            <Kpi label="Activaciones de la bomba" value={String(run.summary.pumpRuns)} hint={`Más larga: ${run.summary.longestRunS} s (máx. 30 s)`} />
            <Kpi label="Funcionamiento de la bomba" value={fmtDuration(run.summary.runtimeS)} hint={`${run.summary.safetyStops} parada(s) por seguridad`} />
            <Kpi label="Volumen nominal" value={`${fmtNumber(run.summary.nominalVolumeL, 2)} L`} hint={`Caudal nominal ${NOMINAL_FLOW_L_PER_H} L/h · no es una medición`} />
            <Kpi label="Humedad relativa" value={`${fmtNumber(run.summary.soilStart)} → ${fmtNumber(run.summary.soilEnd)} %`} hint={`Mín. ${fmtNumber(run.summary.soilMin)} · máx. ${fmtNumber(run.summary.soilMax)} %`} />
          </div>

          <Card>
            <CardHeader title="Evolución" subtitle="Humedad relativa del suelo (modelo) y distancia sensor–agua." />
            <CardBody className="space-y-4">
              <TimeSeriesChart data={run.samples.map((s) => ({ t: s.t * 1000, v: s.soilTrue }))} color="var(--jd-green-500)" unit="%" domain={[0, 100]} spanMs={run.params.durationS * 1000} label="Humedad del suelo simulada con su umbral" threshold={{ value: run.params.soilThreshold, label: `Umbral ${run.params.soilThreshold} %` }} height={200} xFormat={secFmt} />
              <TimeSeriesChart data={run.samples.map((s) => ({ t: s.t * 1000, v: s.dist }))} color="var(--jd-water)" unit="cm" domain={[0, 9]} spanMs={run.params.durationS * 1000} label="Distancia del sensor al agua simulada" threshold={{ value: 4, label: 'Corte de bomba 4 cm' }} height={160} xFormat={secFmt} />
              <div className="space-y-2" data-testid="lab-strips">
                <Strip label="Bomba" samples={run.samples} pick={(s) => (s.pump ? 'encendida' : s.lockout ? 'reposo' : 'apagada')} color={(v) => (v === 'encendida' ? 'var(--jd-water)' : v === 'reposo' ? 'var(--jd-warn)' : null)} />
                <Strip label="Iluminación" samples={run.samples} pick={(s) => (s.lamp ? 'encendida' : 'apagada')} color={(v) => (v === 'encendida' ? 'var(--jd-light)' : null)} />
                <Strip label="LED del tanque" samples={run.samples} pick={(s) => s.led} color={(v) => LED_COLOR[v as keyof typeof LED_COLOR]} />
                <Strip label="Buzzer" samples={run.samples} pick={(s) => (s.buzzer ? 'sonando' : 'silencio')} color={(v) => (v === 'sonando' ? 'var(--jd-danger)' : null)} />
                <p className="text-xs text-ink-2">Bomba: azul = encendida · ámbar = reposo tras el tiempo máximo. LED: color del indicador del tanque. Iluminación y buzzer: color = activo.</p>
              </div>
            </CardBody>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Invariantes de seguridad" subtitle="Se comprueban sobre la traza resultante, no sobre el motor." />
              <CardBody className="space-y-3">
                <InvariantList run={run} />
                <p className="text-xs text-ink-2" data-testid="lab-fingerprint">Huella de reproducibilidad: <span className="font-mono">{run.fingerprint}</span> · motor {run.engine}. La misma configuración produce siempre la misma huella.</p>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Exportar" subtitle="Los archivos se rotulan como simulación de laboratorio." />
              <CardBody className="flex flex-wrap gap-2">
                <Button onClick={() => downloadText(`${exportName}.csv`, 'text/csv', runToCsv(run))} data-testid="lab-export-csv"><Download className="size-4" aria-hidden />CSV</Button>
                <Button onClick={() => downloadText(`${exportName}.json`, 'application/json', runToJson(run))} data-testid="lab-export-json"><Download className="size-4" aria-hidden />JSON</Button>
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader title="Registro de eventos" subtitle={`${run.events.length} eventos en ${run.params.durationS} s simulados.`} />
            <CardBody>
              <div className="max-h-72 overflow-auto rounded-xl border border-line">
                <table className="w-full text-sm" data-testid="lab-events">
                  <thead className="sticky top-0 bg-surface-2 text-left text-xs text-ink-2"><tr><th className="px-3 py-2">t (s)</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Descripción</th></tr></thead>
                  <tbody>{run.events.map((e, i) => <tr key={i} className="border-t border-line"><td className="tabular px-3 py-1.5">{e.t}</td><td className="px-3 py-1.5 text-ink-2">{e.kind}</td><td className="px-3 py-1.5">{e.message}</td></tr>)}</tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Comparar con otra ejecución" subtitle="Mismo escenario con otro umbral de humedad." icon={<GitCompare className="size-4" />}
              action={<Button size="sm" variant={cmpOn ? 'soft' : 'secondary'} aria-pressed={cmpOn} onClick={() => setCmpOn((v) => !v)} data-testid="lab-compare-toggle">{cmpOn ? 'Ocultar comparación' : 'Comparar'}</Button>} />
            {cmpOn && (
              <CardBody className="space-y-3">
                <div className="max-w-xs"><Field label="Umbral de humedad de la ejecución B (%)" htmlFor="lab-cmp"><Input id="lab-cmp" inputMode="decimal" value={cmpSoilThr} onChange={(e) => setCmpSoilThr(e.target.value)} /></Field></div>
                {cmp ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm" data-testid="lab-compare">
                      <thead className="text-left text-xs text-ink-2"><tr><th className="py-2 pr-3">Métrica</th><th className="px-3">A · umbral {run.params.soilThreshold} %</th><th className="px-3">B · umbral {cmp.params.soilThreshold} %</th><th className="px-3">Diferencia</th></tr></thead>
                      <tbody>{compareRuns(run, cmp).map((r) => <tr key={r.metric} className="border-t border-line"><td className="py-1.5 pr-3">{r.metric}</td><td className="tabular px-3">{r.a} {r.unit}</td><td className="tabular px-3">{r.b} {r.unit}</td><td className="tabular px-3">{r.delta > 0 ? '+' : ''}{r.delta} {r.unit}</td></tr>)}</tbody>
                    </table>
                  </div>
                ) : <p role="alert" className="text-sm text-danger">El umbral de la ejecución B no es válido (0–100 %).</p>}
              </CardBody>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
