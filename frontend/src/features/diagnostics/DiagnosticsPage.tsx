import { CloudUpload, Gauge, ShieldCheck, Stethoscope } from 'lucide-react'
import { useMemo, useState } from 'react'
import { TelemetryWindowPicker } from '@/components/TelemetryWindowPicker'
import { PageHeader } from '@/components/PageHeader'
import { DataOriginBadge } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useConfig, useQualitySummary, useRecentTelemetry, useStatus, useSystem } from '@/hooks/queries'
import { useDevices } from '@/hooks/useDevices'
import { diagnose, type FindingSeverity, type Verdict } from '@/lib/analytics/diagnostics'
import { fmtAgo, fmtDateTime, fmtDuration, fmtNumber } from '@/lib/format'

const VERDICT: Record<Verdict, { tone: 'ok' | 'warn' | 'danger' | 'neutral'; label: string }> = {
  ok: { tone: 'ok', label: 'Sin hallazgos' }, atencion: { tone: 'warn', label: 'Requiere atención' }, fallo: { tone: 'danger', label: 'Fallo' }, sin_datos: { tone: 'neutral', label: 'Sin datos' },
}
const SEV: Record<FindingSeverity, { tone: 'danger' | 'warn' | 'neutral'; label: string }> = {
  critical: { tone: 'danger', label: 'Crítico' }, warning: { tone: 'warn', label: 'Advertencia' }, info: { tone: 'neutral', label: 'Información' },
}
const pct = (v: number | null) => (v === null ? 'N/D' : `${fmtNumber(v, 0)} %`)

function Kpi({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-4 py-3" data-testid={testId}>
      <p className="text-xs text-ink-2">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold text-ink">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-2">{hint}</p>}
    </div>
  )
}

export default function DiagnosticsPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const [hours, setHours] = useState(2)
  const tel = useRecentTelemetry(id, hours)
  const config = useConfig(id)
  const quality = useQualitySummary(id)
  const system = useSystem()
  const simulated = status.data?.simulated ?? selected?.simulated ?? false
  const nowMs = tel.dataUpdatedAt || 0
  const interval = (config.data?.applied ?? config.data?.desired)?.intervalo_telemetria_s

  const report = useMemo(() => {
    if (!tel.data) return null
    // un solo origen: el del dispositivo seleccionado
    const rows = tel.data.items.filter((r) => r.simulated === simulated)
    return diagnose(rows, { nowMs, ...(interval ? { expectedIntervalS: interval } : {}) })
  }, [tel.data, simulated, nowMs, interval])

  if (!selected) return <EmptyState title="Sin dispositivo seleccionado">Seleccione un dispositivo para diagnosticar sus datos.</EmptyState>
  if (tel.error) return <ErrorState error={tel.error} onRetry={() => void tel.refetch()} title="No se pudo cargar la telemetría reciente" />
  if (!report) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-72" /></div>

  const v = VERDICT[report.verdict]
  const sync = system.data?.cloud_sync

  return (
    <div className="space-y-6">
      <PageHeader
        title="Diagnóstico de datos"
        subtitle="Calidad, frescura y completitud de la telemetría recibida, por sensor y por dispositivo. Describe los datos; no diagnostica la planta."
        actions={<DataOriginBadge simulated={simulated} />}
      />
      <p className="-mt-3 text-xs text-ink-2" data-testid="diag-coverage">
        Base: {report.rows} mensajes{report.from && report.to ? ` entre ${fmtDateTime(new Date(report.from).toISOString())} y ${fmtDateTime(new Date(report.to).toISOString())}` : ''} (últimas {hours} h). Los porcentajes son estimaciones sobre esta ventana.
      </p>
      <TelemetryWindowPicker hours={hours} onChange={setHours} data={tel.data} />

      <Card>
        <CardHeader title="Veredicto" subtitle="Resume el peor hallazgo de la ventana." icon={<Stethoscope className="size-4" />} action={<Badge tone={v.tone} data-testid="diag-verdict" data-verdict={report.verdict}>{v.label}</Badge>} />
        <CardBody>
          {report.findings.length === 0 ? (
            <EmptyState icon={<ShieldCheck className="size-5" />} title={report.verdict === 'sin_datos' ? 'Sin mensajes que diagnosticar' : 'Sin hallazgos'}>
              {report.verdict === 'sin_datos' ? 'No se afirma nada sobre el estado de los sensores.' : 'Ninguna comprobación detectó problemas en la ventana. Esto no certifica la exactitud de los sensores.'}
            </EmptyState>
          ) : (
            <ul className="space-y-2" data-testid="diag-findings">
              {report.findings.map((f) => (
                <li key={f.id} className="rounded-xl border border-line p-3" data-testid={`finding-${f.id}`}>
                  <div className="flex flex-wrap items-center gap-2"><Badge tone={SEV[f.severity].tone}>{SEV[f.severity].label}</Badge><span className="font-mono text-xs text-ink-2">{f.id}</span></div>
                  <p className="mt-1.5 text-sm font-medium text-ink">{f.title}</p>
                  <p className="mt-0.5 text-sm text-ink-2">{f.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="diag-kpis">
        <Kpi label="Frescura" value={report.ageS === null ? 'N/D' : fmtDuration(Math.max(0, Math.round(report.ageS)))} hint="Antigüedad del último mensaje" testId="kpi-age" />
        <Kpi label="Disponibilidad estimada" value={pct(report.availabilityPct)} hint={report.cadenceS ? `Cadencia observada ${fmtNumber(report.cadenceS, 0)} s${interval ? ` · configurada ${interval} s` : ''}` : 'Sin cadencia calculable'} testId="kpi-availability" />
        <Kpi label="Completitud por secuencia" value={pct(report.completenessPct)} hint={`${report.missingSequence} ausente(s) · ${report.duplicates} duplicado(s)`} testId="kpi-completeness" />
        <Kpi label="Sesiones de arranque" value={String(report.sessions)} hint={`${report.restarts.length} reinicio(s) en la ventana`} testId="kpi-sessions" />
      </div>

      <Card>
        <CardHeader title="Estado por sensor" subtitle="Validez = lecturas con valor y calidad «OK» sobre los mensajes de la ventana." icon={<Gauge className="size-4" />} />
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm" data-testid="diag-sensors">
              <thead className="text-left text-xs text-ink-2"><tr><th className="py-2 pr-3">Sensor</th><th className="px-3">Estado</th><th className="px-3">Validez</th><th className="px-3">Rango observado</th><th className="px-3">Saltos bruscos</th><th className="px-3">Racha plana más larga</th></tr></thead>
              <tbody>
                {report.sensors.map((s) => (
                  <tr key={s.key} className="border-t border-line align-top" data-testid={`sensor-${s.key}`} data-verdict={s.verdict}>
                    <td className="py-2 pr-3 font-medium text-ink">{s.label}{s.reasons.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs font-normal text-ink-2">{s.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}</td>
                    <td className="px-3 py-2"><Badge tone={VERDICT[s.verdict].tone}>{VERDICT[s.verdict].label}</Badge></td>
                    <td className="tabular px-3 py-2">{pct(s.validityPct)} <span className="text-xs text-ink-2">({s.valid}/{s.total})</span></td>
                    <td className="tabular px-3 py-2">{s.min === null || s.max === null ? 'N/D' : `${fmtNumber(s.min)} – ${fmtNumber(s.max)} ${s.unit}`}</td>
                    <td className="tabular px-3 py-2">{s.abruptChanges}</td>
                    <td className="tabular px-3 py-2">{s.flatRun ? fmtDuration(Math.round(s.flatRun.durationS)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Huecos de recepción" subtitle="Intervalos largos sin mensajes dentro de una misma sesión." />
          <CardBody>
            {report.gaps.length === 0 ? <p className="text-sm text-ink-2" data-testid="diag-no-gaps">Sin huecos en la ventana.</p> : (
              <ul className="space-y-1.5 text-sm" data-testid="diag-gaps">
                {report.gaps.slice(0, 10).map((g) => <li key={g.fromMs} className="flex justify-between gap-3"><span>{fmtDateTime(new Date(g.fromMs).toISOString())}</span><span className="tabular text-ink-2">{fmtDuration(Math.round(g.durationS))}</span></li>)}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Latencia y reloj del dispositivo" subtitle="Recepción menos hora de medición, sólo con hora UTC fiable." />
          <CardBody className="space-y-1.5 text-sm">
            {report.latency && report.latency.n > 0 ? (
              <p data-testid="diag-latency">Mediana {fmtNumber(report.latency.medianS, 1)} s · p95 {fmtNumber(report.latency.p95S, 1)} s · máx. {fmtNumber(report.latency.maxS, 1)} s ({report.latency.n} mensajes)</p>
            ) : <p className="text-ink-2" data-testid="diag-latency">No hay mensajes con hora de medición fiable: no se calcula la latencia.</p>}
            <p className="text-ink-2">{report.untrustedTimestamps} mensaje(s) usan la hora de recepción como referencia{report.latency?.negative ? ` · ${report.latency.negative} con hora del dispositivo adelantada` : ''}.</p>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Errores de calidad registrados" subtitle="Datos descartados o anómalos persistidos por el backend (quality_schema)." icon={<ShieldCheck className="size-4" />} />
          <CardBody>
            {quality.isLoading ? <Skeleton className="h-16" /> : !quality.data ? <p className="text-sm text-ink-2" data-testid="diag-quality">No disponible con la fuente de datos actual.</p> : quality.data.total === 0 ? <p className="text-sm text-ink-2" data-testid="diag-quality">Sin errores de calidad registrados.</p> : (
              <ul className="space-y-1 text-sm" data-testid="diag-quality">{Object.entries(quality.data.por_tipo).map(([k, n]) => <li key={k} className="flex justify-between"><span className="font-mono text-xs">{k}</span><span className="tabular">{n}</span></li>)}</ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Sincronización con la nube" subtitle="Estado de la salida de datos hacia Supabase." icon={<CloudUpload className="size-4" />} />
          <CardBody className="space-y-1 text-sm" data-testid="diag-sync">
            {!sync ? <p className="text-ink-2">No disponible.</p> : !sync.enabled ? <p className="text-ink-2">La sincronización está desactivada en este entorno.</p> : (
              <>
                <p>Estado: <Badge tone={sync.online ? 'ok' : 'warn'}>{sync.online ? 'En línea' : 'Sin conexión'}</Badge></p>
                <p className="text-ink-2">Pendientes: {sync.pending ?? 0} · fallidos definitivos: {sync.dead ?? 0}{sync.consecutive_failures ? ` · ${sync.consecutive_failures} fallo(s) seguidos` : ''}</p>
                <p className="text-ink-2">Último envío correcto: {sync.last_success_at ? `${fmtDateTime(sync.last_success_at)} (${fmtAgo(sync.last_success_at)})` : 'ninguno'}</p>
                {sync.last_error && <p className="text-danger">Último error: {sync.last_error}</p>}
                {sync.includes_simulated && <p className="text-xs text-sim">Incluye datos simulados.</p>}
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  )
}
