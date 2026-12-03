import { CheckCircle2, Clock, Hourglass, Send, ShieldX, XCircle } from 'lucide-react'
import type { CommandState } from '@/types/api'
import { Badge } from '@/components/ui/badge'

const META: Record<CommandState, { label: string; tone: 'neutral' | 'water' | 'ok' | 'danger' | 'warn'; icon: typeof Clock }> = {
  PENDIENTE: { label: 'Pendiente', tone: 'neutral', icon: Hourglass },
  ENVIADO: { label: 'Enviado · esperando confirmación', tone: 'water', icon: Send },
  CONFIRMADO: { label: 'Confirmado', tone: 'ok', icon: CheckCircle2 },
  RECHAZADO: { label: 'Rechazado', tone: 'danger', icon: ShieldX },
  EXPIRADO: { label: 'Expirado', tone: 'warn', icon: Clock },
  FALLIDO: { label: 'Fallido', tone: 'danger', icon: XCircle },
}

export function CommandBadge({ state, short }: { state: CommandState; short?: boolean }) {
  const m = META[state]
  const Icon = m.icon
  return (
    <Badge tone={m.tone} data-testid="command-state" data-state={state}>
      <Icon className="size-3.5" aria-hidden />
      {short ? m.label.split(' ·')[0] : m.label}
    </Badge>
  )
}
