/** Espacio de trabajo del gemelo, COMPARTIDO por el Resumen (`variant="dashboard"`) y la página del gemelo (`variant="page"`):
 *  mismo visor 3D (con el SVG como alternativa automática), mismo inspector y mismo modelo de estados.
 *  Datos: `useTwinModel` (misma caché de React Query que el resto de la app). Selección: almacén compartido (`twinSelection.ts`),
 *  de modo que las tarjetas del Resumen y el visor se sincronizan sin re-montar el lienzo. */
import { useEffect, useMemo, useState } from 'react'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { LinkButton } from '@/components/ui/button'
import { fmtAgo, fmtDateTime } from '@/lib/format'
import { ComponentInspector } from './ComponentInspector'
import { DigitalTwin } from './DigitalTwin'
import { DigitalTwin3D } from './DigitalTwin3D'
import { OriginLegend } from './OriginLegend'
import { identificationLabel, plantName, useDevicePlant } from '@/features/plants/usePlant'
import { plantFamilyForGroup } from './plantFamily'
import { COMPONENT_ORDER } from './twinLinks'
import type { TwinOrigin } from './twinModel'
import { useTwinSelection } from './twinSelection'
import { useTwinModel } from './useTwinModel'

type ViewMode = '3d' | '2d'
const VIEW_KEY = 'jardin.twin.view'
const readMode = (): ViewMode => (localStorage.getItem(VIEW_KEY) === '2d' ? '2d' : '3d')

interface Props {
  deviceId: string
  variant: 'dashboard' | 'page'
}

export function TwinWorkspace({ deviceId, variant }: Props) {
  const { model, status, inventory } = useTwinModel(deviceId)
  const plant = useDevicePlant(deviceId)
  const plantFamily = plantFamilyForGroup(plant.data?.group)
  const { selected, nonce, select } = useTwinSelection()
  const [mode, setMode] = useState<ViewMode>(readMode)
  const changeMode = (m: ViewMode) => { setMode(m); localStorage.setItem(VIEW_KEY, m) }
  const page = variant === 'page'
  // en la página del gemelo la ficha arranca abierta (sensor de humedad); en el Resumen se abre al elegir una pieza o una tarjeta
  useEffect(() => { if (page && selected === null) select('sustrato', 'inicial') }, [page, selected, select])
  const present = useMemo(() => new Set(Object.values(model.components).map((c) => c.origin).filter((o): o is TwinOrigin => o !== null)), [model])

  if (!status.data) return <Skeleton className="h-[28rem]" />
  const simulated = model.simulated

  return (
    <div className={page ? 'grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]'} data-testid="twin-workspace" data-variant={variant}>
      <Card>
        <CardHeader title="Montaje" subtitle={model.lastUpdate ? `Último dato: ${fmtDateTime(model.lastUpdate)} (${fmtAgo(model.lastUpdate)})` : 'Sin datos recibidos'}
          action={<Segmented<ViewMode> label="Tipo de vista" value={mode} onChange={changeMode} options={[{ value: '3d', label: '3D interactivo' }, { value: '2d', label: 'Esquema 2D' }]} />} />
        <CardBody>
          <div className={simulated ? 'rounded-xl ring-1 ring-sim/40' : undefined} data-testid="twin-viewport" data-mode={mode}>
            {mode === '3d'
              ? <DigitalTwin3D model={model} selected={selected} onSelect={(id) => select(id, 'modelo')} focusNonce={nonce} plantFamily={plantFamily} compact={!page} />
              : <DigitalTwin model={model} plantFamily={plantFamily} selected={selected} onSelect={(id) => select(id, 'modelo')} />}
          </div>
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-1.5" data-testid="twin-current-plant">
              <p className="min-w-0 break-words text-sm text-ink">
                {plant.data ? <>{plantName(plant.data)} <span className="text-xs text-ink-2">· {identificationLabel[plant.data.identification_state]}</span></>
                  : plant.isPending ? 'Consultando planta…' : plant.error ? 'Planta no disponible' : 'Sin planta asignada'}
              </p>
              <LinkButton to="/mi-planta" size="sm" variant="ghost">Mi planta</LinkButton>
            </div>
            <OriginLegend present={present} />
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-label="Leyenda">
              <li>Atenuado con trama: dato desconocido o dispositivo desconectado (no es «apagado»)</li>
              <li>Luz verde: iluminación reportada encendida</li>
              <li>Contorno verde en la manguera: la bomba reporta estar encendida (no se mide caudal)</li>
              <li>Anillo ámbar en la bomba: bloqueo por tiempo reportado</li>
              <li>Ondas rojas sobre el buzzer: sonando (reportado)</li>
            </ul>
            <p className="text-xs text-ink-2" data-testid="twin-basis">Disposición basada en fotografías del montaje. Se muestra el montaje terminado: las cajas van cerradas (en la foto una está abierta por el cableado). La posición de la matera, la bomba (dentro del tanque), la ESP32 (dentro de la caja), la fotorresistencia, la iluminación y el DHT11 es <strong>aproximada</strong>. Proporciones conceptuales: no son dimensiones medidas.</p>
            {simulated && <p className="text-xs text-sim">Escena alimentada por un dispositivo SIMULADO: no representa el hardware real.</p>}
          </div>
        </CardBody>
      </Card>

      <div className="space-y-4">
        <Card data-testid="twin-inspector-card">
          <CardHeader title="Inspección" subtitle="Ficha del componente seleccionado"
            action={!page ? <LinkButton variant="ghost" size="sm" to="/gemelo">Abrir gemelo</LinkButton> : undefined} />
          <CardBody>
            <ComponentInspector deviceId={deviceId} id={selected} model={model} status={status.data} inventory={inventory.data} conceptual={mode === '3d'} plantFamily={plantFamily} plant={plant.data} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Componentes" subtitle="Equivalente accesible de la escena" />
          <CardBody>
            <ul className="grid grid-cols-2 gap-1.5" data-testid="twin-list">
              {COMPONENT_ORDER.map((c) => {
                const m = model.components[c]
                return (
                  <li key={c}>
                    <button type="button" onClick={() => select(c, 'lista')} aria-pressed={selected === c} data-state={m.state} data-origin={m.origin ?? undefined}
                      className="flex w-full items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-surface-2 aria-pressed:border-brand aria-pressed:bg-ok-soft">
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
  )
}
