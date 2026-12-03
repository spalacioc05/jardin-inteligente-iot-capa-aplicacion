import { classifyDistance, DISTANCE_MIN, EMERGENCY_CM, PUMP_CUTOFF_CM } from '@/lib/rules'
import { fmtNumber } from '@/lib/format'

const MAX = 8 // cm mostrados en la escala

/** Escala de la DISTANCIA sensor→agua con las zonas del firmware. No representa % de llenado. */
export function TankGauge({ distance }: { distance: number | null }) {
  const H = 200
  const y = (cm: number) => (Math.min(cm, MAX) / MAX) * H
  const status = classifyDistance(distance)
  const color = { SEGURO: 'var(--jd-green-700)', ADVERTENCIA: 'var(--jd-warn)', EMERGENCIA: 'var(--jd-danger)', INVALIDA: 'var(--jd-ink-2)' }[status]
  const label = { SEGURO: 'Nivel seguro', ADVERTENCIA: 'Nivel bajo', EMERGENCIA: 'Emergencia', INVALIDA: 'Sin lectura válida' }[status]
  const zones = [
    { from: 0, to: DISTANCE_MIN, fill: 'var(--jd-surface-2)', name: 'Fuera de rango' },
    { from: DISTANCE_MIN, to: PUMP_CUTOFF_CM, fill: 'color-mix(in srgb, var(--jd-green-500) 35%, transparent)', name: 'Seguro 2–4 cm' },
    { from: PUMP_CUTOFF_CM, to: EMERGENCY_CM, fill: 'color-mix(in srgb, var(--jd-warn) 40%, transparent)', name: 'Advertencia 4–5 cm' },
    { from: EMERGENCY_CM, to: MAX, fill: 'color-mix(in srgb, var(--jd-danger) 35%, transparent)', name: 'Emergencia > 5 cm' },
  ]
  return (
    <figure className="flex items-center gap-5" aria-label={`Distancia al agua: ${distance === null ? 'sin lectura válida' : `${fmtNumber(distance, 1)} centímetros, ${label}`}`}>
      <svg viewBox={`0 0 120 ${H + 16}`} className="h-[216px] w-[120px] shrink-0" role="img" aria-hidden>
        <text x="30" y="9" textAnchor="middle" fontSize="9" fill="var(--jd-ink-2)">sensor</text>
        <g transform="translate(0,14)">
          <rect x="10" y="-2" width="40" height="4" rx="2" fill="var(--jd-ink-2)" />
          {zones.map((z) => (
            <rect key={z.name} x="10" y={y(z.from)} width="40" height={y(z.to) - y(z.from)} fill={z.fill}><title>{z.name}</title></rect>
          ))}
          <rect x="10" y="0" width="40" height={H} rx="4" fill="none" stroke="var(--jd-border)" strokeWidth="1.5" />
          {[DISTANCE_MIN, PUMP_CUTOFF_CM, EMERGENCY_CM].map((cm) => (
            <g key={cm}>
              <line x1="50" x2="56" y1={y(cm)} y2={y(cm)} stroke="var(--jd-ink-2)" />
              <text x="60" y={y(cm) + 3.5} fontSize="10" fill="var(--jd-ink-2)" className="tabular">{cm} cm</text>
            </g>
          ))}
          {distance !== null && status !== 'INVALIDA' && (
            <g style={{ transition: 'transform 0.6s ease' }} transform={`translate(0,${y(distance)})`}>
              <path d="M2 -6 L10 0 L2 6 Z" fill={color} />
              <line x1="10" x2="50" y1="0" y2="0" stroke={color} strokeWidth="2.5" />
            </g>
          )}
        </g>
      </svg>
      <figcaption className="min-w-0">
        <p className="text-3xl font-semibold tabular text-ink">{distance === null ? 'N/D' : fmtNumber(distance, 1)}<span className="ml-1 text-base font-normal text-ink-2">cm</span></p>
        <p className="mt-1 text-sm font-medium" style={{ color }}>{label}</p>
        <p className="mt-2 max-w-[15rem] text-xs text-ink-2">Distancia del sensor al agua. Sin calibración de las dimensiones del tanque no se calcula un porcentaje de llenado.</p>
      </figcaption>
    </figure>
  )
}
