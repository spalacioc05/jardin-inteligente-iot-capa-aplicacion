import { zodResolver } from '@hookform/resolvers/zod'
import { Droplets, Lightbulb, Lock, ShieldAlert, Timer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { CommandBadge } from '@/components/CommandBadge'
import { PageHeader } from '@/components/PageHeader'
import { ConnectionPill } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useAuth } from '@/hooks/useAuth'
import { isTerminal, useCommandRunner } from '@/hooks/useCommandRunner'
import { useDevices } from '@/hooks/useDevices'
import { useCommands, useConfig, useSoilThreshold, useStatus } from '@/hooks/queries'
import { fmtDateTime, fmtTime, reasonLabel } from '@/lib/format'
import { PUMP_MAX_S, pumpBlockers } from '@/lib/rules'
import type { Command, Mode } from '@/types/api'

const durationSchema = z.object({ duracion_s: z.coerce.number({ error: 'Ingrese un número' }).int('Use segundos enteros').min(1, 'Mínimo 1 s').max(PUMP_MAX_S, `Máximo ${PUMP_MAX_S} s (límite crítico)`) })

function Countdown({ iso }: { iso: string }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i) }, [])
  const s = Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 1000))
  return <span className="tabular">{s} s</span>
}

function CommandStatus({ c }: { c: Command | null }) {
  if (!c) return null
  return (
    <div className="mt-4 rounded-xl border border-line bg-surface-2 p-3 text-sm" aria-live="polite" data-testid="command-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-ink">{c.comando.replace('_', ' ')} · {c.estado_solicitado}{c.duracion_s ? ` · ${c.duracion_s} s` : ''}</span>
        <CommandBadge state={c.state} />
      </div>
      {!isTerminal(c.state) && <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-2"><Timer className="size-3.5" />Caduca en <Countdown iso={c.expires_at} />: sólo se considera ejecutada cuando el dispositivo la confirma.</p>}
      {c.state === 'CONFIRMADO' && <p className="mt-1.5 text-xs text-ink-2">Confirmada por el dispositivo a las {fmtTime(c.resolved_at)}.</p>}
      {c.reason && c.state !== 'CONFIRMADO' && <p className="mt-1.5 text-xs text-danger">{reasonLabel(c.reason)}</p>}
    </div>
  )
}

export default function ControlPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const config = useConfig(id)
  const threshold = useSoilThreshold(id)
  const history = useCommands(id)
  const { canControl, role } = useAuth()
  const pump = useCommandRunner(id)
  const light = useCommandRunner(id)
  const modeRunner = useCommandRunner(id)

  const manualDuration = (config.data?.applied ?? config.data?.desired)?.duracion_manual_s ?? 10
  const form = useForm<{ duracion_s: number }>({ resolver: zodResolver(durationSchema) as never, values: { duracion_s: manualDuration } })

  if (!selected) return <EmptyState title="Seleccione un dispositivo" />
  if (status.error && !status.data) return <ErrorState error={status.error} onRetry={() => void status.refetch()} />
  const s = status.data
  const t = s?.telemetry ?? null
  const online = s?.connection === 'ONLINE'
  const emergency = t?.indicador === 'ROJO' || t?.emergencia === true
  const blockers = pumpBlockers(t, threshold, { manual: true, online })
  const pumpMode: Mode | null = t?.modo_bomba ?? null
  const lightMode: Mode | null = t?.modo_iluminacion ?? null
  const disabledReason = !canControl ? 'Su rol (observador) sólo permite consultar.' : !online ? 'El dispositivo está desconectado.' : null
  const startBlocked = blockers.length > 0

  return (
    <div className="space-y-5">
      <PageHeader title="Control manual" subtitle="Cada orden viaja con caducidad e identificador único. El estado del actuador sólo cambia cuando el dispositivo la confirma; la ESP32 conserva la autoridad final sobre sus protecciones."
        actions={s && <ConnectionPill connection={s.connection} reason={s.connection_reason} />} />

      {emergency && (
        <div role="alert" data-testid="emergency-banner" className="flex items-start gap-3 rounded-card border border-danger/40 bg-danger-soft p-4 text-danger">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div><p className="font-semibold">Emergencia del tanque: bomba bloqueada</p><p className="text-sm">El riego manual no puede activarse hasta que el nivel vuelva a ser seguro (2 cm ≤ distancia &lt; 4 cm).</p></div>
        </div>
      )}
      {disabledReason && <p className="flex items-center gap-2 rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-ink-2"><Lock className="size-4" aria-hidden />{disabledReason}{role === 'viewer' ? '' : ''}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Bomba */}
        <Card data-testid="control-pump">
          <CardHeader icon={<Droplets className="size-4" />} title="Bomba de riego" subtitle="Sumergible 12 V · relé canal 1"
            action={<Badge tone={t?.bomba ? 'water' : 'neutral'}>{t ? (t.bomba ? 'Regando' : 'Apagada') : 'Sin dato'}</Badge>} />
          <CardBody>
            {!s ? <Skeleton className="h-40 w-full" /> : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Modo de operación</span>
                  <Segmented<Mode> label="Modo de la bomba" value={pumpMode ?? 'AUTO'} disabled={!canControl || !online || modeRunner.sending}
                    onChange={(m) => modeRunner.run({ comando: 'MODO_BOMBA', estado: m })} options={[{ value: 'AUTO', label: 'Automático' }, { value: 'MANUAL', label: 'Manual' }]} />
                </div>
                <form className="space-y-3" noValidate onSubmit={form.handleSubmit((v) => pump.run({ comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: v.duracion_s }))}>
                  <Field label="Duración del riego (segundos)" htmlFor="duracion_s" hint={`Entre 1 y ${PUMP_MAX_S} s. Propuesta de la configuración: ${manualDuration} s.`} error={form.formState.errors.duracion_s?.message}>
                    <Input id="duracion_s" type="number" inputMode="numeric" min={1} max={PUMP_MAX_S} aria-invalid={!!form.formState.errors.duracion_s} disabled={!canControl} {...form.register('duracion_s')} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary" loading={pump.sending} disabled={!canControl || !online || startBlocked} data-testid="pump-start">Iniciar riego</Button>
                    <Button variant="secondary" disabled={!canControl || !t?.bomba} loading={pump.sending} onClick={() => pump.run({ comando: 'RIEGO_MANUAL', estado: 'OFF' })} data-testid="pump-stop">Detener bomba</Button>
                  </div>
                </form>

                <div data-testid="lockouts" className="rounded-xl border border-line p-3">
                  <p className="text-sm font-medium text-ink">Bloqueos para iniciar riego</p>
                  {blockers.length === 0 ? <p className="mt-1 text-sm text-brand">Sin bloqueos conocidos: la orden puede enviarse.</p> : (
                    <ul className="mt-1.5 space-y-1">{blockers.map((b) => <li key={b} className="flex items-center gap-2 text-sm text-danger"><Lock className="size-3.5 shrink-0" aria-hidden />{reasonLabel(b)}</li>)}</ul>
                  )}
                  <p className="mt-2 text-xs text-ink-2">Protecciones del firmware: tanque 2–4 cm, humedad &lt; umbral, máx. {PUMP_MAX_S} s continuos, reposo de 5 s.</p>
                </div>
                {pump.blocked && (
                  <div role="alert" data-testid="blocked-notice" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">
                    <p className="font-medium">La orden fue rechazada y no se envió al actuador.</p>
                    <ul className="mt-1 list-disc pl-5">{pump.blocked.reasons.map((r) => <li key={r}>{reasonLabel(r)}</li>)}</ul>
                  </div>
                )}
                <CommandStatus c={pump.last} />
                <CommandStatus c={modeRunner.last} />
              </div>
            )}
          </CardBody>
        </Card>

        {/* Iluminación */}
        <Card data-testid="control-light">
          <CardHeader icon={<Lightbulb className="size-4" />} title="Iluminación artificial" subtitle="Relé canal 2 · independiente del indicador del tanque"
            action={<Badge tone={t?.iluminacion ? 'ok' : 'neutral'}>{t ? (t.iluminacion ? 'Encendida' : 'Apagada') : 'Sin dato'}</Badge>} />
          <CardBody>
            {!s ? <Skeleton className="h-40 w-full" /> : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Modo de operación</span>
                  <Segmented<Mode> label="Modo de la iluminación" value={lightMode ?? 'AUTO'} disabled={!canControl || !online || modeRunner.sending}
                    onChange={(m) => modeRunner.run({ comando: 'MODO_ILUMINACION', estado: m })} options={[{ value: 'AUTO', label: 'Automático' }, { value: 'MANUAL', label: 'Manual' }]} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" disabled={!canControl || !online || lightMode !== 'MANUAL' || !!t?.iluminacion} loading={light.sending} onClick={() => light.run({ comando: 'ILUMINACION_MANUAL', estado: 'ON' })} data-testid="light-on">Encender</Button>
                  <Button variant="secondary" disabled={!canControl || !online || lightMode !== 'MANUAL' || !t?.iluminacion} loading={light.sending} onClick={() => light.run({ comando: 'ILUMINACION_MANUAL', estado: 'OFF' })} data-testid="light-off">Apagar</Button>
                </div>
                {lightMode !== 'MANUAL' && <p className="text-sm text-ink-2">En modo automático la luz se enciende cuando la iluminación ambiental es igual o inferior al umbral configurado. Cambie a manual para controlarla.</p>}
                <CommandStatus c={light.last} />
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {/* Historial de órdenes */}
      <Card>
        <CardHeader title="Órdenes recientes" subtitle="Pendiente → Enviado → Confirmado / Rechazado / Expirado / Fallido" />
        <CardBody>
          {history.isLoading ? <Skeleton className="h-24 w-full" /> : history.error ? <ErrorState error={history.error} onRetry={() => void history.refetch()} /> : !history.data?.items.length ? (
            <EmptyState title="Aún no se han enviado órdenes">Las órdenes manuales y sus confirmaciones aparecerán aquí.</EmptyState>
          ) : (
            <div className="overflow-x-auto scroll-thin">
              <table className="w-full min-w-[34rem] text-left text-sm" data-testid="command-history">
                <thead className="text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-2 pr-3 font-medium">Hora</th><th className="pr-3 font-medium">Orden</th><th className="pr-3 font-medium">Estado</th><th className="font-medium">Detalle</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {history.data.items.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 tabular text-ink-2">{fmtDateTime(c.created_at)}</td>
                      <td className="pr-3 text-ink">{c.comando.replace('_', ' ')} · {c.estado_solicitado}{c.duracion_s ? ` · ${c.duracion_s} s` : ''}</td>
                      <td className="pr-3"><CommandBadge state={c.state} short /></td>
                      <td className="text-ink-2">{reasonLabel(c.reason) || (c.state === 'CONFIRMADO' ? 'Confirmada por el dispositivo' : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  )
}
