import { AlertOctagon, ArrowRight, Bell, Cloud, CloudOff, Droplets, Lightbulb, ShieldAlert, ShieldCheck, Siren, Sprout, TriangleAlert, WifiOff, Zap } from 'lucide-react'
import { Boxes } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { ActuatorCard } from '@/components/ActuatorCard'
import { TankGauge } from '@/components/charts/TankGauge'
import { TimeSeriesChart } from '@/components/charts/TimeSeriesChart'
import { EventItem } from '@/components/EventItem'
import { MetricCard } from '@/components/MetricCard'
import { PageHeader } from '@/components/PageHeader'
import { ConnectionPill, DataOriginBadge, SourceBadge } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Button, LinkButton } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { ADAPTER_LABEL, fmtAgo, fmtDateTime, fmtNumber, greeting, reasonLabel, VARIABLE_KEYS, VARIABLES } from '@/lib/format'
import { gardenHealth, pumpBlockers } from '@/lib/rules'
import { adapterCapabilityView, runtimeCapability } from '@/lib/controlState'
import { useAuth } from '@/hooks/useAuth'
import { useCommandRunner } from '@/hooks/useCommandRunner'
import { useDevices } from '@/hooks/useDevices'
import { useConfig, useEvents, useLive, useSoilThreshold, useStatus, useSystem } from '@/hooks/queries'
import { service } from '@/services'
import { useToast } from '@/hooks/useToast'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { OperationsPanel } from './OperationsPanel'
import { TwinWorkspace } from '@/features/twin/TwinWorkspace'
import { ACTUATOR_COMPONENT, isCardCurrent, VARIABLE_COMPONENT } from '@/features/twin/twinLinks'
import { useTwinSelection } from '@/features/twin/twinSelection'
import { errorMessage } from '@/services/http'
import { TIMESTAMP_SOURCE_LABEL } from '@/types/api'

const HEALTH_STYLE = {
  healthy: { icon: ShieldCheck, cls: 'bg-ok-soft text-brand', ring: 'border-brand/20' },
  attention: { icon: TriangleAlert, cls: 'bg-warn-soft text-warn', ring: 'border-warn/30' },
  emergency: { icon: AlertOctagon, cls: 'bg-danger-soft text-danger', ring: 'border-danger/40' },
  offline: { icon: WifiOff, cls: 'bg-surface-2 text-ink-2', ring: 'border-line' },
  unknown: { icon: Sprout, cls: 'bg-surface-2 text-ink-2', ring: 'border-line' },
} as const

export function DashboardPage() {
  const { selected, isLoading: loadingDevices } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const live = useLive(id)
  const threshold = useSoilThreshold(id)
  const config = useConfig(id)
  const events = useEvents({ deviceId: id, pageSize: 6 }, !!id)
  const critical = useEvents({ deviceId: id, severities: ['critical', 'warning'], pageSize: 1 }, !!id)
  const system = useSystem()
  const { canControl: roleCanControl } = useAuth()
  const canControl = selected?.role ? selected.role !== 'viewer' : roleCanControl
  const runner = useCommandRunner(id)
  const { toast } = useToast()
  const qc = useQueryClient()
  const { selected: twinSel, nonce: twinNonce, source: twinSource, select: selectTwin } = useTwinSelection()
  const twinRef = useRef<HTMLElement>(null)
  // al elegir una tarjeta, el gemelo (más arriba) se acerca a la vista sólo si no se está viendo
  useEffect(() => {
    const el = twinRef.current
    if (twinSource !== 'tarjeta' || !el) return
    const r = el.getBoundingClientRect()
    if (r.top < 0 || r.top > window.innerHeight * 0.5) el.scrollIntoView({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [twinNonce, twinSource])

  const s = status.data
  const online = s?.connection === 'ONLINE' && !s.stale
  const t = online ? s.telemetry : null
  const pumpControls = selected && adapterCapabilityView(
    s?.adapter ?? selected.adapter, selected.simulated, service.kind,
    runtimeCapability(system.data?.adapters.find((adapter) => adapter.device_id === id)),
  ).supports('RIEGO_MANUAL')
  const health = gardenHealth(s?.stale ? 'OFFLINE' : s?.connection ?? 'UNKNOWN', t, threshold)
  const H = HEALTH_STYLE[health.level]
  const HealthIcon = H.icon

  const series = useMemo(() => {
    const rows = live.data ?? []
    return Object.fromEntries(VARIABLE_KEYS.map((k) => [k, rows.slice(-40).map((r) => r[k])])) as Record<(typeof VARIABLE_KEYS)[number], (number | null)[]>
  }, [live.data])
  const chartData = useMemo(() => (live.data ?? []).slice(-120).map((r) => ({ t: new Date(r.reference_at).getTime(), v: r.humedad_suelo })), [live.data])

  const lockouts = pumpBlockers(t, threshold, { manual: false, online })
  const sync = system.data?.cloud_sync
  const scenarios = useMutation({
    mutationFn: () => service.setScenario(id!, 'normal'),
    onSuccess: () => { toast({ tone: 'info', title: 'Escenario normal restablecido' }); void qc.invalidateQueries({ queryKey: ['live', id] }) },
    onError: (e) => toast({ tone: 'error', title: 'No se pudo cambiar el escenario', description: errorMessage(e) }),
  })

  if (!loadingDevices && !selected) {
    return <EmptyState title="No hay dispositivos disponibles" icon={<Sprout className="size-5" />}>Aún no se ha registrado ningún dispositivo. Revise la configuración del backend o sus permisos de acceso.</EmptyState>
  }
  if (status.error && !s) return <ErrorState error={status.error} onRetry={() => void status.refetch()} />

  const loading = status.isLoading || !s
  const sensor = (k: (typeof VARIABLE_KEYS)[number]) => s?.sensor_status[VARIABLES[k].sensor]

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting()}, jardinero`}
        subtitle="Resumen en vivo de tu jardín inteligente: humedad del suelo, nivel del tanque, clima y estado de los actuadores."
        actions={
          <>
            {s && <ConnectionPill connection={s.connection} reason={s.connection_reason} />}
            {s && <DataOriginBadge simulated={s.simulated} />}
            {s && <SourceBadge adapter={s.adapter} />}
          </>
        }
      />

      {/* Gemelo digital: representación principal (3D interactivo; SVG sólo como alternativa automática) */}
      <section ref={twinRef} aria-label="Gemelo digital" className="scroll-mt-20 space-y-3" data-testid="dashboard-twin">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><Boxes className="size-4 text-brand" aria-hidden />Gemelo digital</h2>
          <p className="text-xs text-ink-2">Toque una tarjeta o una pieza: se enfoca en el modelo y abre su ficha. Muestra únicamente lo reportado por el dispositivo.</p>
        </div>
        {id ? <TwinWorkspace deviceId={id} variant="dashboard" /> : <Skeleton className="h-[28rem] w-full" />}
      </section>

      {/* Estado general + conectividad */}
      <section aria-label="Estado general" className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card className={cn('jd-enter flex flex-col gap-4 border p-5 sm:flex-row sm:items-center', H.ring)} data-testid="garden-health" data-level={health.level}>
          {loading ? (
            <Skeleton className="h-20 w-full" />
          ) : (
            <>
              <span className={cn('grid size-16 shrink-0 place-items-center rounded-2xl', H.cls)}><HealthIcon className="size-8" aria-hidden /></span>
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Estado general del jardín</p>
                <p className="text-xl font-semibold text-ink">{health.title}</p>
                <ul className="mt-1 space-y-0.5 text-sm text-ink-2">{health.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              </div>
            </>
          )}
        </Card>
        <Card className="jd-enter p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Comunicación</p>
          {loading ? <Skeleton className="mt-3 h-16 w-full" /> : (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-ink-2">Fuente activa</dt><dd className="text-right font-medium text-ink">{ADAPTER_LABEL[s.adapter] ?? s.adapter}</dd>
              <dt className="text-ink-2">Última actualización</dt><dd className="text-right font-medium tabular text-ink" title={fmtDateTime(s.last_seen_at)}>{fmtAgo(s.last_seen_at)}</dd>
              <dt className="text-ink-2">Última medición</dt><dd className="text-right tabular text-ink" title={s.last_timestamp_source ? TIMESTAMP_SOURCE_LABEL[s.last_timestamp_source] : undefined}>{s.last_measurement_at ? fmtDateTime(s.last_measurement_at) : s.last_reference_at ? `Recibida ${fmtDateTime(s.last_reference_at)} · sin hora UTC del dispositivo` : '—'}</dd>
              <dt className="text-ink-2">Sincronización cloud</dt>
              <dd className="flex items-center justify-end gap-1.5 text-right text-ink" data-testid="cloud-sync">
                {!sync?.enabled ? (<><CloudOff className="size-3.5 text-ink-2" aria-hidden />No activa (modo local)</>) : sync.online ? (<><Cloud className="size-3.5 text-brand" aria-hidden />Al día{sync.pending ? ` · ${sync.pending} en cola` : ''}</>) : (<><CloudOff className="size-3.5 text-warn" aria-hidden /><span className="text-warn">Sin conexión{sync.pending ? ` · ${sync.pending} en cola` : ''}</span></>)}
              </dd>
            </dl>
          )}
        </Card>
      </section>

      {/* Cinco variables medidas */}
      <section aria-label="Variables medidas" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {VARIABLE_KEYS.map((k) => (
          <MetricCard key={k} variable={k} value={t?.[k]} quality={t ? sensor(k) : undefined} at={t?.reference_at} atSource={t?.timestamp_source} history={series[k]} loading={loading}
            onSelect={() => selectTwin(VARIABLE_COMPONENT[k], 'tarjeta')} current={isCardCurrent(twinSel, k)} />
        ))}
      </section>

      {/* Actuadores */}
      <section aria-label="Actuadores" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <ActuatorCard testId="card-pump" onSelect={() => selectTwin(ACTUATOR_COMPONENT.bomba, 'tarjeta')} current={isCardCurrent(twinSel, 'bomba')} icon={<Droplets className="size-[18px]" />} title="Bomba de riego" tone="water" on={t ? t.bomba : null} onLabel="Regando" offLabel="Apagada" mode={t?.modo_bomba} loading={loading}
          detail={t?.bomba ? 'Bomba sumergible de 12 V en marcha.' : t?.bloqueo_tiempo ? 'Bloqueo por tiempo reportado.' : t && lockouts.length ? <span>Según las lecturas: {lockouts.map(reasonLabel).join(' · ')}</span> : undefined} />
        <ActuatorCard testId="card-light" onSelect={() => selectTwin(ACTUATOR_COMPONENT.iluminacion, 'tarjeta')} current={isCardCurrent(twinSel, 'iluminacion')} icon={<Lightbulb className="size-[18px]" />} title="Iluminación" tone="light" on={t ? t.iluminacion : null} onLabel="Encendida" offLabel="Apagada" mode={t?.modo_iluminacion} loading={loading}
          detail="Independiente del indicador del tanque." />
        <ActuatorCard testId="card-alarm" onSelect={() => selectTwin(ACTUATOR_COMPONENT.alarma, 'tarjeta')} current={isCardCurrent(twinSel, 'alarma')} icon={<Siren className="size-[18px]" />} title="Alarma sonora" tone="danger" on={t ? t.buzzer : null} onLabel="Sonando" offLabel="Silenciada" loading={loading} pulse
          detail={t ? `Indicador del tanque: ${t.indicador ?? 'N/D'}` : undefined} />
        <Card className="jd-enter jd-lift twin-card p-4" data-testid="card-led" aria-current={isCardCurrent(twinSel, 'led') ? 'true' : undefined}>
          <button type="button" className="twin-card-hit" data-testid="card-led-select" aria-label="Ver el indicador del tanque (LED) en el gemelo 3D" onClick={() => selectTwin(ACTUATOR_COMPONENT.led, 'tarjeta')} />
          <p className="text-sm font-medium text-ink-2">Indicador del tanque (LED)</p>
          {loading ? <Skeleton className="mt-4 h-8 w-32" /> : (
            <div className="mt-3 flex items-center gap-3" role="img" aria-label={`LED ${t?.indicador ?? 'sin dato'}`}>
              {(['VERDE', 'AMARILLO', 'ROJO'] as const).map((c) => (
                <span key={c} className={cn('grid size-9 place-items-center rounded-full border-2 text-[10px] font-bold transition-opacity', t?.indicador === c ? 'opacity-100' : 'opacity-20')}
                  style={{ background: { VERDE: '#22c55e', AMARILLO: '#f59e0b', ROJO: '#ef4444' }[c], borderColor: 'var(--jd-surface)', boxShadow: t?.indicador === c ? `0 0 0 2px ${{ VERDE: '#22c55e', AMARILLO: '#f59e0b', ROJO: '#ef4444' }[c]}55` : 'none' }} aria-hidden />
              ))}
              <span className="text-sm font-medium text-ink">{t?.indicador ? { VERDE: 'Seguro', AMARILLO: 'Advertencia', ROJO: 'Emergencia' }[t.indicador] : 'N/D'}</span>
            </div>
          )}
        </Card>
      </section>

      <OperationsPanel />

      {/* Gráfica + tanque */}
      <section className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
        <Card>
          <CardHeader icon={<Droplets className="size-4" />} title="Humedad del suelo · reciente" subtitle={`${threshold === null ? 'Umbral no disponible' : `Umbral configurado: ${fmtNumber(threshold, 0)} %`} · indicador relativo calibrado`}
            action={<LinkButton variant="ghost" size="sm" to="/historico">Ver histórico <ArrowRight className="size-3.5" /></LinkButton>} />
          <CardBody>
            {live.isLoading ? <Skeleton className="h-60 w-full" /> : live.error ? <ErrorState error={live.error} onRetry={() => void live.refetch()} /> : chartData.length < 2 ? (
              <EmptyState title="Aún no hay suficientes mediciones">La gráfica aparecerá en cuanto lleguen las primeras lecturas.</EmptyState>
            ) : (
              <TimeSeriesChart data={chartData} color={VARIABLES.humedad_suelo.color} unit="%" digits={1} label="Humedad del suelo en el tiempo con umbral configurado" threshold={threshold === null ? undefined : { value: threshold, label: `Umbral ${fmtNumber(threshold, 0)} %` }} domain={[0, 100]} />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader icon={<Droplets className="size-4" />} title="Distancia ultrasónica" subtitle="Sensor HC-SR04 sobre el tanque" />
          <CardBody>{loading ? <Skeleton className="h-52 w-full" /> : <TankGauge distance={t?.distancia_tanque_cm ?? null} />}</CardBody>
        </Card>
      </section>

      {/* Actividad, alertas, acciones */}
      <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader icon={<Bell className="size-4" />} title="Actividad reciente" action={<LinkButton variant="ghost" size="sm" to="/alertas">Ver todo <ArrowRight className="size-3.5" /></LinkButton>} />
          <CardBody>
            {events.isLoading ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div> : events.error ? <ErrorState error={events.error} onRetry={() => void events.refetch()} /> : events.data?.items.length ? (
              <ul className="divide-y divide-line">{events.data.items.map((e) => <EventItem key={e.id} e={e} />)}</ul>
            ) : <EmptyState title="Sin actividad registrada">Los eventos de riego, iluminación y alertas aparecerán aquí.</EmptyState>}
          </CardBody>
        </Card>

        <div className="space-y-4">
          <Card data-testid="alerts-summary">
            <CardHeader icon={<ShieldAlert className="size-4" />} title="Resumen de alertas" />
            <CardBody className="space-y-2">
              {critical.isLoading ? <Skeleton className="h-12 w-full" /> : (
                <>
                  <div className="flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-sm"><span className="text-ink-2">Alertas e incidencias registradas</span><strong className="tabular text-ink">{critical.data ? critical.data.total : 'N/D'}</strong></div>
                  {health.level === 'emergency' && <p className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger"><AlertOctagon className="size-4 shrink-0" aria-hidden />{health.reasons[0]}</p>}
                  {health.level === 'attention' && <p className="flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn"><TriangleAlert className="size-4 shrink-0" aria-hidden />{health.reasons[0]}</p>}
                </>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader icon={<Zap className="size-4" />} title="Acciones rápidas" />
            <CardBody className="flex flex-col gap-2">
              <LinkButton variant="soft" to="/control"><Droplets className="size-4" />Ir al control manual</LinkButton>
              <Button variant="secondary" disabled={!canControl || !online || !t?.bomba || !pumpControls} loading={runner.sending}
                title={!canControl ? 'Su rol no permite controlar actuadores' : !pumpControls ? 'La fuente actual no declara esta orden' : undefined}
                onClick={() => runner.run({ comando: 'RIEGO_MANUAL', estado: 'OFF' })}>Detener bomba</Button>
              {service.capabilities.simulatorControls && s?.simulated && (
                <Button variant="ghost" onClick={() => scenarios.mutate()} loading={scenarios.isPending} disabled={!canControl}>Restablecer escenario normal</Button>
              )}
              <LinkButton variant="ghost" to="/configuracion">{s?.adapter === 'serial_usb' ? 'Consultar configuración' : 'Ajustar parámetros'}{config.data?.status === 'PENDIENTE' && <Badge tone="warn">pendiente</Badge>}</LinkButton>
            </CardBody>
          </Card>
        </div>
      </section>
    </div>
  )
}
