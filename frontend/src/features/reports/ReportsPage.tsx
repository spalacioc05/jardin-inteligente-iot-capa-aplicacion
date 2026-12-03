import { Download, FileJson, Printer } from 'lucide-react'
import { useMemo, useState } from 'react'
import { TelemetryWindowPicker } from '@/components/TelemetryWindowPicker'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useIntelligence } from '@/features/intelligence/useIntelligence'
import { diagnose } from '@/lib/analytics/diagnostics'
import { downloadText } from '@/lib/download'
import { fmtDateTime, fmtDuration, fmtNumber } from '@/lib/format'
import { ALL_SECTIONS, buildReport, cyclesToCsv, reportFileName, reportToJson, type Report, type ReportSections } from '@/lib/report'

const CYCLE_STATUS = { completo: 'Completo', incompleto: 'Incompleto', activo: 'Activo' } as const
const SEV = { critical: 'Crítica', warning: 'Advertencia', info: 'Información' } as const
const VERDICT = { ok: 'Sin hallazgos', atencion: 'Requiere atención', fallo: 'Fallo', sin_datos: 'Sin datos' } as const

function ReportDocument({ r }: { r: Report }) {
  const sim = r.origin === 'simulado'
  return (
    <article className="jd-report mx-auto max-w-[210mm] space-y-6 rounded-2xl border border-line p-6 text-sm sm:p-10" data-testid="report-document" data-origin={r.origin} aria-label="Informe">
      <header className="space-y-2 border-b border-line pb-4">
        <p className="text-xs font-medium uppercase tracking-wide text-ink-2">{r.institution}</p>
        <h2 className="text-2xl font-semibold text-ink">{r.title}</h2>
        <p className="text-ink-2">Dispositivo <strong className="text-ink">{r.device.name}</strong> <span className="font-mono text-xs">({r.device.id})</span> · adaptador {r.device.adapter}</p>
        <p className="text-ink-2">Generado el {fmtDateTime(r.generatedAt)} (hora de Colombia) · versión {r.version}</p>
        <p className={sim ? 'rounded-lg border border-sim/50 bg-sim-soft px-3 py-2 font-semibold text-sim' : 'rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink'} data-testid="report-origin" role="note">{r.originLabel}</p>
      </header>

      <section aria-labelledby="rep-estado">
        <h3 id="rep-estado" className="mb-2 text-base font-semibold text-ink">1. Estado del sistema</h3>
        <p className="text-ink-2">Conexión: <strong className="text-ink">{r.state.connection}</strong>{r.state.stale ? ' · datos desactualizados' : ''}{r.state.lastReferenceAt ? ` · último dato ${fmtDateTime(r.state.lastReferenceAt)}` : ''}</p>
        {r.state.values.length === 0 ? <p className="mt-1 text-ink-2">Sin telemetría disponible.</p> : (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            {r.state.values.map((v) => <div key={v.label} className="contents"><dt className="text-ink-2">{v.label}</dt><dd className="tabular font-medium text-ink">{v.value}</dd></div>)}
            <dt className="text-ink-2">Indicador del tanque</dt><dd className="font-medium text-ink">{r.state.indicator ?? 'N/D'}</dd>
            <dt className="text-ink-2">Bomba · iluminación · buzzer</dt><dd className="font-medium text-ink">{[r.state.pump, r.state.lighting, r.state.buzzer].map((x) => x ?? 'N/D').join(' · ')} <span className="font-normal text-ink-2">(estados reportados)</span></dd>
          </dl>
        )}
        <p className="mt-2 text-xs text-ink-2">Umbrales vigentes: humedad {fmtNumber(r.thresholds.soil, 0)} % · luz {fmtNumber(r.thresholds.light, 0)} %. Ventana analizada: {r.window.rows} {r.window.rows === 1 ? 'mensaje' : 'mensajes'}{r.window.from && r.window.to ? ` entre ${fmtDateTime(r.window.from)} y ${fmtDateTime(r.window.to)}` : ''}.</p>
      </section>

      {r.cycles && r.water && (
        <section aria-labelledby="rep-riego">
          <h3 id="rep-riego" className="mb-2 text-base font-semibold text-ink">2. Riego y agua nominal</h3>
          <p className="text-ink-2" data-testid="report-water">{r.water.cyclesCounted} ciclo(s) con duración conocida · funcionamiento {fmtDuration(r.water.runtimeS)} · <strong className="text-ink">volumen nominal ≈ {fmtNumber(r.water.volumeL, 2)} L</strong> (caudal nominal {r.water.nominalFlowLph} L/h; no medido){r.water.cyclesExcluded ? ` · ${r.water.cyclesExcluded} ciclo(s) excluidos por duración desconocida` : ''}.</p>
          {r.cycles.length === 0 ? <p className="mt-1 text-ink-2">No se observaron ciclos de riego en la ventana.</p> : (
            <table className="mt-2 w-full text-left" data-testid="report-cycles">
              <thead className="text-xs text-ink-2"><tr><th className="py-1 pr-2">Inicio</th><th className="pr-2">Estado</th><th className="pr-2">Duración</th><th className="pr-2">Humedad relativa</th><th>Volumen nominal</th></tr></thead>
              <tbody>{r.cycles.map((c) => (
                <tr key={c.id} className="border-t border-line align-top">
                  <td className="py-1 pr-2">{c.startMs !== null ? fmtDateTime(new Date(c.startMs).toISOString()) : 'Desconocido'}</td>
                  <td className="pr-2">{CYCLE_STATUS[c.status]}</td>
                  <td className="tabular pr-2">{c.durationS !== null ? fmtDuration(Math.round(c.durationS)) : '—'}</td>
                  <td className="tabular pr-2">{c.soilBefore !== null && c.soilAfter !== null ? `${fmtNumber(c.soilBefore)} → ${fmtNumber(c.soilAfter)} %` : '—'}</td>
                  <td className="tabular">{c.nominalVolumeL !== null ? `${fmtNumber(c.nominalVolumeL, 2)} L` : '—'}</td>
                </tr>))}</tbody>
            </table>
          )}
        </section>
      )}

      <section aria-labelledby="rep-pred">
        <h3 id="rep-pred" className="mb-2 text-base font-semibold text-ink">3. Tendencia de la humedad</h3>
        <p className="text-ink-2" data-testid="report-prediction">{r.prediction.message}</p>
      </section>

      {r.recommendations && (
        <section aria-labelledby="rep-rec">
          <h3 id="rep-rec" className="mb-2 text-base font-semibold text-ink">4. Recomendaciones</h3>
          {r.recommendations.length === 0 ? <p className="text-ink-2">Ninguna regla se cumple con los datos recientes. Esto no certifica la salud de la planta.</p> : (
            <ul className="space-y-3" data-testid="report-recs">{r.recommendations.map((x) => (
              <li key={x.id} className="break-inside-avoid">
                <p><strong className="text-ink">{x.title}</strong> <span className="text-xs text-ink-2">· {SEV[x.severity]} · {x.kind === 'hipotesis' ? 'hipótesis (requiere comprobación)' : 'observación'} · {x.rule}</span></p>
                <p className="text-ink-2">{x.description}</p>
                <ul className="list-disc pl-5 text-xs text-ink-2">{x.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
                <p className="text-xs text-ink-2">Acción sugerida: {x.action}</p>
              </li>))}</ul>
          )}
        </section>
      )}

      {r.diagnostics && (
        <section aria-labelledby="rep-diag">
          <h3 id="rep-diag" className="mb-2 text-base font-semibold text-ink">5. Calidad de los datos</h3>
          <p className="text-ink-2" data-testid="report-diagnostics">Veredicto: <strong className="text-ink">{VERDICT[r.diagnostics.verdict]}</strong> · {r.diagnostics.rows} mensajes · completitud por secuencia {r.diagnostics.completenessPct === null ? 'N/D' : `${fmtNumber(r.diagnostics.completenessPct, 0)} %`} · {r.diagnostics.gaps.length} hueco(s) · {r.diagnostics.restarts.length} reinicio(s).</p>
          <table className="mt-2 w-full text-left"><thead className="text-xs text-ink-2"><tr><th className="py-1 pr-2">Sensor</th><th className="pr-2">Estado</th><th>Lecturas válidas</th></tr></thead>
            <tbody>{r.diagnostics.sensors.map((s) => <tr key={s.key} className="border-t border-line"><td className="py-1 pr-2">{s.label}</td><td className="pr-2">{VERDICT[s.verdict]}</td><td className="tabular">{s.validityPct === null ? 'N/D' : `${fmtNumber(s.validityPct, 0)} % (${s.valid}/${s.total})`}</td></tr>)}</tbody></table>
          {r.diagnostics.findings.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-ink-2">{r.diagnostics.findings.map((f) => <li key={f.id}><strong className="text-ink">{f.title}.</strong> {f.detail}</li>)}</ul>}
        </section>
      )}

      <section aria-labelledby="rep-notas" className="border-t border-line pt-4">
        <h3 id="rep-notas" className="mb-2 text-base font-semibold text-ink">Notas y limitaciones</h3>
        <ul className="list-disc space-y-1 pl-5 text-xs text-ink-2" data-testid="report-notes">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>
    </article>
  )
}

export default function ReportsPage() {
  const [hours, setHours] = useState(2)
  const { selected, status, tel, analysis, soilThreshold, lightThreshold, thresholdsMissing, simulated } = useIntelligence(hours)
  const [sections, setSections] = useState<ReportSections>(ALL_SECTIONS)

  const report = useMemo(() => {
    if (!selected || !status.data || !tel.data || !analysis || soilThreshold === null || lightThreshold === null) return null
    const rows = tel.data.items.filter((x) => x.simulated === simulated) // un solo origen
    const nowMs = tel.dataUpdatedAt
    const first = analysis.samples[0], last = analysis.samples[analysis.samples.length - 1]
    return buildReport({
      generatedAt: new Date(nowMs), device: { id: selected.id, name: selected.name, adapter: selected.adapter, simulated }, status: status.data,
      thresholds: { soil: soilThreshold, light: lightThreshold }, window: { from: first?.t ?? null, to: last?.t ?? null, rows: analysis.samples.length, hours, truncated: tel.data.truncated, total: tel.data.total },
      cycles: analysis.cycles, water: analysis.water, recommendations: analysis.recs, prediction: analysis.prediction, diagnostics: diagnose(rows, { nowMs }), sections,
    })
  }, [selected, status.data, tel.data, tel.dataUpdatedAt, analysis, simulated, soilThreshold, lightThreshold, sections, hours])

  if (!selected) return <EmptyState title="Sin dispositivo seleccionado">Seleccione un dispositivo para generar su informe.</EmptyState>
  if (tel.error) return <ErrorState error={tel.error} onRetry={() => void tel.refetch()} title="No se pudo cargar la telemetría reciente" />
  if (thresholdsMissing) return <EmptyState title="Umbrales no disponibles">No se pudo leer la configuración del dispositivo; sin umbrales no se genera el informe.</EmptyState>
  if (!report) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-96" /></div>

  const toggle = (k: keyof ReportSections) => setSections((s) => ({ ...s, [k]: !s[k] }))
  const label: Record<keyof ReportSections, string> = { cycles: 'Riego y agua nominal', recommendations: 'Recomendaciones', diagnostics: 'Calidad de los datos' }

  return (
    <div className="space-y-6">
      <div className="jd-no-print">
        <PageHeader title="Informes" subtitle="Informe imprimible del estado, el riego, las recomendaciones y la calidad de los datos. Se genera en su navegador a partir de los datos ya cargados." />
        <Card>
          <CardHeader title="Contenido y exportación" subtitle="Para obtener un PDF, use «Imprimir» y elija «Guardar como PDF»." />
          <CardBody className="space-y-4">
            <TelemetryWindowPicker hours={hours} onChange={setHours} data={tel.data} />
            <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
              <legend className="sr-only">Secciones del informe</legend>
              {(Object.keys(label) as Array<keyof ReportSections>).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" className="size-4 accent-[var(--jd-green-700)]" checked={sections[k]} onChange={() => toggle(k)} />{label[k]}</label>
              ))}
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => window.print()} data-testid="report-print"><Printer className="size-4" aria-hidden />Imprimir / guardar como PDF</Button>
              <Button onClick={() => downloadText(reportFileName(report, 'json'), 'application/json', reportToJson(report))} data-testid="report-json"><FileJson className="size-4" aria-hidden />JSON</Button>
              <Button onClick={() => downloadText(reportFileName(report, 'csv'), 'text/csv', cyclesToCsv(report))} disabled={!report.cycles} data-testid="report-csv"><Download className="size-4" aria-hidden />CSV de ciclos</Button>
            </div>
          </CardBody>
        </Card>
      </div>
      <ReportDocument r={report} />
    </div>
  )
}
