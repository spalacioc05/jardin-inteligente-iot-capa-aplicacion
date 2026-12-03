import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

type Tone = 'success' | 'error' | 'info'
interface Toast { id: number; tone: Tone; title: string; description?: string }
interface Ctx { toast: (t: Omit<Toast, 'id'>) => void }

const ToastCtx = createContext<Ctx>({ toast: () => undefined })
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), [])
  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random()
    setItems((l) => [...l.slice(-3), { ...t, id }])
    setTimeout(() => dismiss(id), t.tone === 'error' ? 8000 : 4500)
  }, [dismiss])
  const value = useMemo(() => ({ toast }), [toast])
  const Icon = { success: CheckCircle2, error: AlertTriangle, info: Info }
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,24rem)] flex-col gap-2">
        {items.map((t) => {
          const I = Icon[t.tone]
          return (
            <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className="jd-enter pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-surface p-3.5 shadow-lg">
              <I className={cn('mt-0.5 size-5 shrink-0', t.tone === 'success' && 'text-brand', t.tone === 'error' && 'text-danger', t.tone === 'info' && 'text-water')} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{t.title}</p>
                {t.description && <p className="mt-0.5 text-sm text-ink-2">{t.description}</p>}
              </div>
              <button onClick={() => dismiss(t.id)} className="rounded p-0.5 text-ink-2 hover:bg-surface-2" aria-label="Cerrar aviso"><X className="size-4" /></button>
            </div>
          )
        })}
      </div>
    </ToastCtx.Provider>
  )
}
