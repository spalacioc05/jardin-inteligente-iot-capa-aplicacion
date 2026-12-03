import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Leaf, Search } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { DataOriginBadge } from '@/components/status'
import { Badge } from '@/components/ui/badge'
import { Button, LinkButton } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Field, Input, Select, inputCls } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { useAuth } from '@/hooks/useAuth'
import { useDevices } from '@/hooks/useDevices'
import { fmtDateTime } from '@/lib/format'
import { service } from '@/services'
import { errorMessage } from '@/services/http'
import type { DevicePlant, IdentificationState, PlantAssignInput } from '@/types/api'
import { catalog, findSpecies, speciesById, type Species } from './catalog'
import { devicePlantKey, identificationLabel, plantHistoryKey, plantName, useDevicePlant } from './usePlant'

const GROUPS = {
  rastrera: 'Rastreras',
  suculenta_roseta: 'Suculentas en roseta',
  suculenta_hoja_gruesa: 'Suculentas de hoja gruesa',
  interior: 'Plantas de interior',
}
const SOURCE_LINK = 'text-brand underline underline-offset-2 hover:text-ink'
const HISTORY_SIZE = 8

function SpeciesPhoto({ species, priority = false }: { species: Species; priority?: boolean }) {
  const [failed, setFailed] = useState(false)
  const img = species.imagen
  return (
    <figure>
      {img && !failed ? (
        <img
          src={`/${priority ? img.archivo : img.miniatura ?? img.archivo}`}
          alt={species.nombre_cientifico}
          width={priority ? img.ancho : img.ancho_miniatura ?? img.ancho}
          height={priority ? img.alto : img.alto_miniatura ?? img.alto}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(true)}
          className="aspect-[4/3] w-full rounded-lg bg-surface-2 object-cover"
        />
      ) : (
        <div className="grid aspect-[4/3] place-content-center justify-items-center gap-2 rounded-lg bg-surface-2 text-sm text-ink-2">
          <Leaf className="size-6" aria-hidden /> Fotografía no disponible
        </div>
      )}
      {img && !failed && (
        <figcaption className="mt-1.5 text-xs text-ink-2">
          <a className={SOURCE_LINK} href={img.pagina_url}>{img.autor} · Wikimedia Commons</a>
          {' · '}<a className={SOURCE_LINK} href={img.licencia_url}>{img.licencia}</a>
          {priority && img.modificaciones && <span className="block">{img.modificaciones}</span>}
        </figcaption>
      )}
    </figure>
  )
}

function CareGuide({ species }: { species: Species }) {
  return (
    <div className="space-y-3 text-sm text-ink-2">
      <p>{species.descripcion}</p>
      <dl className="grid gap-2">
        <div><dt className="font-medium text-ink">Riego</dt><dd>{species.riego.texto}</dd></div>
        <div><dt className="font-medium text-ink">Luz</dt><dd>{species.luz.texto}</dd></div>
        <div><dt className="font-medium text-ink">Toxicidad</dt><dd>{species.toxicidad.texto}</dd></div>
      </dl>
      {species.recomendaciones.length > 0 && (
        <ul className="list-disc space-y-1 pl-5">{species.recomendaciones.map((tip) => <li key={tip}>{tip}</li>)}</ul>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Fuentes consultadas">
        {species.procedencia.fuentes.filter((f) => f.url).map((f) => (
          <li key={f.id}><a className={SOURCE_LINK} href={f.url!}>{f.nombre}</a></li>
        ))}
      </ul>
      {!species.gbif && <p className="text-xs">Ficha taxonómica de GBIF sin verificar.</p>}
    </div>
  )
}

function CurrentPlant({ plant }: { plant: DevicePlant }) {
  const species = speciesById(plant.species_id)
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" data-testid="current-plant">
      {species && <SpeciesPhoto key={species.id} species={species} priority />}
      <div className={species ? 'space-y-3' : 'space-y-3 sm:col-span-2'}>
        <div>
          <h3 className="break-words text-lg font-semibold text-ink">{plantName(plant)}</h3>
          {plant.custom_name && plant.species_name && <p className="italic text-ink-2">{plant.species_name}</p>}
          <Badge tone="neutral" className="mt-1">{identificationLabel[plant.identification_state]}</Badge>
        </div>
        {plant.notes && <p className="whitespace-pre-wrap break-words text-sm text-ink-2">{plant.notes}</p>}
        {species ? <CareGuide species={species} /> : <p className="text-sm text-ink-2">Sin guía botánica para este perfil.</p>}
      </div>
    </div>
  )
}

function PlantHistory({ id }: { id: string }) {
  const [page, setPage] = useState(1)
  const history = useQuery({
    queryKey: [...plantHistoryKey(id), page],
    queryFn: () => service.listDevicePlants(id, page, HISTORY_SIZE),
    refetchInterval: 30_000,
  })
  const rows = history.data?.items ?? []
  return (
    <Card>
      <CardHeader title="Historial de plantas" />
      <CardBody>
        {history.isLoading && <Skeleton className="h-20" />}
        {history.error && <ErrorState error={history.error} onRetry={() => void history.refetch()} />}
        {history.isSuccess && rows.length === 0 && <p className="text-sm text-ink-2">Sin asignaciones registradas.</p>}
        <ol className="divide-y divide-line" aria-label="Asignaciones de planta">
          {rows.map((plant) => (
            <li key={plant.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium text-ink">{plantName(plant)}</p>
                <p className="text-xs text-ink-2">{identificationLabel[plant.identification_state]} · {plant.assigned_by}</p>
              </div>
              <p className="text-xs text-ink-2">
                {fmtDateTime(plant.valid_from)} · {plant.valid_to ? fmtDateTime(plant.valid_to) : 'Vigente'}
              </p>
            </li>
          ))}
        </ol>
        {(page > 1 || (history.data?.total ?? 0) > HISTORY_SIZE) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}><ArrowLeft className="size-4" aria-hidden /> Anterior</Button>
            <span className="text-xs text-ink-2">Página {page}</span>
            <Button size="sm" disabled={page * HISTORY_SIZE >= (history.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Siguiente <ArrowRight className="size-4" aria-hidden /></Button>
          </div>
        )}
      </CardBody>
    </Card>
  )
}

function PlantEditor({ id, simulated, canControl }: { id: string; simulated: boolean; canControl: boolean }) {
  const current = useDevicePlant(id)
  const client = useQueryClient()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [choice, setChoice] = useState<Species | null | undefined>()
  const [state, setState] = useState<IdentificationState>('NO_CONFIRMADA')
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [notice, setNotice] = useState('')
  const formTitle = useRef<HTMLHeadingElement>(null)
  const results = findSpecies(query, group)
  const edit = canControl && !current.isError && !current.isPending

  const assign = useMutation({
    mutationFn: (input: PlantAssignInput) => service.assignDevicePlant(id, input),
    onSuccess: (plant) => {
      client.setQueryData(devicePlantKey(id), plant)
      void client.invalidateQueries({ queryKey: plantHistoryKey(id) })
      setChoice(undefined)
      setNotice('Asignación guardada.')
    },
  })

  function choose(species: Species | null) {
    assign.reset()
    setNotice('')
    setChoice(species)
    setState(species ? 'TENTATIVA' : 'NO_CONFIRMADA')
    setName('')
    setNotes('')
    formTitle.current?.focus()
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!edit || choice === undefined || assign.isPending || (!choice && !name.trim())) return
    assign.mutate({
      species_id: choice?.id ?? null,
      identification_state: state,
      custom_name: name.trim() || null,
      notes: notes.trim() || null,
      catalog_version: catalog.version,
    })
  }

  const candidate = !simulated && id === 'ESP32_Jardin_Nodo1' && !current.data ? speciesById('callisia_navicularis') : undefined
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Planta vigente" action={<LinkButton to="/gemelo" variant="ghost" size="sm">Ver gemelo</LinkButton>} />
        <CardBody>
          {current.isPending && <Skeleton className="h-28" />}
          {current.error && <ErrorState error={current.error} onRetry={() => void current.refetch()} />}
          {current.data && <CurrentPlant plant={current.data} />}
          {current.isSuccess && !current.data && <p className="text-sm text-ink-2">Este dispositivo aún no tiene una planta asignada.</p>}
          {current.isSuccess && candidate?.identificacion_sugerida && (
            <div className="mt-3 rounded-xl border border-warn/35 bg-warn-soft p-3 text-sm text-ink">
              <p className="font-medium">Hipótesis para la planta del montaje · <i>{candidate.nombre_cientifico}</i></p>
              <p className="mt-1 text-ink-2">{candidate.identificacion_sugerida.nota}</p>
              {edit && <Button size="sm" className="mt-2" onClick={() => choose(candidate)}>Registrar como tentativa</Button>}
            </div>
          )}
        </CardBody>
      </Card>

      <section aria-labelledby="plant-edit" className="rounded-card border border-line bg-surface p-4 sm:p-5">
        <h2 id="plant-edit" ref={formTitle} tabIndex={-1} className="text-base font-semibold text-ink">
          {choice ? `Asignar ${choice.nombre_cientifico}` : choice === null ? 'Crear perfil manual' : 'Asignar planta'}
        </h2>
        <p role="status" className="mt-2 text-sm text-brand">{notice}</p>
        {!canControl && <p className="mt-2 text-sm text-ink-2">El rol observador tiene acceso de consulta.</p>}
        {edit && choice === undefined && (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <p className="text-sm text-ink-2">Seleccione una especie del catálogo o escriba un nombre para crear un perfil.</p>
            <Button onClick={() => choose(null)}>Configurar manualmente</Button>
          </div>
        )}
        {edit && choice !== undefined && (
          <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-2" aria-label="Asignar planta al dispositivo">
            <Field label={choice ? 'Nombre personalizado (opcional)' : 'Nombre de la planta'} htmlFor="plant-name">
              <Input id="plant-name" required={!choice} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
            </Field>
            <Field label="Identificación" htmlFor="plant-state">
              <Select id="plant-state" value={state} onChange={(event) => setState(event.target.value as IdentificationState)}>
                {Object.entries(identificationLabel).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label="Notas (opcional)" htmlFor="plant-notes">
                <textarea id="plant-notes" rows={3} maxLength={500} className={`${inputCls} h-auto py-2`} value={notes} onChange={(event) => setNotes(event.target.value)} />
              </Field>
            </div>
            {assign.error && <p role="alert" className="text-sm text-danger sm:col-span-2">{errorMessage(assign.error)}</p>}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" variant="primary" loading={assign.isPending} disabled={!choice && !name.trim()}>Guardar planta</Button>
              <Button disabled={assign.isPending} onClick={() => setChoice(undefined)}>Cancelar</Button>
            </div>
          </form>
        )}
      </section>

      <section aria-labelledby="plant-catalog">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="plant-catalog" className="text-lg font-semibold text-ink">Catálogo botánico</h2>
            <p className="mt-0.5 text-sm text-ink-2">Guías de cuidado orientativas. Las protecciones del equipo se gestionan en el firmware.</p>
          </div>
          <a href={`https://www.gbif.org/species/search?q=${encodeURIComponent(query.trim())}`} className={`text-sm ${SOURCE_LINK}`}>Consultar más especies en GBIF</a>
        </div>
        <div className="my-3 grid gap-3 sm:grid-cols-[2fr_1fr]">
          <Field label="Buscar por nombre común o científico" htmlFor="plant-search">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 size-4 text-ink-2" aria-hidden />
              <Input id="plant-search" className="pl-9" type="search" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </Field>
          <Field label="Grupo" htmlFor="plant-group">
            <Select id="plant-group" value={group} onChange={(event) => setGroup(event.target.value)}>
              <option value="">Todos los grupos</option>
              {Object.entries(GROUPS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </Select>
          </Field>
        </div>
        <p role="status" className="mb-3 text-sm text-ink-2">{results.length === 1 ? '1 especie' : `${results.length} especies`}</p>
        {!results.length && <EmptyState title="No hay coincidencias en el catálogo" />}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {results.map((species) => (
            <Card key={species.id} data-testid={`species-${species.id}`} className="min-w-0 p-3">
              <SpeciesPhoto species={species} />
              <h3 className="mt-3 font-semibold text-ink">{species.nombres_comunes[0]?.texto ?? species.nombre_cientifico}</h3>
              {species.nombres_comunes.length > 0 && <p className="text-sm italic text-ink-2">{species.nombre_cientifico}</p>}
              <p className="mt-0.5 text-xs text-ink-2">{GROUPS[species.grupo as keyof typeof GROUPS]} · {species.familia}</p>
              <details className="my-2 rounded-lg bg-surface-2 px-3 py-2">
                <summary className="cursor-pointer text-sm font-medium text-ink">Cuidados y fuentes</summary>
                <div className="mt-2"><CareGuide species={species} /></div>
              </details>
              {edit && <Button size="sm" disabled={assign.isPending} onClick={() => choose(species)}>Seleccionar especie</Button>}
            </Card>
          ))}
        </div>
      </section>
      <PlantHistory id={id} />
    </div>
  )
}

export default function PlantsPage() {
  const { selected, isLoading, error, refetch } = useDevices()
  const { canControl } = useAuth()
  if (isLoading) return <Skeleton className="h-40" />
  if (error && !selected) return <ErrorState error={error} onRetry={refetch} />
  if (!selected) return <EmptyState title="Sin dispositivo seleccionado" />
  return (
    <div className="space-y-5">
      <PageHeader title="Mi planta" subtitle={selected.name} actions={<DataOriginBadge simulated={selected.simulated} />} />
      <PlantEditor key={selected.id} id={selected.id} simulated={selected.simulated} canControl={selected.role ? selected.role !== 'viewer' : canControl} />
    </div>
  )
}
