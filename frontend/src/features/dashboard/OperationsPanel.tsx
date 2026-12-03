import { FlaskConical, Sparkles, Stethoscope } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { LinkButton } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { fmtDateTime, fmtDuration, fmtNumber } from '@/lib/format'
import { useIntelligence } from '@/features/intelligence/useIntelligence'

const SEV = { critical: { tone: 'danger', label: 'Crítica' }, warning: { tone: 'warn', label: 'Advertencia' }, info: { tone: 'neutral', label: 'Información' } } as const

/** Bloque del centro de operaciones: lo más relevante del análisis determinista (el gemelo vive en su propia sección del Resumen). */
export function OperationsPanel() {
  const { tel, analysis } = useIntelligence()

  const when = (c: { startMs: number | null; endMs: number | null }) => c.startMs ?? c.endMs ?? 0
  const last = analysis?.cycles.filter((c) => c.status !== 'activo').sort((a, b) => when(b) - when(a))[0]
  const topRecs = analysis?.recs.slice(0, 3) ?? []

  return (
    <section aria-label="Centro de operaciones" data-testid="operations-panel">
      <Card data-testid="ops-intelligence">
        <CardHeader icon={<Sparkles className="size-4" />} title="Inteligencia en vivo" subtitle="Reglas deterministas sobre las últimas 2 h; no es IA externa."
          action={<LinkButton variant="ghost" size="sm" to="/inteligencia">Detalle</LinkButton>} />
        <CardBody className="space-y-4">
          {tel.error ? <p className="text-sm text-danger" role="alert">No se pudo calcular el análisis.</p> : !analysis ? <Skeleton className="h-40 w-full" /> : (
            <>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Recomendaciones principales</p>
                {topRecs.length === 0 ? <p className="mt-1 text-sm text-ink-2" data-testid="ops-no-recs">Ninguna regla se cumple con los datos recientes.</p> : (
                  <ul className="mt-1.5 space-y-1.5" data-testid="ops-recs">
                    {topRecs.map((r) => (
                      <li key={r.id} className="flex items-start gap-2 text-sm" data-testid={`ops-rec-${r.id}`}>
                        <Badge tone={SEV[r.severity].tone}>{SEV[r.severity].label}</Badge>
                        <span className="min-w-0 text-ink">{r.title} <span className="font-mono text-xs text-ink-2">{r.rule}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Último ciclo de riego observado</p>
                {last ? (
                  <p className="mt-1 text-sm text-ink" data-testid="ops-last-cycle">
                    {last.startMs !== null ? fmtDateTime(new Date(last.startMs).toISOString()) : last.endMs !== null ? `Terminó ${fmtDateTime(new Date(last.endMs).toISOString())} (inicio desconocido)` : 'Fecha desconocida'} · {last.durationS !== null ? fmtDuration(Math.round(last.durationS)) : 'duración desconocida'}
                    {last.nominalVolumeL !== null ? ` · ≈ ${fmtNumber(last.nominalVolumeL, 2)} L nominales` : ''}
                    {last.soilDeltaPp !== null ? ` · humedad ${last.soilDeltaPp >= 0 ? '+' : ''}${fmtNumber(last.soilDeltaPp)} pp` : ''}
                    {last.status === 'incompleto' && <Badge tone="warn" className="ml-2">Incompleto</Badge>}
                  </p>
                ) : <p className="mt-1 text-sm text-ink-2" data-testid="ops-last-cycle">Sin ciclos de riego en la ventana.</p>}
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Próximo cruce del umbral de humedad</p>
                <p className="mt-1 text-sm text-ink-2" data-testid="ops-prediction" data-status={analysis.prediction.status}>{analysis.prediction.message}</p>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <LinkButton size="sm" variant="soft" to="/diagnostico"><Stethoscope className="size-3.5" aria-hidden />Diagnóstico</LinkButton>
                <LinkButton size="sm" variant="soft" to="/laboratorio"><FlaskConical className="size-3.5" aria-hidden />Laboratorio</LinkButton>
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </section>
  )
}
