import { useId, useMemo } from 'react'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtNumber } from '@/lib/format'

export interface ChartPoint {
  t: number
  v: number | null
  min?: number | null
  max?: number | null
  /** Proyección (línea discontinua); sólo existe en puntos futuros y en el último observado. */
  p?: number | null
}

interface Props {
  data: ChartPoint[]
  color: string
  unit: string
  digits?: number
  height?: number
  domain?: [number | 'auto', number | 'auto']
  threshold?: { value: number; label: string }
  label: string
  spanMs?: number
  bandLabel?: string
  /** Segmento de extrapolación (explicable); se dibuja discontinuo y se rotula como estimación. */
  projection?: Array<{ t: number; v: number }>
  /** Formateador del eje X y del tooltip cuando el tiempo no es un reloj (p. ej. segundos simulados). */
  xFormat?: (t: number) => string
}

const tickFmt = (spanMs: number) => (t: number) =>
  new Intl.DateTimeFormat('es-CO', spanMs > 36 * 3600_000 ? { day: '2-digit', month: 'short' } : { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Bogota' }).format(new Date(t))

/** Serie temporal: línea fina de 2 px, sin leyenda (una sola serie), rejilla recesiva, cursor + tooltip. */
export function TimeSeriesChart({ data, color, unit, digits = 1, height = 240, domain, threshold, label, spanMs, bandLabel = 'mín–máx', projection, xFormat }: Props) {
  const gid = useId().replace(/:/g, '')
  const span = spanMs ?? (data.length > 1 ? data[data.length - 1]!.t - data[0]!.t : 3600_000)
  const hasBand = data.some((d) => d.min != null && d.max != null)
  const rows = useMemo(() => {
    const base = data.map((d) => ({ ...d, band: d.min != null && d.max != null ? [d.min, d.max] : null }))
    if (!projection?.length || !base.length) return base
    const last = base[base.length - 1]
    const first = projection[0]
    if (last && first) last.p = first.v
    return [...base, ...projection.slice(1).map((q) => ({ t: q.t, v: null, p: q.v, band: null }))]
  }, [data, projection])
  const dom = useMemo<[number | 'auto', number | 'auto']>(() => {
    if (domain) return domain
    return [
      (min: number) => Math.floor(Math.min(min, threshold?.value ?? min) - 2),
      (max: number) => Math.ceil(Math.max(max, threshold?.value ?? max) + 2),
    ] as unknown as [number | 'auto', number | 'auto']
  }, [domain, threshold?.value])

  return (
    <div role="img" aria-label={label} style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.2} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={xFormat ?? tickFmt(span)} tickLine={false} axisLine={false} minTickGap={48} />
          <YAxis domain={dom} tickLine={false} axisLine={false} width={46} tickFormatter={(v: number) => fmtNumber(v, digits > 0 ? 0 : 0)} />
          <Tooltip
            cursor={{ stroke: 'var(--jd-ink-2)', strokeDasharray: '3 3', strokeOpacity: 0.6 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as ChartPoint | undefined
              if (!active || !p) return null
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <p className="text-ink-2">{xFormat ? xFormat(p.t) : new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'America/Bogota' }).format(new Date(p.t))}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <span className="inline-block h-0.5 w-3 rounded" style={{ background: color }} />
                    {p.v === null ? (p.p != null ? `≈ ${fmtNumber(p.p, digits)} ${unit} (estimación)` : 'N/D') : `${fmtNumber(p.v, digits)} ${unit}`}
                  </p>
                  {p.min != null && p.max != null && <p className="text-ink-2">{bandLabel}: {fmtNumber(p.min, digits)} – {fmtNumber(p.max, digits)} {unit}</p>}
                </div>
              )
            }}
          />
          {hasBand && <Area dataKey="band" stroke="none" fill={color} fillOpacity={0.1} isAnimationActive={false} connectNulls={false} activeDot={false} />}
          {!hasBand && <Area dataKey="v" stroke="none" fill={`url(#${gid})`} isAnimationActive={false} connectNulls={false} activeDot={false} />}
          {threshold && (
            <ReferenceLine y={threshold.value} stroke="var(--jd-warn)" strokeDasharray="5 4" strokeWidth={1.5}
              label={{ value: threshold.label, position: 'insideTopRight', fill: 'var(--jd-warn)', fontSize: 11 }} />
          )}
          {projection?.length ? <Line dataKey="p" stroke={color} strokeWidth={2} strokeDasharray="6 5" dot={false} activeDot={false} isAnimationActive={false} connectNulls /> : null}
          <Line dataKey="v" stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: 'var(--jd-surface)', strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
