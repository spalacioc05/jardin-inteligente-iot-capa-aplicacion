import { useState } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { ConnectionPill, DataOriginBadge } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { useInventory, useStatus } from '@/hooks/queries'
import { fmtAgo, fmtDateTime, QUALITY_LABEL } from '@/lib/format'
import { DigitalTwin } from './DigitalTwin'
import { buildTwinModel, type TwinComponentId, type TwinState } from './twinModel'

const STATE_BADGE: Record<TwinState, { tone: 'ok' | 'neutral' | 'warn'; label: string }> = {
  activo: { tone: 'ok', label: 'Activo / disponible' }, inactivo: { tone: 'neutral', label: 'Inactivo' }, desconocido: { tone: 'warn', label: 'Desconocido' },
}
const ORDER: TwinComponentId[] = ['planta', 'sustrato', 'tanque', 'ultrasonico', 'bomba', 'manguera', 'dht11', 'ldr', 'iluminacion', 'leds', 'buzzer', 'esp32', 'caja']

export default function TwinPage() {
  const { selected: device } = useDevices()
  const id = device?.id
  const status = useStatus(id)
  const inventory = useInventory(id)
  const [sel, setSel] = useState<TwinComponentId | null>('sustrato')

  if (!device) return <EmptyState title="Sin dispositivo seleccionado">Seleccione un dispositivo para ver su gemelo digital.</EmptyState>
  if (status.error) return <ErrorState error={status.error} onRetry={() => void status.refetch()} title="No se pudo cargar el estado del dispositivo" />
  if (!status.data) return <Skeleton className="h-[28rem]" />

  const simulated = status.data.simulated
  const model = buildTwinModel(status.data, inventory.data)
  const info = sel ? model.components[sel] : null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gemelo digital"
        subtitle="Representación esquemática del montaje que refleja únicamente el estado reportado por el dispositivo. Seleccione un componente para ver su función y su última lectura."
        actions={<><ConnectionPill connection={status.data.connection} reason={status.data.connection_reason} /><DataOriginBadge simulated={simulated} /></>}
      />
      {!model.live && (
        <div role="status" className="rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn" data-testid="twin-unknown">
          {model.reason}: los estados se muestran como <strong>desconocidos</strong> (atenuados), no como apagados.
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Montaje" subtitle={model.lastUpdate ? `Último dato: ${fmtDateTime(model.lastUpdate)} (${fmtAgo(model.lastUpdate)})` : 'Sin datos recibidos'} />
          <CardBody>
            <div className={simulated ? 'rounded-xl ring-1 ring-sim/40' : undefined}><DigitalTwin model={model} selected={sel} onSelect={setSel} /></div>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-label="Leyenda">
              <li>Línea discontinua / atenuado: estado desconocido</li>
              <li>Flujo animado: la bomba reporta estar encendida (no mide caudal)</li>
              <li>Cono de luz: iluminación reportada encendida</li>
              <li>Ondas: comunicación activa con datos vigentes</li>
            </ul>
            <p className="mt-2 text-xs text-ink-2" data-testid="twin-basis">Disposición basada en fotografías del montaje. Se muestra el montaje terminado: las cajas van cerradas (en la foto una está abierta por el cableado) y la matera con la planta, que aún no aparece en las fotos, es conceptual, como la bomba (dentro del tanque) y la ESP32 (dentro de la caja); la ubicación exacta de la fotorresistencia y de la iluminación está pendiente de confirmar.</p>
            {simulated && <p className="mt-2 text-xs text-sim">Escena alimentada por un dispositivo SIMULADO: no representa el hardware real.</p>}
          </CardBody>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title={info?.name ?? 'Componente'} subtitle={info?.role} />
            <CardBody className="space-y-3 text-sm" data-testid="twin-info">
              {info ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={STATE_BADGE[info.state].tone}>{info.passive && info.state === 'desconocido' ? 'Sin telemetría propia' : STATE_BADGE[info.state].label}</Badge>
                    {info.quality && <Badge tone={info.quality === 'OK' ? 'ok' : 'warn'}>Calidad: {QUALITY_LABEL[info.quality] ?? info.quality}</Badge>}
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                    <dt className="text-ink-2">Estado</dt><dd className="text-ink">{info.summary}</dd>
                    {info.value && (<><dt className="text-ink-2">Lectura</dt><dd className="tabular font-medium text-ink">{info.value}</dd></>)}
                    <dt className="text-ink-2">Pin</dt><dd className="font-mono text-xs text-ink">{info.gpio}</dd>
                    <dt className="text-ink-2">Actualizado</dt><dd className="text-ink">{model.lastUpdate ? fmtDateTime(model.lastUpdate) : 'N/D'}</dd>
                  </dl>
                  <p className="text-ink-2">{info.note}</p>
                </>
              ) : <p className="text-ink-2">Seleccione un componente en la escena o en la lista.</p>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Componentes" subtitle="Equivalente accesible de la escena" />
            <CardBody>
              <ul className="grid grid-cols-2 gap-1.5" data-testid="twin-list">
                {ORDER.map((c) => {
                  const m = model.components[c]
                  return (
                    <li key={c}>
                      <button type="button" onClick={() => setSel(c)} aria-pressed={sel === c} data-state={m.state}
                        className="flex w-full items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-left text-xs hover:bg-surface-2 aria-pressed:border-brand aria-pressed:bg-ok-soft">
                        <span aria-hidden className={`size-2 shrink-0 rounded-full ${m.state === 'activo' ? 'bg-brand' : m.state === 'inactivo' ? 'bg-ink-2/50' : 'border border-dashed border-ink-2'}`} />
                        <span className="truncate">{m.name.replace(/ \(.*\)/, '')}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  )
}
