import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDuration, fmtNumber } from '@/lib/format'

interface Props {
  data: Array<{ t: number; a: number | null; b: number | null }>
  aLabel: string
  bLabel: string
  unit: string
  digits?: number
  color: string
  height?: number
  label: string
}

/** Dos períodos superpuestos por tiempo transcurrido: A (sólido) y B (discontinuo, mismo tono más tenue). */
export function CompareChart({ data, aLabel, bLabel, unit, digits = 1, color, height = 280, label }: Props) {
  return (
    <div role="img" aria-label={label} style={{ height }} className="w-full" data-testid="compare-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickLine={false} axisLine={false} minTickGap={48} tickFormatter={(v: number) => (v >= 86_400_000 ? `${Math.round(v / 86_400_000)} d` : fmtDuration(v / 1000))} />
          <YAxis domain={['auto', 'auto']} tickLine={false} axisLine={false} width={46} tickFormatter={(v: number) => fmtNumber(v, 0)} />
          <Tooltip
            cursor={{ stroke: 'var(--jd-ink-2)', strokeDasharray: '3 3', strokeOpacity: 0.6 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as { t: number; a: number | null; b: number | null } | undefined
              if (!active || !p) return null
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <p className="text-ink-2">+{fmtDuration(p.t / 1000)} desde el inicio</p>
                  <p className="text-ink">{aLabel}: <b>{p.a === null ? 'N/D' : `${fmtNumber(p.a, digits)} ${unit}`}</b></p>
                  <p className="text-ink">{bLabel}: <b>{p.b === null ? 'N/D' : `${fmtNumber(p.b, digits)} ${unit}`}</b></p>
                </div>
              )
            }}
          />
          <Line dataKey="b" stroke={color} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="6 5" dot={false} isAnimationActive={false} connectNulls />
          <Line dataKey="a" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
