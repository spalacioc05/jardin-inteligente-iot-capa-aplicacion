import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'
import { errorMessage } from '@/services/http'

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center" role="status">
      <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-ink-2">{icon ?? <Inbox className="size-5" />}</span>
      <p className="text-sm font-medium text-ink">{title}</p>
      {children && <p className="max-w-sm text-sm text-ink-2">{children}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ error, onRetry, title = 'No se pudo cargar la información' }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center" role="alert">
      <span className="grid size-11 place-items-center rounded-full bg-danger-soft text-danger"><AlertTriangle className="size-5" /></span>
      <p className="text-sm font-medium text-ink">{title}</p>
      <p className="max-w-md text-sm text-ink-2">{errorMessage(error)}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}><RefreshCw className="size-3.5" />Reintentar</Button>
      )}
    </div>
  )
}
