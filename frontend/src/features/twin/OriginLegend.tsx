/** Leyenda de la procedencia de los datos del gemelo: color + trazo + TEXTO (nunca sólo color). */
import { ORIGIN_ORDER, ORIGIN_TEXT, type TwinOrigin } from './twinModel'

export function OriginLegend({ present }: { /** Procedencias presentes en la escena actual (se resaltan). */ present?: ReadonlySet<TwinOrigin> }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-2" aria-label="Procedencia de los datos" data-testid="twin-origin-legend">
      {ORIGIN_ORDER.map((o) => (
        <li key={o} className="flex items-center gap-1.5" data-present={present?.has(o) ?? undefined} style={present && !present.has(o) ? { opacity: 0.55 } : undefined}>
          <span className="twin-origin" data-origin={o}>{ORIGIN_TEXT[o].short}</span>
          <span><strong className="font-semibold text-ink">{ORIGIN_TEXT[o].label}:</strong> {ORIGIN_TEXT[o].description}</span>
        </li>
      ))}
    </ul>
  )
}
