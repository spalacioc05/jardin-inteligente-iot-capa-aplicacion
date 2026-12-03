/** Panel de inspección contextual del componente seleccionado (HTML accesible, compartido por el 2D y el 3D).
 *  Reutiliza la telemetría (`TwinModel`), el inventario y los hooks de consulta existentes: no crea otro sistema de datos.
 *  Cuando un dato no existe se dice «Sin dato». */
import { useMemo } from 'react'
import { Lock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { LinkButton } from '@/components/ui/button'
import { TimeSeriesChart, type ChartPoint } from '@/components/charts/TimeSeriesChart'
import { useConfig, useEvents, useSeries } from '@/hooks/queries'
import { EVENT_META, SEVERITY_META } from '@/lib/events'
import { fmtAgo, fmtDateTime, QUALITY_LABEL, VARIABLES } from '@/lib/format'
import { timestampPrefix, type DeviceStatus, type InventoryItem, type VariableKey } from '@/types/api'
import { CONCEPTUAL_NOTE, FIXED_RULES, INVENTORY_KEY, relatedEvents, relevantConfig, SERIES_FOR, TECH_INFO } from './inspectorData'
import { identificationLabel, plantName } from '@/features/plants/usePlant'
import type { DevicePlant } from '@/types/api'
import { PLANT_DISCLAIMER, PLANT_FAMILY_LABEL, type PlantFamily } from './plantFamily'
import { ORIGIN_TEXT, type TwinComponentId, type TwinModel, type TwinState } from './twinModel'

const STATE_BADGE: Record<TwinState, { tone: 'ok' | 'neutral' | 'warn'; label: string }> = {
  activo: { tone: 'ok', label: 'Activo / disponible' }, inactivo: { tone: 'neutral', label: 'Inactivo' }, desconocido: { tone: 'warn', label: 'Desconocido' },
}
const NO_DATA = 'Sin dato'

function Row({ k, children, mono }: { k: string; children: React.ReactNode; mono?: boolean }) {
  return (<><dt className="text-ink-2">{k}</dt><dd className={mono ? 'font-mono text-xs text-ink' : 'text-ink'}>{children}</dd></>)
}

function MiniSeries({ deviceId, variable }: { deviceId: string; variable: VariableKey }) {
  // ventana de 2 h recalculada cada minuto (la clave de consulta no debe cambiar en cada render)
  const minute = Math.floor(Date.now() / 60_000)
  const range = useMemo(() => ({ from: new Date(minute * 60_000 - 2 * 3600_000).toISOString() }), [minute])
  const q = useSeries(deviceId, variable, range, 120)
  const meta = VARIABLES[variable]
  const data = useMemo<ChartPoint[]>(() => (q.data?.points ?? []).map((p) => ({ t: Date.parse(p.t), v: p.avg })), [q.data])
  const has = data.some((d) => d.v !== null)
  return (
    <figure className="space-y-1" data-testid={`twin-series-${variable}`}>
      <figcaption className="text-xs text-ink-2">{meta.label} · últimas 2 h</figcaption>
      {q.isPending ? <p className="text-xs text-ink-2">Cargando…</p> : !has ? <p className="text-sm text-ink-2">{NO_DATA}: no hay muestras en esta ventana.</p> : (
        <TimeSeriesChart data={data} color={meta.color} unit={meta.unit} digits={meta.digits} height={120} label={`Histórico reciente de ${meta.label.toLowerCase()}`} />
      )}
    </figure>
  )
}

interface Props {
  /** Dispositivo cuyas consultas (configuración, eventos, histórico) se muestran. `null` = sin consultas (p. ej. laboratorio virtual). */
  deviceId: string | null
  id: TwinComponentId | null
  model: TwinModel
  /** Estado del dispositivo (solo para la fuente de la hora); opcional. */
  status?: Pick<DeviceStatus, 'last_timestamp_source'>
  inventory: InventoryItem[] | undefined
  /** Muestra también las notas del montaje 3D (proporciones conceptuales). */
  conceptual?: boolean
  /** Familia de planta dibujada (sólo para la ficha de la matera y la planta). */
  plantFamily?: PlantFamily
  plant?: DevicePlant | null
}

/** Componentes sobre los que existe (o existiría) una orden de actuación. */
const ACTUATABLE: readonly TwinComponentId[] = ['bomba', 'iluminacion']

export function ComponentInspector({ deviceId, id, model, status, inventory, conceptual, plantFamily, plant }: Props) {
  const queried = deviceId !== null
  const cfg = useConfig(deviceId ?? undefined)
  const events = useEvents({ deviceId: deviceId ?? undefined, pageSize: 40 }, !!id && queried)
  const info = id ? model.components[id] : null
  const invKey = id ? INVENTORY_KEY[id] : undefined
  const inv = invKey ? inventory?.find((i) => i.clase === invKey.clase && i.componente === invKey.componente) : undefined
  const related = useMemo(() => (id ? relatedEvents(id, events.data?.items) : []), [id, events.data])

  if (!id || !info) return <p className="text-sm text-ink-2" data-testid="twin-info">Seleccione un componente en la escena o en la lista.</p>

  const cfgLines = relevantConfig(id, (cfg.data?.applied ?? cfg.data?.desired) ?? null)
  const series = SERIES_FOR[id] ?? []
  const units = series.length ? series.map((v) => VARIABLES[v].unit).filter((u, i, a) => a.indexOf(u) === i).join(' · ') : (inv?.simbolo ?? null)
  const stamp = model.lastUpdate
  const tech = TECH_INFO[id] ?? []

  return (
    <div className="space-y-4 text-sm" data-testid="twin-info" data-component={id}>
      <div>
        <h3 className="text-base font-semibold text-ink">{info.name}</h3>
        <p className="mt-0.5 text-ink-2">{info.role}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATE_BADGE[info.state].tone}>{info.passive && info.state === 'desconocido' ? 'Sin telemetría propia' : STATE_BADGE[info.state].label}</Badge>
        {info.quality && <Badge tone={info.quality === 'OK' ? 'ok' : 'warn'}>Calidad: {QUALITY_LABEL[info.quality] ?? info.quality}</Badge>}
        {info.origin && <span className="twin-origin" data-origin={info.origin} data-testid="twin-origin" title={ORIGIN_TEXT[info.origin].description}>{ORIGIN_TEXT[info.origin].label.toUpperCase()}</span>}
        {info.approximate && <Badge tone="outline">Ubicación aproximada</Badge>}
        {id === 'planta' && plant && <Badge tone="outline">{identificationLabel[plant.identification_state]}</Badge>}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <Row k="Estado">{info.summary}</Row>
        {id === 'planta' && plant && <Row k="Planta asignada">{plantName(plant)}</Row>}
        <Row k="Medición">{info.value ? <span className="tabular font-medium">{info.value}</span> : info.passive ? 'No aplica (sin telemetría propia)' : NO_DATA}</Row>
        <Row k="Unidad">{units ?? (info.passive ? 'No aplica' : NO_DATA)}</Row>
        <Row k="Actualizado">{stamp ? `${timestampPrefix(status?.last_timestamp_source)} ${fmtDateTime(stamp)} (${fmtAgo(stamp)})` : NO_DATA}</Row>
        <Row k="Calidad del dato">{info.quality ? (QUALITY_LABEL[info.quality] ?? info.quality) : info.passive ? 'No aplica' : NO_DATA}</Row>
        <Row k="Pin" mono>{info.gpio}</Row>
        {inv?.modelo && <Row k="Modelo">{inv.modelo}</Row>}
        {cfgLines.map((l) => <Row key={l.label} k={l.label}>{l.value}</Row>)}
      </dl>
      {info.origin && <p className="text-xs text-ink-2" data-testid="twin-origin-text">{ORIGIN_TEXT[info.origin].description}</p>}
      <p className="text-ink-2">{info.note}</p>
      {id === 'planta' && <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2" data-testid="twin-plant-disclaimer">{plantFamily ? `${PLANT_FAMILY_LABEL[plantFamily]}. ` : ''}{PLANT_DISCLAIMER}</p>}
      {ACTUATABLE.includes(id) && (
        <section aria-label="Actuación" data-testid="twin-actuation" data-readonly={model.readOnly}>
          {model.readOnly ? (
            <p className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn"><Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />Fuente de sólo lectura (USB serial): el firmware actúa por su cuenta y no recibe órdenes. Aquí sólo se muestra lo que reporta; no hay controles de actuación.</p>
          ) : model.simulated || deviceId ? (
            <div className="flex flex-wrap items-center gap-2"><LinkButton size="sm" variant="soft" to="/control">Ir al control manual</LinkButton><span className="text-xs text-ink-2">El gemelo no acciona: sólo muestra el estado reportado.</span></div>
          ) : null}
        </section>
      )}
      {FIXED_RULES[id] && <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2" data-testid="twin-rules">{FIXED_RULES[id]}</p>}

      {queried && deviceId && series.length > 0 && <div className="space-y-3">{series.map((v) => <MiniSeries key={v} deviceId={deviceId} variable={v} />)}</div>}

      <section aria-label="Alertas relacionadas" data-testid="twin-alerts">
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-2">Alertas y eventos relacionados</h4>
        {!queried ? <p className="text-ink-2">{NO_DATA}: la simulación del laboratorio no genera eventos de dispositivo.</p> : events.isPending ? <p className="text-xs text-ink-2">Cargando…</p> : related.length === 0 ? <p className="text-ink-2">{NO_DATA}: ningún evento reciente relacionado.</p> : (
          <ul className="space-y-1.5">
            {related.map((e) => (
              <li key={e.id} className="flex items-start gap-2">
                <Badge tone={SEVERITY_META[e.severity].tone}>{SEVERITY_META[e.severity].label}</Badge>
                <span className="min-w-0 text-ink">{EVENT_META[e.type].label}: {e.message} <span className="text-xs text-ink-2">· {fmtAgo(e.occurred_at)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Información técnica">
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-2">Información técnica</h4>
        {tech.length === 0 && !inv ? <p className="text-ink-2">{NO_DATA}.</p> : (
          <ul className="list-disc space-y-1 pl-5 text-ink-2">
            {tech.map((t) => <li key={t}>{t}</li>)}
            {inv?.funcion && <li>Función declarada en el inventario: {inv.funcion}</li>}
            {inv?.tipo && <li>Tipo: {inv.tipo}{inv.modo_gpio ? ` · modo ${inv.modo_gpio}` : ''}</li>}
          </ul>
        )}
        {conceptual && <p className="mt-2 text-xs text-ink-2">{CONCEPTUAL_NOTE}</p>}
      </section>
    </div>
  )
}
