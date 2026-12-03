import { describeCorrelation, type CorrelationCell } from '@/lib/analytics/history'
import { fmtNumber } from '@/lib/format'

interface Props<K extends string> {
  cells: CorrelationCell<K>[]
  keys: readonly K[]
  labels: Record<K, string>
  label: string
  /** Se resalta (borde) la celda seleccionada. */
  selected?: { a: K; b: K } | null
  onSelect?: (a: K, b: K) => void
}

/** Divergente: azul = positiva, naranja = negativa, gris neutro = 0 (sin tono en el punto medio). */
const fill = (r: number | null) =>
  r === null ? 'transparent' : `color-mix(in srgb, ${r >= 0 ? 'var(--jd-water)' : 'var(--jd-temp)'} ${Math.round(Math.abs(r) * 85)}%, var(--jd-surface-2))`

export function CorrelationMatrix<K extends string>({ cells, keys, labels, label, selected, onSelect }: Props<K>) {
  const get = (a: K, b: K) => cells.find((c) => c.a === a && c.b === b)
  return (
    <div data-testid="corr-matrix" className="overflow-x-auto scroll-thin">
      <table className="w-full min-w-[30rem] border-separate border-spacing-1 text-xs" aria-label={label}>
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr>
            <td />
            {keys.map((k) => <th key={k} scope="col" className="px-1 pb-1 text-center font-medium text-ink-2">{labels[k]}</th>)}
          </tr>
        </thead>
        <tbody>
          {keys.map((a) => (
            <tr key={a}>
              <th scope="row" className="whitespace-nowrap pr-2 text-right font-medium text-ink-2">{labels[a]}</th>
              {keys.map((b) => {
                const c = get(a, b)
                const r = c?.r ?? null
                const sel = selected?.a === a && selected.b === b
                return (
                  <td key={b} className="p-0">
                    <button
                      type="button"
                      disabled={a === b}
                      onClick={() => onSelect?.(a, b)}
                      data-testid={`corr-${a}-${b}`}
                      data-r={r === null ? '' : r.toFixed(3)}
                      aria-pressed={sel}
                      aria-label={`${labels[a]} frente a ${labels[b]}: ${r === null ? 'no calculable' : fmtNumber(r, 2)} (${describeCorrelation(r)}), ${c?.n ?? 0} pares`}
                      title={`${describeCorrelation(r)} · ${c?.n ?? 0} pares`}
                      className={`grid h-12 w-full place-items-center rounded-md border tabular text-sm font-semibold text-ink ${sel ? 'border-ink' : 'border-transparent'} ${a === b ? 'cursor-default opacity-60' : 'hover:border-ink-2'}`}
                      style={{ background: a === b ? 'var(--jd-surface-2)' : r === null ? 'repeating-linear-gradient(45deg, transparent 0 3px, var(--jd-border) 3px 4px)' : fill(r) }}
                    >
                      {r === null ? <span className="text-ink-2">N/D</span> : fmtNumber(r, 2)}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-2">
        <span aria-hidden className="h-2.5 w-40 rounded" style={{ background: 'linear-gradient(90deg, var(--jd-temp), var(--jd-surface-2), var(--jd-water))' }} />
        −1 (inversa) · 0 · +1 (directa). N/D: pocos pares o variable sin variación.
      </p>
    </div>
  )
}
