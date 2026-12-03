import { PageHeader } from '@/components/PageHeader'
import { ConnectionPill, DataOriginBadge } from '@/components/status'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useDevices } from '@/hooks/useDevices'
import { TwinWorkspace } from './TwinWorkspace'
import { useTwinPlantFamily } from './plantFamily'
import { useTwinModel } from './useTwinModel'

/** Página del gemelo: usa el MISMO espacio de trabajo (visor 3D + inspector) y la MISMA fuente de datos que el Resumen. */
export default function TwinPage() {
  const { selected: device } = useDevices()
  const { model, status } = useTwinModel(device?.id)
  const plantFamily = useTwinPlantFamily()

  if (!device) return <EmptyState title="Sin dispositivo seleccionado">Seleccione un dispositivo para ver su gemelo digital.</EmptyState>
  // un error de refresco NO desmonta el visor mientras haya datos previos (no se reinicia la cámara)
  if (status.error && !status.data) return <ErrorState error={status.error} onRetry={() => void status.refetch()} title="No se pudo cargar el estado del dispositivo" />
  if (!status.data) return <Skeleton className="h-[28rem]" />

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gemelo digital"
        subtitle="Representación del montaje (3D interactiva o esquema 2D) que refleja únicamente el estado reportado por el dispositivo. Seleccione un componente para ver su función, su última lectura y su histórico."
        actions={<><ConnectionPill connection={status.data.connection} reason={status.data.connection_reason} /><DataOriginBadge simulated={status.data.simulated} /></>}
      />
      {!model.live && (
        <div role="status" className="rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn" data-testid="twin-unknown">
          {model.reason}: los estados se muestran como <strong>desconocidos</strong> (atenuados), no como apagados.{status.data.connection === 'OFFLINE' && ' Procedencia: DESCONECTADO.'}
        </div>
      )}
      <TwinWorkspace deviceId={device.id} variant="page" plantFamily={plantFamily} />
    </div>
  )
}
