import { fmtNumber } from '@/lib/format'
import type { Heatmap } from '@/lib/analytics/history'

interface Props {
  heat: Heatmap
  unit: string
  digits?: number
  /** Color de la rampa (un solo tono, de claro a oscuro). */
  color: string
  label: string
  /** Rango fijo de la escala (p. ej. [0, 100] para indicadores relativos). */
  domain?: [number, number]
}

/** Mapa de calor hora × día: una tabla real (accesible) con celdas coloreadas por una rampa de un solo tono. */
export function HeatmapChart({ heat, unit, digits = 1, color, label, domain }: Props) {
  const lo = domain?.[0] ?? heat.min ?? 0
  const hi = domain?.[1] ?? heat.max ?? 1
  const span = Math.max(1e-9, hi - lo)
  const byRow = new Map<string, typeof heat.cells>()
  for (const c of heat.cells) byRow.set(c.row, [...(byRow.get(c.row) ?? []), c])
  const hours = Array.from({ length: 24 }, (_, h) => h)
  return (
    <div data-testid="heatmap">
      <div className="overflow-x-auto scroll-thin">
        <table className="w-full min-w-[40rem] table-fixed border-separate border-spacing-[2px] text-[10px]" aria-label={label}>
          <caption className="sr-only">{label}. Filas: día; columnas: hora local (Bogotá).</caption>
          <colgroup><col style={{ width: "5rem" }} />{hours.map((h) => <col key={h} />)}</colgroup>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">Día</span></th>
              {hours.map((h) => <th key={h} scope="col" className="font-normal text-ink-2">{h % 3 === 0 ? <span className="block overflow-visible whitespace-nowrap">{h}</span> : <span className="sr-only">{h}</span>}</th>)}
            </tr>
          </thead>
          <tbody>
            {heat.rows.map((row) => (
              <tr key={row}>
                <th scope="row" className="whitespace-nowrap pr-2 text-right text-xs font-medium text-ink-2">{row}</th>
                {(byRow.get(row) ?? []).map((c) => {
                  const pct = c.avg === null ? 0 : Math.round(Math.max(0, Math.min(1, (c.avg - lo) / span)) * 100)
                  return (
                    <td
                      key={c.hour}
                      data-testid={c.avg === null ? undefined : 'heat-cell'}
                      title={c.avg === null ? `${row} ${c.hour}:00 · sin datos` : `${row} ${c.hour}:00 · ${fmtNumber(c.avg, digits)} ${unit} · ${c.n} muestras`}
                      className="h-6 rounded-[3px] p-0 text-center"
                      style={c.avg === null ? { background: 'repeating-linear-gradient(45deg, transparent 0 3px, var(--jd-border) 3px 4px)' } : { background: `color-mix(in srgb, ${color} ${Math.max(8, pct)}%, var(--jd-surface-2))` }}
                    >
                      <span className="sr-only">{c.avg === null ? 'sin datos' : `${fmtNumber(c.avg, digits)} ${unit}`}</span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-ink-2">
        <span className="tabular">{fmtNumber(lo, digits)} {unit}</span>
        <span aria-hidden className="h-2.5 w-40 rounded" style={{ background: `linear-gradient(90deg, color-mix(in srgb, ${color} 8%, var(--jd-surface-2)), ${color})` }} />
        <span className="tabular">{fmtNumber(hi, digits)} {unit}</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block size-3 rounded-[3px] border border-line" style={{ background: 'repeating-linear-gradient(45deg, transparent 0 3px, var(--jd-border) 3px 4px)' }} />sin datos (no es cero)</span>
      </div>
    </div>
  )
}
