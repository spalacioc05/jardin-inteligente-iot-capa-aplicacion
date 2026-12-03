import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { fmtNumber } from '@/lib/format'
import type { Regression } from '@/lib/analytics/history'

interface Props {
  data: Array<{ x: number; y: number; t: number }>
  xLabel: string
  yLabel: string
  xUnit: string
  yUnit: string
  color: string
  fit?: Regression | null
  height?: number
  label: string
}

/** Dispersión: un punto por intervalo agregado (promedios), con recta de ajuste opcional. */
export function ScatterPlot({ data, xLabel, yLabel, xUnit, yUnit, color, fit, height = 320, label }: Props) {
  const xs = data.map((d) => d.x)
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const line = fit && x1 > x0 ? [{ x: x0, y: fit.slope * x0 + fit.intercept }, { x: x1, y: fit.slope * x1 + fit.intercept }] : null
  return (
    <div role="img" aria-label={label} style={{ height }} className="w-full" data-testid="scatter">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ScatterChart margin={{ top: 8, right: 12, bottom: 18, left: 0 }}>
          <CartesianGrid strokeDasharray="3 4" />
          <XAxis type="number" dataKey="x" name={xLabel} domain={['auto', 'auto']} tickLine={false} axisLine={false} unit={` ${xUnit}`} label={{ value: `${xLabel} (${xUnit})`, position: 'insideBottom', offset: -10, fill: 'var(--jd-ink-2)', fontSize: 11 }} />
          <YAxis type="number" dataKey="y" name={yLabel} domain={['auto', 'auto']} tickLine={false} axisLine={false} width={50} />
          <ZAxis range={[26, 26]} />
          <Tooltip
            cursor={{ strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as { x: number; y: number; t?: number } | undefined
              if (!active || !p || p.t === undefined) return null
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <p className="text-ink-2">{new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Bogota' }).format(new Date(p.t))}</p>
                  <p className="text-ink">{xLabel}: <b>{fmtNumber(p.x, 1)} {xUnit}</b></p>
                  <p className="text-ink">{yLabel}: <b>{fmtNumber(p.y, 1)} {yUnit}</b></p>
                </div>
              )
            }}
          />
          <Scatter data={data} fill={color} fillOpacity={0.55} stroke="var(--jd-surface)" strokeWidth={1} isAnimationActive={false} />
          {line && <Scatter data={line} line={{ stroke: 'var(--jd-ink)', strokeWidth: 2, strokeDasharray: '6 5' }} shape={() => <g />} legendType="none" isAnimationActive={false} />}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  )
}
