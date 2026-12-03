import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtNumber } from '@/lib/format'

export interface BarDatum {
  label: string
  value: number
  /** Texto adicional del tooltip. */
  detail?: string
  /** Marca visualmente una barra distinta (p. ej. semana parcial). */
  muted?: boolean
}

interface Props {
  data: BarDatum[]
  color: string
  unit: string
  digits?: number
  height?: number
  label: string
}

/** Barras con extremo redondeado anclado a la base, rejilla recesiva y tooltip por barra. */
export function BarsChart({ data, color, unit, digits = 0, height = 240, label }: Props) {
  return (
    <div role="img" aria-label={label} style={{ height }} className="w-full" data-testid="bars">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={16} interval="preserveStartEnd" />
          <YAxis tickLine={false} axisLine={false} width={44} allowDecimals={digits > 0} tickFormatter={(v: number) => fmtNumber(v, digits)} />
          <Tooltip
            cursor={{ fill: 'var(--jd-surface-2)', opacity: 0.6 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as BarDatum | undefined
              if (!active || !p) return null
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <p className="text-ink-2">{p.label}</p>
                  <p className="text-sm font-semibold text-ink">{fmtNumber(p.value, digits)} {unit}</p>
                  {p.detail && <p className="text-ink-2">{p.detail}</p>}
                </div>
              )
            }}
          />
          <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
            {data.map((d, i) => <Cell key={i} fill={color} fillOpacity={d.muted ? 0.45 : 1} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
