import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, Droplets, Info, Lightbulb, Lock, ShieldAlert, Timer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { CommandBadge } from '@/components/CommandBadge'
import { PageHeader } from '@/components/PageHeader'
import { ConnectionPill } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useAuth } from '@/hooks/useAuth'
import { isTerminal, useCommandRunner } from '@/hooks/useCommandRunner'
import { useDevices } from '@/hooks/useDevices'
import { useCommands, useConfig, useSoilThreshold, useStatus, useSystem } from '@/hooks/queries'
import { adapterCapabilityView, controlAvailability, runtimeCapability, deriveActuatorView, EXTRA_REASON, type ActuatorView, type Phase } from '@/lib/controlState'
import { fmtAgo, fmtDateTime, fmtTime, reasonLabel } from '@/lib/format'
import { NOMINAL_FLOW_L_PER_H, nominalVolumeL } from '@/lib/analytics/water'
import { service } from '@/services'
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

const PHASE: Record<Phase, { label: string; tone: 'neutral' | 'warn' | 'ok' | 'danger' | 'water' }> = {
  sin_orden: { label: 'Sin órdenes', tone: 'neutral' }, esperando_confirmacion: { label: 'Esperando confirmación', tone: 'warn' }, confirmada: { label: 'Confirmada', tone: 'ok' },
  rechazada: { label: 'Rechazada', tone: 'danger' }, expirada: { label: 'Expirada', tone: 'danger' }, fallida: { label: 'Fallida', tone: 'danger' }, diferencia: { label: 'Estado distinto', tone: 'warn' },
}

/** Solicitado (lo que se pidió) frente a confirmado (lo que el dispositivo reporta): nunca se confunden. */
function RequestedVsConfirmed({ view, testId }: { view: ActuatorView; testId: string }) {
  const p = PHASE[view.phase]
  return (
    <div className="rounded-xl border border-line p-3" data-testid={testId} data-phase={view.phase} data-confirmed={view.confirmed.on === null ? 'desconocido' : view.confirmed.on ? 'on' : 'off'}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
        <div><p className="text-xs text-ink-2">Solicitado</p><p className="font-medium text-ink" data-testid={`${testId}-requested`}>{view.requested ? view.requested.label : 'Sin orden'}</p>{view.requested && <p className="text-xs text-ink-2">{fmtTime(view.requested.at)}</p>}</div>
        <ArrowRight className="size-4 text-ink-2" aria-hidden />
        <div><p className="text-xs text-ink-2">Reportado por el dispositivo</p><p className="font-medium text-ink" data-testid={`${testId}-confirmed`}>{view.confirmed.label}</p>{view.confirmed.at && <p className="text-xs text-ink-2">{fmtAgo(view.confirmed.at)}</p>}</div>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-2"><Badge tone={p.tone}>{p.label}</Badge><span>{view.summary}</span></p>
    </div>
  )
}

function BlockReasons({ reasons, testId }: { reasons: string[]; testId: string }) {
  if (!reasons.length) return <p className="text-sm text-brand" data-testid={testId}>Sin bloqueos conocidos: la orden puede enviarse.</p>
  return (
    <ul id={testId} data-testid={testId} className="space-y-1">
      {reasons.map((b) => <li key={b} className="flex items-center gap-2 text-sm text-danger"><Lock className="size-3.5 shrink-0" aria-hidden />{EXTRA_REASON[b] ?? reasonLabel(b)}</li>)}
    </ul>
  )
}

export default function ControlPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const config = useConfig(id)
  const system = useSystem()
  const threshold = useSoilThreshold(id)
  const history = useCommands(id)
  const { canControl: roleCanControl } = useAuth()
  const canControl = selected?.role ? selected.role !== 'viewer' : roleCanControl
  const pump = useCommandRunner(id)
  const light = useCommandRunner(id)
  const modeRunner = useCommandRunner(id)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i) }, [])

  const manualDuration = (config.data?.applied ?? config.data?.desired)?.duracion_manual_s ?? null
  // sin configuración leída el campo queda vacío (no se precarga un valor supuesto)
  const form = useForm<{ duracion_s: number }>({ resolver: zodResolver(durationSchema) as never, values: { duracion_s: (manualDuration ?? '') as number } })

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
  const simulated = s?.simulated ?? selected.simulated
  const cap = adapterCapabilityView(s?.adapter ?? selected.adapter, simulated, service.kind, runtimeCapability(system.data?.adapters.find((a) => a.device_id === selected.id)))
  const cmds = history.data?.items ?? []
  const lastAt = s?.last_reference_at ?? s?.last_measurement_at ?? null
  const pumpView = deriveActuatorView('bomba', cmds, t, lastAt, now)
  const lightView = deriveActuatorView('iluminacion', cmds, t, lastAt, now)
  // una orden que la fuente no declara (USB serial sin firmware bidireccional, o capacidad ausente) se bloquea y se explica
  const unsupported = (k: Parameters<typeof cap.supports>[0]) => (cap.supports(k) ? [] : ['FUENTE_SOLO_LECTURA'])
  const pumpAvail = controlAvailability({ canControl, online, blockers: blockers.filter((b) => b !== 'DISPOSITIVO_DESCONECTADO'), extra: unsupported('RIEGO_MANUAL') })
  const lightAvail = controlAvailability({ canControl, online, extra: [...(lightMode === 'AUTO' ? ['LUZ_EN_AUTOMATICO'] : []), ...unsupported('ILUMINACION_MANUAL')] })
  const stopAvail = controlAvailability({ canControl, online, extra: [...(t?.bomba ? [] : ['BOMBA_APAGADA']), ...unsupported('RIEGO_MANUAL')] })
  const pumpModeOk = cap.supports('MODO_BOMBA')
  const lightModeOk = cap.supports('MODO_ILUMINACION')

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
      {disabledReason && <p className="flex items-center gap-2 rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-ink-2"><Lock className="size-4" aria-hidden />{disabledReason}</p>}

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
                  <Segmented<Mode> label="Modo de la bomba" value={pumpMode} disabled={!canControl || !online || modeRunner.sending || !pumpModeOk}
                    onChange={(m) => modeRunner.run({ comando: 'MODO_BOMBA', estado: m })} options={[{ value: 'AUTO', label: 'Automático' }, { value: 'MANUAL', label: 'Manual' }]} />
                </div>
                {pumpMode === null && <p className="text-xs text-ink-2" data-testid="pump-mode-unknown">Modo no reportado por el dispositivo.</p>}
                <RequestedVsConfirmed view={pumpView} testId="pump-state" />
                <form className="space-y-3" noValidate onSubmit={form.handleSubmit((v) => setConfirming(v.duracion_s))}>
                  <Field label="Duración del riego (segundos)" htmlFor="duracion_s" hint={`Entre 1 y ${PUMP_MAX_S} s. ${manualDuration === null ? 'Configuración no disponible: indique la duración.' : `Propuesta de la configuración: ${manualDuration} s.`}`} error={form.formState.errors.duracion_s?.message}>
                    <Input id="duracion_s" type="number" inputMode="numeric" min={1} max={PUMP_MAX_S} aria-invalid={!!form.formState.errors.duracion_s} disabled={!canControl} {...form.register('duracion_s')} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary" loading={pump.sending} disabled={!pumpAvail.allowed} aria-describedby="pump-block-reasons" data-testid="pump-start">Iniciar riego</Button>
                    <Button variant="secondary" disabled={!stopAvail.allowed} aria-describedby={stopAvail.allowed ? undefined : 'pump-stop-reasons'} loading={pump.sending} onClick={() => pump.run({ comando: 'RIEGO_MANUAL', estado: 'OFF' })} data-testid="pump-stop">Detener bomba</Button>
                  </div>
                </form>

                <div data-testid="lockouts" className="rounded-xl border border-line p-3">
                  <p className="text-sm font-medium text-ink">Bloqueos para iniciar riego</p>
                  <div className="mt-1.5"><BlockReasons reasons={pumpAvail.reasons} testId="pump-block-reasons" /></div>
                  {!stopAvail.allowed && <div className="mt-2 border-t border-line pt-2"><p className="text-xs font-medium text-ink-2">Detener la bomba no está disponible:</p><div id="pump-stop-reasons" data-testid="pump-stop-reasons" className="mt-1"><BlockReasons reasons={stopAvail.reasons} testId="pump-stop-reasons-list" /></div></div>}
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
                  <Segmented<Mode> label="Modo de la iluminación" value={lightMode} disabled={!canControl || !online || modeRunner.sending || !lightModeOk}
                    onChange={(m) => modeRunner.run({ comando: 'MODO_ILUMINACION', estado: m })} options={[{ value: 'AUTO', label: 'Automático' }, { value: 'MANUAL', label: 'Manual' }]} />
                </div>
                {lightMode === null && <p className="text-xs text-ink-2" data-testid="light-mode-unknown">Modo no reportado por el dispositivo.</p>}
                <RequestedVsConfirmed view={lightView} testId="light-state" />
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" aria-describedby="light-block-reasons" disabled={!lightAvail.allowed || !!t?.iluminacion} loading={light.sending} onClick={() => light.run({ comando: 'ILUMINACION_MANUAL', estado: 'ON' })} data-testid="light-on">Encender</Button>
                  <Button variant="secondary" aria-describedby="light-block-reasons" disabled={!lightAvail.allowed || !t?.iluminacion} loading={light.sending} onClick={() => light.run({ comando: 'ILUMINACION_MANUAL', estado: 'OFF' })} data-testid="light-off">Apagar</Button>
                </div>
                <div className="rounded-xl border border-line p-3"><p className="text-sm font-medium text-ink">Disponibilidad de los controles</p><div className="mt-1.5"><BlockReasons reasons={lightAvail.reasons} testId="light-block-reasons" /></div></div>
                {lightMode !== 'MANUAL' && <p className="text-sm text-ink-2">En modo automático la luz se enciende cuando la iluminación ambiental es igual o inferior al umbral configurado. Cambie a manual para controlarla.</p>}
                <CommandStatus c={light.last} />
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {/* Capacidad real del adaptador */}
      <Card data-testid="adapter-capability" data-adapter={s?.adapter ?? selected.adapter}>
        <CardHeader icon={<Info className="size-4" />} title={`Capacidad del adaptador: ${cap.capability.label}`} subtitle="Qué puede entregar esta fuente de datos y cómo se confirma cada orden." />
        <CardBody>
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
            {([['RIEGO_MANUAL', 'Riego manual'], ['ILUMINACION_MANUAL', 'Iluminación manual'], ['MODO_BOMBA', 'Modo de la bomba'], ['MODO_ILUMINACION', 'Modo de la iluminación']] as const).map(([k, label]) => (
              <li key={k} data-testid={`cap-${k}`} data-supported={cap.supports(k)} className={cap.supports(k) ? 'text-ink' : 'text-ink-2 line-through'}>{cap.supports(k) ? '✓' : '✕'} {label}{cap.supports(k) ? '' : ' (no soportado por este adaptador)'}</li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-ink"><span className="font-medium">Confirmación:</span> {cap.capability.confirmation}</p>
          <p className="mt-1 text-xs text-ink-2">{cap.capability.note}</p>
          {cap.warning && <p role="note" data-testid="capability-warning" className="mt-3 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{cap.warning}</p>}
        </CardBody>
      </Card>

      <Dialog open={confirming !== null} onOpenChange={(o) => !o && setConfirming(null)} title="Confirmar riego manual" description={simulated ? 'Dispositivo SIMULADO: no actuará sobre el hardware real.' : 'Esta orden hará girar la bomba del montaje real.'}>
        {confirming !== null && (
          <div className="space-y-3" data-testid="pump-confirm-dialog">
            <ul className="space-y-1 text-sm text-ink">
              <li>Dispositivo: <b>{selected.name}</b>{simulated ? ' · SIMULADO' : ''}</li>
              <li>Duración: <b className="tabular">{confirming} s</b> (límite del firmware: {PUMP_MAX_S} s)</li>
              <li>Agua nominal aproximada: <b className="tabular">≈ {nominalVolumeL(confirming).toFixed(2).replace('.', ',')} L</b> <span className="text-ink-2">({NOMINAL_FLOW_L_PER_H} L/h nominales, estimación)</span></li>
            </ul>
            <p className="text-xs text-ink-2">La orden caduca si el dispositivo no la confirma y la ESP32 puede rechazarla por sus protecciones (tanque, humedad, reposo).</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirming(null)} data-testid="pump-cancel">Cancelar</Button>
              <Button variant="primary" loading={pump.sending} onClick={() => { pump.run({ comando: 'RIEGO_MANUAL', estado: 'ON', duracion_s: confirming }); setConfirming(null) }} data-testid="pump-confirm">Confirmar y enviar</Button>
            </div>
          </div>
        )}
      </Dialog>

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
