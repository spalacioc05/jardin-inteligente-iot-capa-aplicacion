import { Segmented } from '@/components/ui/segmented'
import { TELEMETRY_WINDOWS } from '@/hooks/queries'

interface Props {
  hours: number
  onChange: (h: number) => void
  /** Resultado de la consulta: si se alcanzó el tope de filas se avisa en lugar de callar el recorte. */
  data?: { items: unknown[]; total: number; truncated?: boolean }
}

/** Ventana de telemetría cruda (2–48 h). Para períodos más largos existen Análisis, Riego y Sostenibilidad (agregados). */
export function TelemetryWindowPicker({ hours, onChange, data }: Props) {
  return (
    <div className="jd-no-print flex flex-wrap items-center gap-3" data-testid="window-picker">
      <Segmented<string> label="Ventana de análisis" value={String(hours)} onChange={(v) => onChange(Number(v))} options={TELEMETRY_WINDOWS.map((w) => ({ value: String(w.hours), label: w.label }))} />
      {data?.truncated ? (
        <p className="text-xs text-warn" role="status" data-testid="window-truncated">
          Se cargaron los {data.items.length.toLocaleString('es-CO')} mensajes más recientes de {data.total.toLocaleString('es-CO')} (tope de consulta): reduzca la ventana o use Análisis para períodos largos.
        </p>
      ) : (
        <p className="text-xs text-ink-2">Mensajes completos de las últimas {hours} h (consulta paginada). Períodos más largos: Análisis avanzado, Riego y Sostenibilidad.</p>
      )}
    </div>
  )
}
