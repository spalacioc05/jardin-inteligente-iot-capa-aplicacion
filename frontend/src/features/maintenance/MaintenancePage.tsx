import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Download, Lock, Wrench } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select, inputCls } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useAuth } from '@/hooks/useAuth'
import { useDevices } from '@/hooks/useDevices'
import { useToast } from '@/hooks/useToast'
import { downloadText } from '@/lib/download'
import { fmtDateTime } from '@/lib/format'
import {
  DETAIL_MAX, REASON_MAX, componentLabel, componentOptions, fromLocalInput, maintenanceFileName, maintenanceToCsv, toLocalInput, validateForm,
  type FormErrors, type MaintenanceForm,
} from '@/lib/maintenance'
import { service } from '@/services'
import { errorMessage } from '@/services/http'
import type { MaintenanceEntry } from '@/types/api'

const emptyForm = (): MaintenanceForm => ({ type: '', component: '', detail: '', performedAt: toLocalInput(new Date()) })

export default function MaintenancePage() {
  const { selected } = useDevices()
  const { canControl } = useAuth()
  const { toast } = useToast()
  const qc = useQueryClient()
  const id = selected?.id
  const [form, setForm] = useState<MaintenanceForm>(emptyForm)
  const [errors, setErrors] = useState<FormErrors>({})
  const [typeFilter, setTypeFilter] = useState('')
  const [showVoided, setShowVoided] = useState(true)
  const [toVoid, setToVoid] = useState<MaintenanceEntry | null>(null)
  const [reason, setReason] = useState('')

  const types = useQuery({ queryKey: ['maintenance-types'], queryFn: () => service.listMaintenanceTypes(), staleTime: 300_000 })
  const inventory = useQuery({ queryKey: ['inventory', id], queryFn: () => service.getInventory(id!), enabled: !!id, staleTime: 60_000 })
  const list = useQuery({ queryKey: ['maintenance', id], queryFn: () => service.listMaintenance(id!), enabled: !!id })
  const components = useMemo(() => componentOptions(inventory.data ?? []), [inventory.data])

  const add = useMutation({
    mutationFn: () => service.addMaintenance(id!, {
      type: form.type, detail: form.detail.trim(), component: form.component || null, performed_at: fromLocalInput(form.performedAt),
    }),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Mantenimiento registrado' })
      setForm(emptyForm())
      void qc.invalidateQueries({ queryKey: ['maintenance', id] })
    },
    onError: (e) => toast({ tone: 'error', title: 'No se pudo registrar', description: errorMessage(e) }),
  })
  const voidIt = useMutation({
    mutationFn: () => service.voidMaintenance(toVoid!.id, reason.trim()),
    onSuccess: () => {
      toast({ tone: 'success', title: 'Registro anulado', description: 'Se conserva en la bitácora con su motivo.' })
      setToVoid(null)
      setReason('')
      void qc.invalidateQueries({ queryKey: ['maintenance', id] })
    },
    onError: (e) => toast({ tone: 'error', title: 'No se pudo anular', description: errorMessage(e) }),
  })

  if (!selected) return <EmptyState title="Sin dispositivo seleccionado">Seleccione un dispositivo para ver su bitácora.</EmptyState>

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found = validateForm(form, new Date())
    setErrors(found)
    if (Object.keys(found).length === 0) add.mutate()
  }
  const set = <K extends keyof MaintenanceForm>(k: K, v: MaintenanceForm[K]) => setForm((f) => ({ ...f, [k]: v }))

  const rows = (list.data ?? []).filter((r) => (showVoided || !r.voided) && (!typeFilter || r.type === typeFilter))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bitácora de mantenimiento"
        subtitle="Lo que se hizo en el prototipo (calibraciones, limpiezas, recargas…). Un registro nunca se edita ni se borra: sólo se anula con un motivo."
        actions={
          <Button onClick={() => downloadText(maintenanceFileName(selected.id, selected.simulated, new Date().toISOString().slice(0, 10)), 'text/csv', maintenanceToCsv(list.data ?? []))} disabled={!list.data?.length} data-testid="maint-csv">
            <Download className="size-4" aria-hidden />CSV
          </Button>
        }
      />
      {selected.simulated && (
        <p role="note" className="rounded-xl border border-sim/50 bg-sim-soft px-4 py-2.5 text-sm font-medium text-sim" data-testid="maint-sim-note">
          Dispositivo SIMULADO: los registros no describen trabajos sobre el prototipo físico.
        </p>
      )}

      <Card>
        <CardHeader icon={<Wrench className="size-4" aria-hidden />} title="Registrar un mantenimiento" subtitle="Es texto escrito por una persona; no se mezcla con las mediciones." />
        <CardBody>
          {!canControl ? (
            <p className="flex items-center gap-2 rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-ink-2"><Lock className="size-4" aria-hidden />Su rol (observador) sólo permite consultar la bitácora.</p>
          ) : (
            <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2" data-testid="maint-form">
              <Field label="Tipo" htmlFor="m-type" error={errors.type}>
                <Select id="m-type" value={form.type} onChange={(e) => set('type', e.target.value)} aria-invalid={!!errors.type}>
                  <option value="">Seleccione…</option>
                  {(types.data ?? []).map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                </Select>
              </Field>
              <Field label="Componente (opcional)" htmlFor="m-comp">
                <Select id="m-comp" value={form.component} onChange={(e) => set('component', e.target.value)}>
                  <option value="">Sin componente específico</option>
                  {components.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                </Select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Qué se hizo" htmlFor="m-detail" error={errors.detail} hint={`${form.detail.trim().length}/${DETAIL_MAX} caracteres`}>
                  <textarea id="m-detail" rows={3} maxLength={DETAIL_MAX + 200} value={form.detail} onChange={(e) => set('detail', e.target.value)} aria-invalid={!!errors.detail}
                    className={`${inputCls} h-auto min-h-20 py-2`} placeholder="Ej.: Se limpió la sonda de humedad y se verificó la lectura en seco." />
                </Field>
              </div>
              <Field label="Cuándo se hizo (hora de Colombia)" htmlFor="m-when" error={errors.performedAt}>
                <Input id="m-when" type="datetime-local" value={form.performedAt} onChange={(e) => set('performedAt', e.target.value)} max={toLocalInput(new Date(Date.now() + 5 * 60_000))} aria-invalid={!!errors.performedAt} />
              </Field>
              <div className="flex items-end">
                <Button type="submit" variant="primary" loading={add.isPending} data-testid="maint-submit">Registrar</Button>
              </div>
            </form>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Historial" subtitle={list.data ? `${list.data.length} ${list.data.length === 1 ? 'registro' : 'registros'}` : undefined}
          action={
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" className="size-4 accent-[var(--jd-green-700)]" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} />Mostrar anulados</label>
              <Select aria-label="Filtrar por tipo" className="w-44" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">Todos los tipos</option>
                {(types.data ?? []).map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </Select>
            </div>
          } />
        <CardBody>
          {list.isLoading ? <Skeleton className="h-32" /> : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} title="No se pudo cargar la bitácora" />
            : rows.length === 0 ? <EmptyState icon={<Wrench className="size-5" />} title={list.data?.length ? 'Ningún registro coincide con el filtro' : 'Aún no hay mantenimientos registrados'}>
              {list.data?.length ? 'Cambie el filtro para ver otros registros.' : 'Cuando se registre un trabajo sobre el prototipo aparecerá aquí.'}</EmptyState>
            : (
              <ol className="divide-y divide-line" data-testid="maint-list">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:justify-between" data-testid="maint-item" data-voided={r.voided}>
                    <div className="min-w-0 space-y-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge tone={r.voided ? 'neutral' : 'water'}>{r.type_label}</Badge>
                        <span className="text-ink-2">{componentLabel(r.component)}</span>
                        {r.voided && <Badge tone="warn">Anulado</Badge>}
                      </p>
                      <p className={r.voided ? 'text-sm text-ink-2 line-through' : 'text-sm text-ink'}>{r.detail}</p>
                      <p className="text-xs text-ink-2">
                        Realizado {fmtDateTime(r.performed_at)} · registrado {fmtDateTime(r.registered_at)} por {r.registered_by || 'desconocido'}
                      </p>
                      {r.voided && <p className="text-xs text-warn" data-testid="maint-void-reason">Anulado {fmtDateTime(r.voided_at)}{r.voided_by ? ` por ${r.voided_by}` : ''}. Motivo: {r.void_reason}</p>}
                    </div>
                    {canControl && !r.voided && (
                      <Button size="sm" variant="ghost" onClick={() => { setToVoid(r); setReason('') }} aria-label={`Anular registro ${r.id}`} data-testid="maint-void"><Ban className="size-3.5" aria-hidden />Anular</Button>
                    )}
                  </li>
                ))}
              </ol>
            )}
        </CardBody>
      </Card>

      <Dialog open={!!toVoid} onOpenChange={(o) => { if (!o) setToVoid(null) }} title="Anular registro" description="El registro no se borra: queda marcado como anulado junto con el motivo y quién lo anuló.">
        <form onSubmit={(e) => { e.preventDefault(); if (reason.trim() && !voidIt.isPending) voidIt.mutate() }} className="space-y-3">
          <Field label="Motivo de la anulación" htmlFor="m-reason" hint={`${reason.trim().length}/${REASON_MAX} caracteres`}>
            <textarea id="m-reason" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputCls} h-auto min-h-20 py-2`} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setToVoid(null)}>Cancelar</Button>
            <Button type="submit" variant="danger" disabled={!reason.trim()} loading={voidIt.isPending} data-testid="maint-void-confirm">Anular registro</Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}
