import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Cpu, FlaskConical, Plug } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { ConnectionPill, DataOriginBadge, SourceBadge } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Field, Select } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/useAuth'
import { useDevices } from '@/hooks/useDevices'
import { useConfig, useInventory, useQualityErrors, useQualitySummary, useStatus, useSystem } from '@/hooks/queries'
import { useToast } from '@/hooks/useToast'
import { ADAPTER_LABEL, fmtAgo, fmtDateTime, fmtNumber, QUALITY_LABEL } from '@/lib/format'
import { service } from '@/services'
import { errorMessage } from '@/services/http'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { InventoryItem, Quality, SensorKey } from '@/types/api'

const QUALITY_ERROR_LABEL: Record<string, string> = {
  FUERA_DE_RANGO: 'Fuera de rango', SENSOR_FALLO: 'Fallo de sensor', ESQUEMA_INVALIDO: 'Mensaje inválido',
  DUPLICADO: 'Duplicado', FUERA_DE_ORDEN: 'Fuera de orden', DISPOSITIVO_NO_REGISTRADO: 'Dispositivo no registrado', RELOJ_NO_CONFIABLE: 'Reloj no confiable',
}

const SENSORS: { key: SensorKey; label: string }[] = [
  { key: 'suelo', label: 'Humedad del suelo (resistivo)' },
  { key: 'distancia', label: 'Ultrasónico HC-SR04' },
  { key: 'luz', label: 'Fotorresistencia LDR' },
  { key: 'temperatura', label: 'DHT11 · temperatura' },
  { key: 'humedad_aire', label: 'DHT11 · humedad del aire' },
]

/** El GPIO sólo se muestra si fue declarado en el inventario: el cableado real no se presupone. */
/** Diagnóstico del enlace USB serial: sólo muestra lo que el backend informa (nada se inventa). */
function SerialDetails({ d }: { d: Record<string, unknown> }) {
  if (d.transport !== 'USB_SERIAL') return null
  const age = typeof d.last_frame_age_s === 'number' ? `${d.last_frame_age_s} s` : 'sin bloques recibidos'
  const rows: Array<[string, string]> = [
    ['Puerto', `${String(d.port)} · ${String(d.baudrate)} baudios${d.exclusive ? ' · acceso exclusivo' : ''}`],
    ['Puerto abierto', d.port_open ? 'sí' : 'no'],
    ['Bloques válidos / parciales / descartados', `${String(d.frames_ok)} / ${String(d.frames_partial)} / ${String(d.frames_discarded)}`],
    ['Último bloque hace', age],
    ['Reinicios de la placa / reconexiones', `${String(d.device_resets)} / ${String(d.reconnects)}`],
    ['Sesión (sintetizada)', String(d.session_synthetic)],
  ]
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs" data-testid="serial-details">
      {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-ink-2">{k}</dt><dd className="text-right font-mono text-ink">{v}</dd></div>))}
    </dl>
  )
}

function gpioLabel(items: InventoryItem[] | undefined, key: SensorKey): string {
  const g = items?.find((i) => i.clase === 'sensor' && i.componente === key)?.gpio
  return g == null ? 'Sin asignar' : `GPIO ${g}`
}

export default function DevicesPage() {
  const { selected, devices, refetch } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const config = useConfig(id)
  const system = useSystem()
  const qSummary = useQualitySummary(id)
  const inventory = useInventory(id)
  const qErrors = useQualityErrors(id, 10)
  const { isAdmin, canControl } = useAuth()
  const { toast } = useToast()
  const qc = useQueryClient()
  const [kind, setKind] = useState<'http' | 'mqtt' | 'rainmaker' | 'serial_usb'>('mqtt')
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: () => service.listScenarios(), enabled: service.capabilities.simulatorControls && !!selected?.simulated })
  const [faults, setFaults] = useState<Record<string, boolean>>({})

  const scenario = useMutation({
    mutationFn: (s: string) => service.setScenario(id!, s),
    onSuccess: () => { toast({ tone: 'info', title: 'Escenario aplicado' }); void qc.invalidateQueries({ queryKey: ['live', id] }) },
    onError: (e) => toast({ tone: 'error', title: 'No se pudo aplicar', description: errorMessage(e) }),
  })
  const fault = useMutation({
    mutationFn: (v: { sensor: 'distancia' | 'suelo' | 'luz' | 'dht'; active: boolean }) => service.setFault(id!, v.sensor, v.active),
    onSuccess: (_, v) => setFaults((f) => ({ ...f, [v.sensor]: v.active })),
    onError: (e) => toast({ tone: 'error', title: 'No se pudo cambiar el fallo', description: errorMessage(e) }),
  })
  const swap = useMutation({
    mutationFn: () => service.switchAdapter(id!, kind),
    onSuccess: () => { toast({ tone: 'success', title: `Fuente cambiada a ${ADAPTER_LABEL[kind]}` }); refetch(); void qc.invalidateQueries({ queryKey: ['system'] }) },
    onError: (e) => toast({ tone: 'error', title: 'No se pudo cambiar la fuente', description: errorMessage(e) }),
  })

  if (!selected) return <EmptyState title="No hay dispositivos" />
  if (status.error && !status.data) return <ErrorState error={status.error} onRetry={() => void status.refetch()} />
  const s = status.data
  const t = s?.telemetry
  const health = system.data?.adapters.find((a) => a.device_id === id)
  const cfg = config.data
  const opts = system.data?.real_adapter_options ?? {}
  const isReal = !selected.simulated

  return (
    <div className="space-y-5">
      <PageHeader title="Dispositivos y diagnóstico" subtitle="Identidad, conectividad, sensores, valores ADC y estado de los adaptadores de comunicación." />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {devices.map((d) => (
          <Card key={d.id} className={`p-4 ${d.id === id ? 'ring-2 ring-accent/50' : ''}`} data-testid={`device-${d.id}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><p className="flex items-center gap-2 font-semibold text-ink"><Cpu className="size-4 text-brand" aria-hidden /><span className="truncate">{d.name}</span></p><p className="mt-0.5 font-mono text-xs text-ink-2">{d.id}</p></div>
              <DataOriginBadge simulated={d.simulated} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2"><ConnectionPill connection={d.connection} /><SourceBadge adapter={d.adapter} /></div>
            <p className="mt-2 text-xs text-ink-2">Último mensaje: {fmtAgo(d.last_seen_at)}</p>
            {!d.configured && <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">Dispositivo físico sin adaptador configurado. Defina las variables de entorno de HTTP, MQTTS o RainMaker (ver README) y active una fuente.</p>}
          </Card>
        ))}
      </div>

      {!s ? <Skeleton className="h-64 w-full" /> : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Estado de sensores" subtitle={`${s.name} · último mensaje ${fmtDateTime(s.last_seen_at)}`} />
            <CardBody>
              <table className="w-full text-sm" data-testid="sensor-table">
                <thead className="text-left text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-1.5 font-medium">Sensor</th><th className="font-medium">Conexión</th><th className="text-right font-medium">Calidad</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {SENSORS.map((x) => {
                    const q: Quality = s.sensor_status[x.key] ?? 'SIN_DATO'
                    return (<tr key={x.key}><td className="py-2 text-ink">{x.label}</td><td className="font-mono text-xs text-ink-2">{gpioLabel(inventory.data, x.key)}</td><td className="text-right"><Badge tone={q === 'OK' ? 'ok' : 'danger'}>{QUALITY_LABEL[q]}</Badge></td></tr>)
                  })}
                </tbody>
              </table>
              <h4 className="mt-5 text-sm font-semibold text-ink">ADC de 12 bits (media móvil de 8 muestras)</h4>
              <dl className="mt-2 grid grid-cols-2 gap-3 text-sm" data-testid="adc">
                {[['Suelo · filtrado', t?.adc_suelo], ['Suelo · crudo', t?.adc_suelo_crudo], ['LDR · filtrado', t?.adc_luz], ['LDR · crudo', t?.adc_luz_crudo]].map(([l, v]) => (
                  <div key={String(l)} className="rounded-lg bg-surface-2 px-3 py-2"><dt className="text-xs text-ink-2">{l as string}</dt><dd className="font-mono text-base tabular text-ink">{v == null ? 'N/D' : fmtNumber(v as number, 0)}</dd></div>
                ))}
              </dl>
            </CardBody>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader icon={<Plug className="size-4" />} title="Adaptadores de comunicación" />
              <CardBody>
                {system.isLoading ? <Skeleton className="h-24 w-full" /> : system.error ? <ErrorState error={system.error} onRetry={() => void system.refetch()} /> : !system.data?.adapters.length ? <EmptyState title="Sin adaptadores activos" /> : (
                  <ul className="space-y-3">
                    {system.data.adapters.map((a) => (
                      <li key={a.device_id} className="rounded-xl border border-line p-3 text-sm" data-testid="adapter-health">
                        <div className="flex items-center justify-between gap-2"><span className="font-medium text-ink">{ADAPTER_LABEL[a.kind]}</span><Badge tone={a.state === 'running' ? 'ok' : a.state === 'pending_validation' ? 'warn' : 'danger'}>{{ running: 'Activo', stopped: 'Detenido', error: 'Error', pending_validation: 'Pendiente de validación' }[a.state]}</Badge></div>
                        <p className="font-mono text-xs text-ink-2">{a.device_id}</p>
                        <p className="mt-1 text-xs text-ink-2">{a.messages_received === null ? 'Contadores del adaptador: no disponibles desde la nube (los gestiona el puente local).' : `Mensajes ${a.messages_received} · inválidos ${a.invalid_messages ?? 'N/D'} · duplicados ${a.duplicates ?? 'N/D'} · reconexiones ${a.reconnects ?? 'N/D'}`}</p>
                        {a.last_error && <p className="mt-1 text-xs text-danger">Último error: {a.last_error}</p>}
                        {a.read_only && <p className="mt-1 text-xs font-medium text-warn" data-testid="adapter-read-only">Sólo lectura: no admite órdenes ni configuración.</p>}
                        {a.details && <SerialDetails d={a.details} />}
                        {a.note && <p className="mt-1 text-xs text-ink-2">{a.note}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                {system.data && (
                  <p className="mt-3 text-xs text-ink-2" data-testid="sync-info">
                    Sincronización cloud: {system.data.cloud_sync.enabled ? (system.data.cloud_sync.online ? `al día · ${system.data.cloud_sync.pending ?? 0} en cola` : `sin conexión · ${system.data.cloud_sync.pending ?? 0} en cola${system.data.cloud_sync.last_error ? ` · ${system.data.cloud_sync.last_error}` : ''}`) : 'no activa (modo local)'}.
                    {system.data.retention_days === null ? 'Retención: no informada por esta fuente.' : `Retención: ${system.data.retention_days} días; filas consolidadas cada ${system.data.persist_interval_s ?? 'N/D'} s.`}
                  </p>
                )}
              </CardBody>
            </Card>

            {service.capabilities.adapterSwitch && isReal && (
              <Card>
                <CardHeader title="Fuente de comunicación del dispositivo real" subtitle="Requiere rol de administrador y variables de entorno configuradas." />
                <CardBody className="space-y-3">
                  <Field label="Adaptador" htmlFor="kind">
                    <Select id="kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} disabled={!isAdmin}>
                      {(['serial_usb', 'http', 'mqtt', 'rainmaker'] as const).map((k) => <option key={k} value={k} disabled={!!opts[k]}>{ADAPTER_LABEL[k]}{opts[k] ? ` — falta ${opts[k]}` : ''}</option>)}
                    </Select>
                  </Field>
                  <Button variant="primary" loading={swap.isPending} disabled={!isAdmin || !!opts[kind]} onClick={() => swap.mutate()}>Activar adaptador</Button>
                  {!isAdmin && <p className="text-xs text-ink-2">Sólo los administradores pueden cambiar la fuente.</p>}
                </CardBody>
              </Card>
            )}

            {service.capabilities.simulatorControls && selected.simulated && (
              <Card data-testid="sim-controls">
                <CardHeader icon={<FlaskConical className="size-4" />} title="Simulador: escenarios y fallos" subtitle="Escenarios reproducibles de demostración (datos siempre marcados como simulados)." />
                <CardBody className="space-y-4">
                  <Field label="Escenario" htmlFor="scenario" hint={scenarios.data?.find((x) => x.id === s.scenario)?.description}>
                    <Select id="scenario" value={s.scenario ?? 'normal'} disabled={!canControl || scenario.isPending} onChange={(e) => scenario.mutate(e.target.value)}>
                      {(scenarios.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                    </Select>
                  </Field>
                  <div>
                    <p className="mb-2 text-sm font-medium text-ink">Inyectar fallo de sensor</p>
                    <ul className="space-y-2">
                      {([['distancia', 'Ultrasónico'], ['suelo', 'Humedad del suelo'], ['luz', 'LDR'], ['dht', 'DHT11']] as const).map(([k, l]) => (
                        <li key={k} className="flex items-center justify-between text-sm"><label htmlFor={`fault-${k}`} className="text-ink">{l}</label>
                          <Switch id={`fault-${k}`} checked={!!faults[k]} disabled={!canControl} onCheckedChange={(v) => fault.mutate({ sensor: k, active: v })} aria-label={`Fallo de ${l}`} /></li>
                      ))}
                    </ul>
                  </div>
                </CardBody>
              </Card>
            )}

            {service.capabilities.quality && (
              <Card data-testid="quality-panel">
                <CardHeader title="Calidad de datos" subtitle="Lecturas descartadas: el valor original se conserva sólo aquí; nunca se muestra como 0." />
                <CardBody className="space-y-3">
                  {qSummary.isLoading ? <Skeleton className="h-16 w-full" /> : qSummary.error ? <ErrorState error={qSummary.error} onRetry={() => void qSummary.refetch()} /> : !qSummary.data?.total ? (
                    <EmptyState title="Sin incidencias de calidad">No se han descartado lecturas ni mensajes.</EmptyState>
                  ) : (
                    <>
                      <ul className="flex flex-wrap gap-2" data-testid="quality-summary">
                        {Object.entries(qSummary.data.por_tipo).map(([tipo, n]) => (
                          <li key={tipo}><Badge tone="warn">{QUALITY_ERROR_LABEL[tipo] ?? tipo}: {n}</Badge></li>
                        ))}
                      </ul>
                      <p className="text-xs text-ink-2">Total: {qSummary.data.total.toLocaleString('es-CO')} incidencias.</p>
                    </>
                  )}
                  {!!qErrors.data?.items.length && (
                    <ul className="divide-y divide-line text-sm" data-testid="quality-errors">
                      {qErrors.data.items.map((e) => (
                        <li key={e.id} className="py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-ink">{QUALITY_ERROR_LABEL[e.tipo] ?? e.tipo}{e.sensor ? ` · ${e.sensor}` : ''}</span>
                            <span className="text-xs text-ink-2">{fmtDateTime(e.detected_at)}</span>
                          </div>
                          <p className="text-xs text-ink-2">{e.detalle}{e.valor_original !== null ? ` · valor descartado: ${fmtNumber(e.valor_original, 1)}` : ''}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>
            )}

            <Card>
              <CardHeader title="Configuración activa" />
              <CardBody>
                {!cfg ? <Skeleton className="h-16 w-full" /> : (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                    <dt className="text-ink-2">Versión deseada / aplicada</dt><dd className="text-right tabular text-ink">v{cfg.desired_version} / {cfg.applied_version === null ? '—' : `v${cfg.applied_version}`}</dd>
                    <dt className="text-ink-2">Valores {cfg.applied ? 'aplicados' : 'deseados (sin confirmar por el dispositivo)'}</dt><dd />
                    <dt className="text-ink-2">Umbral humedad</dt><dd className="text-right tabular text-ink">{(cfg.applied ?? cfg.desired).umbral_humedad_suelo_pct} %</dd>
                    <dt className="text-ink-2">Umbral iluminación</dt><dd className="text-right tabular text-ink">{(cfg.applied ?? cfg.desired).umbral_iluminacion_pct} %</dd>
                    <dt className="text-ink-2">Estado</dt><dd className="text-right text-ink">{cfg.status}</dd>
                  </dl>
                )}
                {health?.connected === false && <p className="mt-3 text-xs text-warn">El adaptador no tiene enlace activo con el dispositivo.</p>}
              </CardBody>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
