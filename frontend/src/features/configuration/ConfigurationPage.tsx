import { zodResolver } from '@hookform/resolvers/zod'
import { CheckCircle2, Clock, Lock, RotateCcw, Save, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { EventItem } from '@/components/EventItem'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useAuth } from '@/hooks/useAuth'
import { useDevices } from '@/hooks/useDevices'
import { useConfig, useEvents } from '@/hooks/queries'
import { useToast } from '@/hooks/useToast'
import { fmtDateTime, fmtNumber } from '@/lib/format'
import { service } from '@/services'
import { ApiError, errorMessage } from '@/services/http'
import type { ConfigState, ConfigValues } from '@/types/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'

const num = (label: string, min: number, max: number, int = false) => {
  let n = z.coerce.number({ error: `${label}: ingrese un número` })
  if (int) n = n.int(`${label}: use un número entero`)
  return n.min(min, `${label}: mínimo ${min}`).max(max, `${label}: máximo ${max}`)
}
export const configSchema = z.object({
  umbral_humedad_suelo_pct: num('Umbral de humedad', 0, 100),
  umbral_iluminacion_pct: num('Umbral de iluminación', 0, 100),
  duracion_manual_s: num('Duración manual', 1, 30, true),
  intervalo_telemetria_s: num('Intervalo de telemetría', 2, 300, true),
})

const FIELDS: { key: keyof ConfigValues; label: string; unit: string; hint: string; step: string }[] = [
  { key: 'umbral_humedad_suelo_pct', label: 'Umbral de humedad del suelo', unit: '%', hint: 'La bomba automática riega con humedad estrictamente inferior (0–100 %).', step: '0.5' },
  { key: 'umbral_iluminacion_pct', label: 'Umbral de iluminación ambiental', unit: '%', hint: 'La luz se enciende en automático con valor igual o inferior (0–100 %).', step: '0.5' },
  { key: 'duracion_manual_s', label: 'Duración de riego manual propuesta', unit: 's', hint: 'Entre 1 y 30 s; nunca supera el límite crítico de 30 s.', step: '1' },
  { key: 'intervalo_telemetria_s', label: 'Intervalo de telemetría Wi-Fi', unit: 's', hint: 'Entre 2 y 300 s. Menos intervalo = más filas en la base de datos.', step: '1' },
]

const STATUS = {
  CONFIRMADA: { tone: 'ok' as const, label: 'Confirmada por el dispositivo', icon: CheckCircle2 },
  PENDIENTE: { tone: 'warn' as const, label: 'Pendiente de confirmación', icon: Clock },
  RECHAZADA: { tone: 'danger' as const, label: 'Rechazada por el dispositivo', icon: XCircle },
  SIN_CONFIRMAR: { tone: 'neutral' as const, label: 'Sin confirmar', icon: Clock },
}

function StateComparison({ c }: { c: ConfigState }) {
  const st = STATUS[c.status]
  const Icon = st.icon
  return (
    <Card data-testid="config-state">
      <CardHeader title="Deseada vs. aplicada" subtitle="La configuración aplicada es la que el dispositivo declara tener activa." action={<Badge tone={st.tone} data-testid="config-status"><Icon className="size-3.5" />{st.label}</Badge>} />
      <CardBody>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-ink-2">Versión deseada</p><p className="text-lg font-semibold tabular" data-testid="desired-version">v{c.desired_version}</p><p className="text-xs text-ink-2">{fmtDateTime(c.desired_updated_at)}{c.desired_updated_by ? ` · ${c.desired_updated_by}` : ''}</p></div>
          <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-ink-2">Versión aplicada</p><p className="text-lg font-semibold tabular" data-testid="applied-version">{c.applied_version === null ? '—' : `v${c.applied_version}`}</p><p className="text-xs text-ink-2">{c.applied_at ? fmtDateTime(c.applied_at) : 'Sin confirmación'}</p></div>
        </div>
        <table className="mt-4 w-full text-sm">
          <thead className="text-xs uppercase tracking-wide text-ink-2"><tr><th className="py-1.5 text-left font-medium">Parámetro</th><th className="text-right font-medium">Deseada</th><th className="text-right font-medium">Aplicada</th></tr></thead>
          <tbody className="divide-y divide-line">
            {FIELDS.map((f) => {
              const d = c.desired[f.key]
              const a = c.applied?.[f.key]
              return (
                <tr key={f.key}>
                  <td className="py-2 text-ink">{f.label}</td>
                  <td className="text-right tabular text-ink">{fmtNumber(d, 1).replace(',0', '')} {f.unit}</td>
                  <td className={`text-right tabular ${a !== undefined && a !== d ? 'font-semibold text-warn' : 'text-ink'}`}>{a === undefined ? '—' : `${fmtNumber(a, 1).replace(',0', '')} ${f.unit}`}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {c.reject_reason && <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{c.reject_reason}</p>}
      </CardBody>
    </Card>
  )
}

function ConfigForm({ id, cfg, readOnly, usb }: { id: string; cfg: ConfigState; readOnly: boolean; usb: boolean }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [confirm, setConfirm] = useState<'save' | 'restore' | null>(null)
  const form = useForm<ConfigValues>({ resolver: zodResolver(configSchema) as never, values: cfg.desired })
  const { register, handleSubmit, formState: { errors, isDirty }, reset, getValues } = form

  const save = useMutation({
    mutationFn: (v: ConfigValues) => service.updateConfig(id, v, cfg.desired_version),
    onSuccess: (c) => { qc.setQueryData(['config', id], c); setConfirm(null); toast({ tone: 'success', title: `Configuración v${c.desired_version} guardada`, description: 'Pendiente de confirmación del dispositivo.' }) },
    onError: (e) => {
      setConfirm(null)
      if (e instanceof ApiError && e.code === 'CONFIG_VERSION_CONFLICT') void qc.invalidateQueries({ queryKey: ['config', id] })
      toast({ tone: 'error', title: 'No se guardó la configuración', description: errorMessage(e) })
    },
  })
  const restore = useMutation({
    mutationFn: () => service.restoreConfig(id),
    onSuccess: (c) => { qc.setQueryData(['config', id], c); setConfirm(null); reset(c.desired); toast({ tone: 'success', title: 'Valores iniciales restaurados', description: 'Pendiente de confirmación del dispositivo.' }) },
    onError: (e) => { setConfirm(null); toast({ tone: 'error', title: 'No se pudo restaurar', description: errorMessage(e) }) },
  })

  const pending = getValues()
  const changes = FIELDS.filter((f) => Number(pending[f.key]) !== cfg.desired[f.key])

  return (
    <Card>
      <CardHeader title="Parámetros configurables" subtitle="Se guardan como configuración deseada y se envían al dispositivo." />
      <CardBody>
        <form noValidate className="space-y-4" onSubmit={handleSubmit(() => setConfirm('save'))} data-testid="config-form">
          {FIELDS.map((f) => (
            <Field key={f.key} label={`${f.label} (${f.unit})`} htmlFor={f.key} hint={f.hint} error={errors[f.key]?.message}>
              <Input id={f.key} type="number" inputMode="decimal" step={f.step} disabled={readOnly} aria-invalid={!!errors[f.key]} {...register(f.key)} />
            </Field>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="submit" variant="primary" disabled={readOnly || !isDirty} data-testid="config-save"><Save className="size-4" />Guardar cambios</Button>
            <Button variant="ghost" disabled={readOnly || !isDirty} onClick={() => reset(cfg.desired)}>Descartar</Button>
            <Button variant="secondary" disabled={readOnly} onClick={() => setConfirm('restore')} data-testid="config-restore"><RotateCcw className="size-4" />Restaurar valores iniciales</Button>
          </div>
          {readOnly && <p className="text-sm text-ink-2">{usb ? 'El firmware USB no ofrece configuración remota.' : 'Su rol sólo permite consultar la configuración.'}</p>}
        </form>
      </CardBody>

      <Dialog open={confirm === 'save'} onOpenChange={(o) => !o && setConfirm(null)} title="Confirmar cambios" description="El dispositivo aplicará estos valores y confirmará la nueva versión.">
        <ul className="space-y-1.5 text-sm">
          {changes.map((f) => (<li key={f.key} className="flex justify-between gap-3"><span className="text-ink-2">{f.label}</span><span className="tabular text-ink">{cfg.desired[f.key]} → <strong>{Number(pending[f.key])}</strong> {f.unit}</span></li>))}
          {!changes.length && <li className="text-ink-2">Sin diferencias.</li>}
        </ul>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(configSchema.parse(getValues()))} data-testid="config-confirm">Guardar</Button>
        </div>
      </Dialog>
      <Dialog open={confirm === 'restore'} onOpenChange={(o) => !o && setConfirm(null)} title="Restaurar valores iniciales" description="Humedad 50 %, iluminación 3 %, riego manual 10 s e intervalo de 5 s.">
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>Cancelar</Button>
          <Button variant="primary" loading={restore.isPending} onClick={() => restore.mutate()}>Restaurar</Button>
        </div>
      </Dialog>
    </Card>
  )
}

export default function ConfigurationPage() {
  const { selected } = useDevices()
  const id = selected?.id
  const cfg = useConfig(id)
  const { canControl: roleCanControl } = useAuth()
  const canControl = selected?.role ? selected.role !== 'viewer' : roleCanControl
  const changes = useEvents({ deviceId: id, types: ['CONFIG_CHANGE', 'CONFIG_APPLIED'], pageSize: 6 }, !!id)
  if (!selected) return <EmptyState title="Seleccione un dispositivo" />
  if (cfg.error && !cfg.data) return <ErrorState error={cfg.error} onRetry={() => void cfg.refetch()} />
  const c = cfg.data
  return (
    <div className="space-y-5">
      <PageHeader title="Configuración" subtitle="Consulte y edite los parámetros del jardín. Los límites de protección del firmware se muestran como críticos y no son editables." />
      {!c ? <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-96" /><Skeleton className="h-96" /></div> : (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <ConfigForm key={c.desired_version} id={selected.id} cfg={c} usb={selected.adapter === 'serial_usb'} readOnly={!canControl || selected.adapter === 'serial_usb'} />
            <StateComparison c={c} />
          </div>
          <Card data-testid="critical-limits">
            <CardHeader icon={<Lock className="size-4" />} title="Límites críticos de protección" subtitle="Aplicados por la ESP32 de forma independiente. No se pueden modificar desde la aplicación." />
            <CardBody>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {c.critical_limits.map((l) => (
                  <li key={l.key} className="rounded-xl border border-line p-3">
                    <p className="flex items-center gap-1.5 text-xs text-ink-2"><Lock className="size-3" aria-hidden />{l.label}</p>
                    <p className="mt-1 text-xl font-semibold tabular text-ink">{l.value} <span className="text-sm font-normal text-ink-2">{l.unit}</span></p>
                    <p className="mt-1 text-xs text-ink-2">{l.description}</p>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Registro de cambios" subtitle="Auditoría de cambios de parámetros y su aplicación" />
            <CardBody>
              {changes.data?.items.length ? <ul className="divide-y divide-line">{changes.data.items.map((e) => <EventItem key={e.id} e={e} />)}</ul> : <EmptyState title="Sin cambios registrados" />}
            </CardBody>
          </Card>
        </>
      )}
    </div>
  )
}
